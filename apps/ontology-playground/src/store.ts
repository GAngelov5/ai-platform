import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Transaction } from "@electric-sql/pglite";
import type { Json } from "./expr.js";
import type { ResolvedSchema } from "./loader.js";

/**
 * Storage (MVP Technical Design, M2): three main tables, list-partitioned by
 * customer, with row-level security keyed on app.customer_id. The app works as
 * role ontology_app, which has no BYPASSRLS; every statement runs inside
 * withTenant(), which sets the role and the tenant with SET LOCAL.
 *
 * The playground runs this on PGlite (PostgreSQL in WebAssembly), so nothing
 * needs to be installed. It is one connection: good for showing the SQL, the
 * plans and the security model; not a throughput benchmark.
 */

export type Db = PGlite;
export type Tx = Transaction;

export const APP_ROLE = "ontology_app";

const BASE_DDL = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
    CREATE ROLE ${APP_ROLE} NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ontology_objects (
  customer_id    text        NOT NULL,
  type_id        text        NOT NULL,
  pk             text        NOT NULL,
  doc            jsonb       NOT NULL,
  provenance     jsonb       NOT NULL,
  hash           text        NOT NULL,
  synced_at      timestamptz NOT NULL,
  schema_version text        NOT NULL,
  tombstoned_at  timestamptz,
  PRIMARY KEY (customer_id, pk)
) PARTITION BY LIST (customer_id);

CREATE TABLE IF NOT EXISTS ontology_links (
  customer_id text NOT NULL,
  from_type   text NOT NULL,
  from_pk     text NOT NULL,
  link        text NOT NULL,
  to_type     text NOT NULL,
  to_pk       text NOT NULL,
  mapping_id  text NOT NULL,
  source_key  text NOT NULL,
  PRIMARY KEY (customer_id, from_pk, link, to_pk)
  -- Foreign keys are declared per tenant, partition to partition (see tenantDdl): checks
  -- against the partitioned parent get slower with every tenant added.
) PARTITION BY LIST (customer_id);

CREATE TABLE IF NOT EXISTS ontology_source_records (
  customer_id text   NOT NULL,
  mapping_id  text   NOT NULL,
  source      text   NOT NULL,
  entity      text   NOT NULL,
  source_key  text   NOT NULL,
  pk          text,
  state       text   NOT NULL CHECK (state IN ('active', 'review', 'quarantined', 'skipped', 'gone')),
  hash        text   NOT NULL,
  problem     text,
  candidates  jsonb,
  resolution  text,
  seen_at     timestamptz NOT NULL,
  PRIMARY KEY (customer_id, mapping_id, source_key)
) PARTITION BY LIST (customer_id);
-- The crosswalk: any system's key → the object. System identifiers live here, never as properties.
CREATE INDEX IF NOT EXISTS ontology_source_records_key ON ontology_source_records (customer_id, source_key) WHERE state = 'active';

CREATE TABLE IF NOT EXISTS ontology_events (
  customer_id text        NOT NULL,
  id          bigserial,
  at          timestamptz NOT NULL DEFAULT now(),
  run_id      text        NOT NULL,
  kind        text        NOT NULL,
  type_id     text        NOT NULL,
  pk          text        NOT NULL,
  changed     jsonb       NOT NULL,
  PRIMARY KEY (customer_id, id)
) PARTITION BY LIST (customer_id);

CREATE TABLE IF NOT EXISTS audit_log (
  customer_id text        NOT NULL,
  id          bigserial,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text        NOT NULL,
  kind        text        NOT NULL,
  detail      jsonb       NOT NULL,
  PRIMARY KEY (customer_id, id)
) PARTITION BY LIST (customer_id);

CREATE TABLE IF NOT EXISTS action_proposals (
  customer_id     text        NOT NULL,
  id              text        NOT NULL,
  action          text        NOT NULL,
  actor           text        NOT NULL,
  params          jsonb       NOT NULL,
  effect          jsonb       NOT NULL,
  idempotency_key text        NOT NULL,
  hash            text        NOT NULL,
  state           text        NOT NULL,
  result          jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, id)
) PARTITION BY LIST (customer_id);

CREATE TABLE IF NOT EXISTS notices (
  customer_id text        NOT NULL,
  id          bigserial,
  at          timestamptz NOT NULL DEFAULT now(),
  groups      text[]      NOT NULL,
  text        text        NOT NULL,
  pk          text,
  PRIMARY KEY (customer_id, id)
) PARTITION BY LIST (customer_id);

-- The audit log is append-only, for everyone, the app role included.
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log е само за добавяне';
END $$;
`;

export const TENANT_TABLES = ["ontology_objects", "ontology_links", "ontology_source_records", "ontology_events", "audit_log", "action_proposals", "notices"] as const;

export async function openStore(): Promise<Db> {
  const db = await PGlite.create();
  await db.exec(BASE_DDL);
  for (const t of TENANT_TABLES) {
    await db.exec(`
      ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;
      ALTER TABLE ${t} FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS tenant ON ${t};
      CREATE POLICY tenant ON ${t}
        USING (customer_id = current_setting('app.customer_id', true))
        WITH CHECK (customer_id = current_setting('app.customer_id', true));
    `);
  }
  await db.exec(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON ontology_objects, ontology_links, ontology_source_records, ontology_events, action_proposals, notices TO ${APP_ROLE};
    GRANT SELECT, INSERT ON audit_log TO ${APP_ROLE};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
  `);
  return db;
}

const partition = (table: string, customerId: string) => `${table}_${customerId}`;
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`;
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const shortHash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 8);

/** SQL for one property's value: numbers are cast, so an index on the cast is used. */
export function propExpr(alias: string, prop: string, type: string): string {
  const raw = `(${alias}.doc->>${lit(prop)})`;
  return type === "number" ? `(${raw}::numeric)` : raw;
}

/**
 * DDL generated from the resolved schema for one tenant: its partitions, a
 * partial expression index per indexed property, link indexes and extended
 * statistics on the link table. Returned as text too, for the playground's
 * Schema tab.
 */
export function tenantDdl(customerId: string, schema: ResolvedSchema): string[] {
  const out: string[] = [];
  for (const t of TENANT_TABLES) {
    out.push(`CREATE TABLE IF NOT EXISTS ${partition(t, customerId)} PARTITION OF ${t} FOR VALUES IN (${lit(customerId)});`);
  }
  out.push(
    ...(["from_pk", "to_pk"] as const).map(
      (col) => `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = ${lit(`fk_${customerId}_${col}`)}) THEN
    ALTER TABLE ${partition("ontology_links", customerId)} ADD CONSTRAINT ${ident(`fk_${customerId}_${col}`)}
      FOREIGN KEY (customer_id, ${col}) REFERENCES ${partition("ontology_objects", customerId)} (customer_id, pk) ON DELETE CASCADE;
  END IF;
END $$;`,
    ),
    `DROP TRIGGER IF EXISTS audit_append_only ON ${partition("audit_log", customerId)};`,
    `CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON ${partition("audit_log", customerId)} FOR EACH ROW EXECUTE FUNCTION audit_append_only();`,
    `CREATE INDEX IF NOT EXISTS ${ident(`ix_${customerId}_obj_type`)} ON ${partition("ontology_objects", customerId)} (type_id) WHERE tombstoned_at IS NULL;`,
    `CREATE INDEX IF NOT EXISTS ${ident(`ix_${customerId}_links_to`)} ON ${partition("ontology_links", customerId)} (to_pk, link);`,
    `CREATE INDEX IF NOT EXISTS ${ident(`ix_${customerId}_links_mapping`)} ON ${partition("ontology_links", customerId)} (mapping_id);`,
    `CREATE STATISTICS IF NOT EXISTS ${ident(`st_${customerId}_links`)} (dependencies, ndistinct, mcv) ON from_type, link, to_type FROM ${partition("ontology_links", customerId)};`,
  );
  for (const t of schema.types.values()) {
    for (const p of t.properties.values()) {
      if (!p.indexed) continue;
      const name = `ix_${customerId}_${shortHash(`${t.name}.${p.name}`)}_${t.name}_${p.name}`.slice(0, 63);
      out.push(
        `CREATE INDEX IF NOT EXISTS ${ident(name)} ON ${partition("ontology_objects", customerId)} (${propExpr("o", p.name, p.type).replaceAll("o.doc", "doc")}) WHERE type_id = ${lit(t.name)} AND tombstoned_at IS NULL;`,
      );
    }
  }
  return out;
}

export async function ensureTenant(db: Db, customerId: string, schema: ResolvedSchema): Promise<string[]> {
  const ddl = tenantDdl(customerId, schema);
  for (const stmt of ddl) await db.exec(stmt);
  return ddl;
}

/** Runs fn as the app role, scoped to one tenant. Every app statement goes through here. */
export async function withTenant<T>(db: Db, customerId: string, fn: (tx: Tx) => Promise<T>, opts: { readOnly?: boolean; timeoutMs?: number } = {}): Promise<T> {
  return db.transaction(async (tx) => {
    if (opts.readOnly === true) await tx.exec("SET TRANSACTION READ ONLY");
    await tx.exec(`SET LOCAL ROLE ${APP_ROLE}`);
    await tx.query("SELECT set_config('app.customer_id', $1, true)", [customerId]);
    if (opts.timeoutMs !== undefined) await tx.exec(`SET LOCAL statement_timeout = ${Math.round(opts.timeoutMs)}`);
    return fn(tx);
  });
}

export async function audit(tx: Tx, customerId: string, actor: string, kind: string, detail: Json): Promise<void> {
  await tx.query("INSERT INTO audit_log (customer_id, actor, kind, detail) VALUES ($1, $2, $3, $4)", [customerId, actor, kind, JSON.stringify(detail)]);
}

/** Inserts rows in batches through jsonb_to_recordset: one statement per batch, not per row. */
export async function bulk(tx: Tx, sql: (recordset: string) => string, rows: object[], batch = 2000): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    await tx.query(sql("$1::jsonb"), [JSON.stringify(chunk)]);
  }
}
