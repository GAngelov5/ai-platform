import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { evaluate } from "./expr.js";
import type { Json, ObjectRef } from "./expr.js";
import type { Dataset } from "./generator.js";
import type { CustomerConfig, ResolvedAction } from "./loader.js";
import type { Binding } from "./metamodel.js";
import { QueryRefused, canSeeType } from "./query.js";
import type { Viewer } from "./query.js";
import { audit, withTenant } from "./store.js";
import type { Db, Tx } from "./store.js";
import { canonical, runSync, tableOf } from "./sync.js";
import type { SyncReport } from "./sync.js";

/**
 * Actions (M5) and write-back (M9). An agent proposes; the proposal is
 * validated, its preconditions checked and its binding evaluated into the
 * exact write, which is hashed. The person approves that hash; a changed
 * proposal no longer matches and is refused. Execution goes through a
 * connector with an idempotency key, reconciles an unknown outcome by that
 * key, and refreshes the object from the source after the write.
 */

export class ActionRefused extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
    this.name = "ActionRefused";
  }
}
export const isActionRefused = (error: unknown): error is ActionRefused => error instanceof Error && error.name === "ActionRefused";

export interface Gap {
  action: string;
  status: "ok" | "no-binding" | "refused";
  reason: string;
}

/** The gap check: which installed actions can actually write, and where. */
export function gapCheck(config: CustomerConfig): Gap[] {
  return [...config.schema.actions.values()].map((a) => {
    const b = config.bindings.find((x) => x.action === a.name);
    if (b === undefined) return { action: a.name, status: "no-binding", reason: "Няма връзка в bindings.yaml: действието е инсталирано, но не може да записва." };
    if (b.effect.connector === "sap") return { action: a.name, status: "refused", reason: "Свързано е към SAP. MVP никога не записва в SAP (M9); действието е изключено." };
    return { action: a.name, status: "ok", reason: `${b.effect.connector} · ${b.effect.operation} → ${b.effect.target.entity}` };
  });
}

interface Effect {
  connector: Binding["effect"]["connector"];
  operation: string;
  target: Binding["effect"]["target"];
  fields: { [field: string]: Json };
  idempotencyField: string;
  refresh: string;
}

export interface Proposal {
  id: string;
  action: string;
  actor: string;
  params: { [k: string]: Json };
  effect: Effect;
  idempotencyKey: string;
  hash: string;
  state: string;
  result: Json;
  createdAt: string;
}

const hashOf = (action: string, params: { [k: string]: Json }, effect: Effect, key: string) =>
  createHash("sha256")
    .update(canonical({ action, params, effect: { ...effect, target: { ...effect.target } }, key }))
    .digest("hex");

async function objectRef(tx: Tx, pk: string): Promise<ObjectRef | undefined> {
  const r = await tx.query<{ pk: string; type_id: string; doc: { [k: string]: Json } }>("SELECT pk, type_id, doc FROM ontology_objects WHERE pk = $1 AND tombstoned_at IS NULL", [pk]);
  const row = r.rows[0];
  if (row === undefined) return undefined;
  const keys = await tx.query<{ source: string; entity: string; source_key: string }>("SELECT source, entity, source_key FROM ontology_source_records WHERE pk = $1 AND state = 'active'", [pk]);
  return { pk: row.pk, type: row.type_id, doc: row.doc, sourceKeys: keys.rows.map((k) => ({ source: k.source, entity: k.entity, key: k.source_key })) };
}

const ParamsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

async function validate(tx: Tx, config: CustomerConfig, v: Viewer, a: ResolvedAction, input: unknown, today: string): Promise<{ params: { [k: string]: Json }; objects: Map<string, ObjectRef> }> {
  const parsed = ParamsSchema.safeParse(input);
  if (!parsed.success) throw new ActionRefused("параметрите трябва да са обект с прости стойности");
  const params: { [k: string]: Json } = {};
  const objects = new Map<string, ObjectRef>();
  for (const [name, def] of Object.entries(a.parameters)) {
    const raw = parsed.data[name];
    if (raw === undefined || raw === null || raw === "") {
      if (def.required) throw new ActionRefused(`${name} is required`);
      continue;
    }
    switch (def.type) {
      case "number": {
        const n = Number(raw);
        if (!Number.isFinite(n)) throw new ActionRefused(`${name} трябва да е число`);
        params[name] = n;
        break;
      }
      case "date":
        if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new ActionRefused(`${name} трябва да е дата (ГГГГ-ММ-ДД)`);
        params[name] = raw;
        break;
      case "boolean":
        params[name] = raw === true || raw === "true";
        break;
      case "code": {
        const list = config.schema.codeLists.get(def.list ?? "") ?? [];
        if (!list.includes(String(raw))) throw new ActionRefused(`${name} трябва да е едно от: ${list.join(", ")}`);
        params[name] = String(raw);
        break;
      }
      case "string":
        params[name] = String(raw);
        break;
      case "ref": {
        const o = await objectRef(tx, String(raw));
        const t = config.schema.types.get(def.to ?? "");
        if (o !== undefined && (o.type !== def.to || t === undefined || !canSeeType(t, v))) throw new ActionRefused(`${name} трябва да е ${def.to ?? "?"}, който виждате`);
        if (o !== undefined) objects.set(o.pk, o);
        params[name] = String(raw);
        break;
      }
      default: {
        const never: never = def.type;
        throw new ActionRefused(`непознат тип параметър ${String(never)}`);
      }
    }
  }
  for (const k of Object.keys(parsed.data)) if (!(k in a.parameters)) throw new ActionRefused(`непознат параметър ${k}`);
  for (const pre of a.preconditions) {
    const value = params[pre.param];
    const fail = () => new ActionRefused(`${pre.message.bg} (${pre.message.en})`);
    switch (pre.check) {
      case "exists":
        if (typeof value !== "string" || !objects.has(value)) throw fail();
        break;
      case "notFuture":
        if (typeof value === "string" && value > today) throw fail();
        break;
      case "withinDays": {
        if (typeof value !== "string") break;
        const days = (Date.parse(value) - Date.parse(today)) / 86_400_000;
        if (days < 0 || days > pre.days) throw fail();
        break;
      }
      case "notLinked": {
        if (typeof value !== "string") break;
        const r =
          pre.from === undefined
            ? await tx.query("SELECT 1 FROM ontology_links l JOIN ontology_objects o ON o.pk = l.to_pk AND o.customer_id = l.customer_id WHERE l.from_pk = $1 AND l.link = $2 AND o.tombstoned_at IS NULL", [value, pre.link])
            : await tx.query("SELECT 1 FROM ontology_links l JOIN ontology_objects o ON o.pk = l.from_pk AND o.customer_id = l.customer_id WHERE l.to_pk = $1 AND l.link = $2 AND l.from_type = $3 AND o.tombstoned_at IS NULL", [value, pre.link, pre.from]);
        if (r.rows.length > 0) throw fail();
        break;
      }
      case "propertyIs": {
        const o = typeof value === "string" ? objects.get(value) : undefined;
        if (o?.doc[pre.property] !== pre.value) throw fail();
        break;
      }
      default: {
        const never: never = pre;
        throw new ActionRefused(`непознато предусловие ${JSON.stringify(never)}`);
      }
    }
  }
  return { params, objects };
}

function evaluateEffect(config: CustomerConfig, b: Binding, v: Viewer, params: { [k: string]: Json }, objects: Map<string, ObjectRef>, key: string, today: string, userRep: string | null): Effect {
  const user: Json = { name: v.name, branch: v.macros.user?.branches[0] ?? null };
  const ctx = { vars: new Map<string, Json>([["params", params], ["user", user], ["key", key], ["today", today], ["userRep", userRep]]), valueMaps: config.valueMaps, today, objects };
  const fields: { [f: string]: Json } = {};
  for (const [f, expr] of Object.entries(b.effect.fields)) {
    const value = evaluate(expr, ctx);
    if (Array.isArray(value) && value.length === 0) throw new ActionRefused(`полето „${f}“ от връзката е празно: обектът няма запис в ${b.effect.connector} (${expr})`);
    fields[f] = value;
  }
  return { connector: b.effect.connector, operation: b.effect.operation, target: b.effect.target, fields, idempotencyField: b.effect.idempotencyField, refresh: b.refresh.mapping };
}

export async function propose(db: Db, config: CustomerConfig, v: Viewer, actionName: string, input: unknown, today: string): Promise<Proposal> {
  const a = config.schema.actions.get(actionName);
  if (a === undefined) throw new ActionRefused(`непознато действие ${actionName}`);
  if (!a.groups.some((g) => v.groups.has(g))) throw new ActionRefused(`${v.name} няма право на „${a.label.bg ?? a.label.en}“ (нужна е група ${a.groups.join(" или ")})`, 403);
  const gap = gapCheck(config).find((g) => g.action === actionName);
  if (gap === undefined || gap.status !== "ok") throw new ActionRefused(gap?.reason ?? "няма връзка");
  const b = config.bindings.find((x) => x.action === actionName);
  if (b === undefined) throw new ActionRefused("no binding");
  return withTenant(db, config.customer.id, async (tx) => {
    const { params, objects } = await validate(tx, config, v, a, input, today);
    const rep = await tx.query<{ pk: string }>("SELECT pk FROM ontology_objects WHERE type_id = 'SalesRep' AND doc->>'name' = $1 AND tombstoned_at IS NULL LIMIT 1", [v.name]);
    const userRep = rep.rows[0]?.pk ?? null;
    if (userRep !== null) {
      const ref = await objectRef(tx, userRep);
      if (ref !== undefined) objects.set(userRep, ref);
    }
    const key = `rx_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const effect = evaluateEffect(config, b, v, params, objects, key, today, userRep);
    const id = `prop_${randomUUID().slice(0, 8)}`;
    const hash = hashOf(actionName, params, effect, key);
    await tx.query("INSERT INTO action_proposals (customer_id, id, action, actor, params, effect, idempotency_key, hash, state) VALUES (current_setting('app.customer_id'), $1, $2, $3, $4, $5, $6, $7, 'proposed')", [
      id,
      actionName,
      v.persona,
      JSON.stringify(params),
      JSON.stringify(effect),
      key,
      hash,
    ]);
    await audit(tx, config.customer.id, v.persona, "action.proposed", { id, action: actionName, hash: hash.slice(0, 16) });
    return { id, action: actionName, actor: v.persona, params, effect, idempotencyKey: key, hash, state: "proposed", result: null, createdAt: new Date().toISOString() };
  });
}

interface ProposalRow {
  id: string;
  action: string;
  actor: string;
  params: { [k: string]: Json };
  effect: Effect;
  idempotency_key: string;
  hash: string;
  state: string;
  result: Json;
  created_at: Date;
}
const toProposal = (r: ProposalRow): Proposal => ({ id: r.id, action: r.action, actor: r.actor, params: r.params, effect: r.effect, idempotencyKey: r.idempotency_key, hash: r.hash, state: r.state, result: r.result, createdAt: r.created_at.toISOString() });

export async function listProposals(db: Db, customerId: string): Promise<Proposal[]> {
  return withTenant(db, customerId, async (tx) => (await tx.query<ProposalRow>("SELECT * FROM action_proposals ORDER BY created_at DESC LIMIT 50")).rows.map(toProposal), { readOnly: true });
}

/** Simulates someone changing a proposal after it was shown to the person (a prompt injection, a bug). */
export async function tamper(db: Db, customerId: string, id: string): Promise<void> {
  await withTenant(db, customerId, async (tx) => {
    const r = await tx.query<ProposalRow>("SELECT * FROM action_proposals WHERE id = $1", [id]);
    const p = r.rows[0];
    if (p === undefined) throw new ActionRefused("няма такова предложение", 404);
    const fields = { ...p.effect.fields };
    const first = Object.keys(fields).find((k) => typeof fields[k] === "string" && k !== p.effect.idempotencyField);
    if (first !== undefined) fields[first] = `${String(fields[first])} [променено след искането за одобрение]`;
    await tx.query("UPDATE action_proposals SET effect = $2 WHERE id = $1", [id, JSON.stringify({ ...p.effect, fields })]);
  });
}

export interface Execution {
  proposal: Proposal;
  steps: { step: string; detail: string }[];
  refresh: SyncReport | null;
  createdPk: string | null;
}

/** Fake connectors: they write to the playground's in-memory source systems. */
function connectorWrite(data: Dataset, effect: Effect): string {
  const table = tableOf(data, effect.connector === "register" ? "register" : effect.connector, effect.target.entity);
  if (table === undefined) throw new Error(`connector: no table ${effect.target.entity}`);
  if (effect.connector === "sap") throw new Error("конектор: SAP е само за четене");
  const prefix = effect.connector === "airtable" ? "recX" : "row";
  const id = `${prefix}${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  table.records.push({ id, fields: { ...effect.fields } });
  return id;
}
function connectorFind(data: Dataset, effect: Effect, key: string): string | undefined {
  return tableOf(data, effect.connector, effect.target.entity)?.records.find((r) => r.fields[effect.idempotencyField] === key)?.id;
}

export async function approve(db: Db, config: CustomerConfig, data: Dataset, v: Viewer, id: string, shownHash: string, simulate: "ok" | "lost-response"): Promise<Execution> {
  const steps: Execution["steps"] = [];
  const p = await withTenant(db, config.customer.id, async (tx) => {
    const r = await tx.query<ProposalRow>("SELECT * FROM action_proposals WHERE id = $1 FOR UPDATE", [id]);
    const row = r.rows[0];
    if (row === undefined) throw new ActionRefused("няма такова предложение", 404);
    if (row.actor !== v.persona) throw new ActionRefused(`одобрява този, който е предложил (${row.actor}); ${v.persona} не може да го одобри`, 403);
    if (row.state !== "proposed") throw new ActionRefused(`предложението е в състояние ${row.state}`, 409);
    const recomputed = hashOf(row.action, row.params, row.effect, row.idempotency_key);
    if (recomputed !== row.hash || shownHash !== row.hash) {
      await tx.query("UPDATE action_proposals SET state = 'refused', result = $2 WHERE id = $1", [id, JSON.stringify({ reason: "hash mismatch" })]);
      await audit(tx, config.customer.id, v.persona, "action.refused", { id, reason: "предложението е променено, след като е показано; хешът не съвпада", shown: shownHash.slice(0, 16), now: recomputed.slice(0, 16) });
      return null;
    }
    await tx.query("UPDATE action_proposals SET state = 'approved' WHERE id = $1", [id]);
    await audit(tx, config.customer.id, v.persona, "action.approved", { id, hash: row.hash.slice(0, 16) });
    return toProposal(row);
  });
  if (p === null) throw new ActionRefused("Отказано: предложението е променено, след като ви е показано (хешът не съвпада). Нищо не е записано.", 409);
  steps.push({ step: "approved", detail: `хешът ${p.hash.slice(0, 16)}… съвпада с показаното` });

  let state = "succeeded";
  let recordId: string | undefined;
  try {
    const written = connectorWrite(data, p.effect);
    if (simulate === "lost-response") throw new Error("изтече времето след 30 s (записът може да е станал, а може и да не е)");
    recordId = written;
    steps.push({ step: "write", detail: `${p.effect.connector}.${p.effect.operation} → ${p.effect.target.entity}: запис ${written}` });
  } catch (error) {
    state = "unknown";
    steps.push({ step: "write", detail: `неизвестен резултат: ${error instanceof Error ? error.message : String(error)}` });
    recordId = connectorFind(data, p.effect, p.idempotencyKey);
    if (recordId === undefined) {
      state = "failed";
      steps.push({ step: "reconcile", detail: `няма запис с ${p.effect.idempotencyField} = ${p.idempotencyKey}: записът не е станал; безопасно е да се опита пак` });
    } else {
      state = "succeeded";
      steps.push({ step: "reconcile", detail: `намерен е запис ${recordId} по ${p.effect.idempotencyField} = ${p.idempotencyKey}: записът е станал; не се повтаря` });
    }
  }
  let refresh: SyncReport | null = null;
  let createdPk: string | null = null;
  if (state === "succeeded") {
    refresh = await runSync(db, config, data, { only: [p.effect.refresh], actor: `action:${p.id}` });
    steps.push({ step: "refresh", detail: `целева синхронизация на ${p.effect.refresh}: ${refresh.events.created} създадени, ${refresh.events.updated} обновени за ${refresh.ms} ms` });
    createdPk = await withTenant(db, config.customer.id, async (tx) => {
      const r = await tx.query<{ pk: string | null }>("SELECT pk FROM ontology_source_records WHERE mapping_id = $1 AND (source_key = $2 OR source_key = $3)", [p.effect.refresh, recordId ?? "", String(p.effect.fields[p.effect.idempotencyField] ?? "")]);
      return r.rows[0]?.pk ?? null;
    });
  }
  await withTenant(db, config.customer.id, async (tx) => {
    await tx.query("UPDATE action_proposals SET state = $2, result = $3 WHERE id = $1", [p.id, state, JSON.stringify({ recordId: recordId ?? null, createdPk, steps })]);
    await audit(tx, config.customer.id, v.persona, `action.${state}`, { id: p.id, action: p.action, recordId: recordId ?? null, key: p.idempotencyKey });
  });
  return { proposal: { ...p, state }, steps, refresh, createdPk };
}

export interface MatchSuggestion {
  payment: { pk: string; paymentId: string; amountEur: number; reference: string; payerName: string };
  invoice: { pk: string; invoiceNo: string; amountEur: number; dueOn: string };
  confidence: "high" | "medium";
  why: string;
}

/** Finance: candidate invoices for unmatched payments, by the reference text, then by amount and payer. */
export async function suggestMatches(db: Db, config: CustomerConfig, v: Viewer): Promise<MatchSuggestion[]> {
  const pay = config.schema.types.get("Payment");
  if (pay === undefined || !canSeeType(pay, v) || !v.groups.has("finance.accountant")) throw new QueryRefused("съпоставянето на плащания е за финанси");
  return withTenant(
    db,
    config.customer.id,
    async (tx) => {
      const r = await tx.query<{ ppk: string; pdoc: { [k: string]: Json }; ipk: string; idoc: { [k: string]: Json }; by_ref: boolean }>(
        `WITH unmatched AS (
           SELECT p.pk, p.doc FROM ontology_objects p
           WHERE p.type_id = 'Payment' AND p.tombstoned_at IS NULL AND (p.doc->>'matched')::boolean IS NOT TRUE
         )
         SELECT u.pk AS ppk, u.doc AS pdoc, i.pk AS ipk, i.doc AS idoc,
                strpos(u.doc->>'reference', i.doc->>'invoiceNo') > 0 AS by_ref
         FROM unmatched u
         JOIN ontology_objects i ON i.type_id = 'Invoice' AND i.tombstoned_at IS NULL AND i.doc->>'status' = 'open'
         WHERE strpos(u.doc->>'reference', i.doc->>'invoiceNo') > 0
            OR ((i.doc->>'amountEur')::numeric = (u.doc->>'amountEur')::numeric
                AND EXISTS (SELECT 1 FROM ontology_links l JOIN ontology_objects o ON o.pk = l.to_pk
                            WHERE l.from_pk = i.pk AND l.link = 'billTo' AND o.doc->>'eik' = u.doc->>'payerEik'))
         ORDER BY by_ref DESC, u.doc->>'bookedOn' DESC
         LIMIT 40`,
      );
      return r.rows.map((x) => ({
        payment: { pk: x.ppk, paymentId: String(x.pdoc.paymentId ?? ""), amountEur: Number(x.pdoc.amountEur ?? 0), reference: String(x.pdoc.reference ?? ""), payerName: String(x.pdoc.payerName ?? "") },
        invoice: { pk: x.ipk, invoiceNo: String(x.idoc.invoiceNo ?? ""), amountEur: Number(x.idoc.amountEur ?? 0), dueOn: String(x.idoc.dueOn ?? "") },
        confidence: x.by_ref ? "high" : "medium",
        why: x.by_ref ? "основанието на плащането посочва фактурата" : "същата сума, а ЕИК на платеца е на фактурирания клиент",
      }));
    },
    { readOnly: true },
  );
}
