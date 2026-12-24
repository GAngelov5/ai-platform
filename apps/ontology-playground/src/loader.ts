import { createHash } from "node:crypto";
import { LineCounter, parseDocument } from "yaml";
import type { z } from "zod";
import {
  BindingsFileSchema,
  CustomerFileSchema,
  CustomerSchemaFileSchema,
  MappingsFileSchema,
  PackFileSchema,
} from "./metamodel.js";
import type {
  ActionDef,
  Binding,
  Classification,
  CustomerFile,
  DerivedDef,
  ExtendDef,
  Label,
  Mapping,
  MappingsFile,
  PackFile,
  PropertyDef,
  PropertyType,
  RowRule,
  TypeDef,
  Where,
} from "./metamodel.js";

// ---------------------------------------------------------------------------
// Files: read from disk, overridable in memory from the playground's editor
// ---------------------------------------------------------------------------

export interface FileSource {
  read(path: string): string;
}

export interface SchemaProblem {
  file: string;
  line?: number;
  col?: number;
  path: string;
  message: string;
}

export class SchemaLoadError extends Error {
  constructor(readonly problems: SchemaProblem[]) {
    super(problems.map(formatProblem).join("\n"));
    this.name = "SchemaLoadError";
  }
}

export const formatProblem = (p: SchemaProblem): string =>
  `${p.file}${p.line === undefined ? "" : `:${p.line}:${p.col ?? 1}`} ${p.path === "" ? "" : `${p.path}: `}${p.message}`;

/** Parses one YAML file against a zod schema; every problem names the file, line and column. */
export function parseYaml<S extends z.ZodType>(file: string, text: string, schema: S): z.infer<S> {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false });
  if (doc.errors.length > 0) {
    throw new SchemaLoadError(
      doc.errors.map((e) => {
        const pos = lineCounter.linePos(e.pos[0]);
        return { file, line: pos.line, col: pos.col, path: "", message: e.message.split("\n")[0] ?? e.message };
      }),
    );
  }
  const parsed = schema.safeParse(doc.toJS());
  if (parsed.success) return parsed.data;
  throw new SchemaLoadError(
    parsed.error.issues.map((issue) => {
      const path = issue.path.map(String);
      let at: number | undefined;
      for (let n = path.length; n >= 0 && at === undefined; n--) {
        const node: unknown = doc.getIn(path.slice(0, n), true);
        at = rangeStart(node);
      }
      const pos = at === undefined ? undefined : lineCounter.linePos(at);
      return { file, line: pos?.line, col: pos?.col, path: path.join("."), message: issue.message };
    }),
  );
}

function rangeStart(node: unknown): number | undefined {
  if (typeof node !== "object" || node === null || !("range" in node)) return undefined;
  const range: unknown = node.range;
  return Array.isArray(range) && typeof range[0] === "number" ? range[0] : undefined;
}

// ---------------------------------------------------------------------------
// The resolved schema
// ---------------------------------------------------------------------------

export interface ResolvedProperty {
  name: string;
  type: PropertyType;
  list?: string;
  indexed: boolean;
  required: boolean;
  classification: Classification;
  /** For confidential and pii properties: who may see them. Undefined: everyone who sees the type. */
  visibleTo?: Set<string>;
  label: Label;
  description?: Label;
  origin: string;
  derived?: DerivedDef;
}

export interface ResolvedLink {
  name: string;
  to: string;
  required: boolean;
  label: Label;
  origin: string;
}

export interface ResolvedType {
  name: string;
  kind: TypeDef["kind"];
  label: Label;
  description?: Label;
  key: string[];
  origin: string;
  extendedBy: string[];
  visibleTo: Set<string>;
  properties: Map<string, ResolvedProperty>;
  links: Map<string, ResolvedLink>;
  rows: RowRule[];
}

export interface ResolvedAction extends ActionDef {
  name: string;
  origin: string;
}

export interface ResolvedSchema {
  customer: string;
  version: string;
  layers: { name: string; version: string; label: Label; kind: "pack" | "customer" }[];
  groups: Map<string, { label: Label; origin: string }>;
  codeLists: Map<string, string[]>;
  types: Map<string, ResolvedType>;
  actions: Map<string, ResolvedAction>;
  warnings: string[];
}

export const ADMIN_GROUP = "platform.admin";
const label = (en: string): Label => ({ en, bg: en });

interface Layer {
  file: string;
  name: string;
  version: string;
  label: Label;
  kind: "pack" | "customer";
  codeLists: Record<string, string[]>;
  codeListAdds: Record<string, string[]>;
  groups: PackFile["groups"];
  types: Record<string, TypeDef>;
  extend: Record<string, ExtendDef>;
  actions: Record<string, ActionDef>;
  narrow: string[];
}

/**
 * Resolves core → industry packs → customer extension into one frozen schema
 * (ADR 0018 decision 3). A later layer may add types, properties, links,
 * derived properties, grants and row rules; it may never change or remove
 * what an earlier layer defined.
 */
export function resolveSchema(files: FileSource, customerDir: string): ResolvedSchema {
  const customerSchemaFile = `${customerDir}/schema.yaml`;
  const customer = parseYaml(customerSchemaFile, files.read(customerSchemaFile), CustomerSchemaFileSchema);
  const layers: Layer[] = [];
  const problems: SchemaProblem[] = [];
  const order = ["core", ...customer.extends.map((e) => e.split("@")[0] ?? e).filter((n) => n !== "core")];
  const wanted = new Map(customer.extends.map((e) => [e.split("@")[0] ?? e, Number(e.split("@")[1])]));
  if (!wanted.has("core")) problems.push({ file: customerSchemaFile, path: "extends", message: "всеки клиент разширява core@1" });
  for (const name of order) {
    const file = `packs/${name}.yaml`;
    let text: string;
    try {
      text = files.read(file);
    } catch {
      problems.push({ file: customerSchemaFile, path: "extends", message: `непознат пакет „${name}“` });
      continue;
    }
    const pack = parseYaml(file, text, PackFileSchema);
    const major = Number(pack.version.split(".")[0]);
    if (wanted.get(name) !== major) {
      problems.push({ file: customerSchemaFile, path: "extends", message: `изисква ${name}@${wanted.get(name) ?? "?"}, а пакетът е версия ${pack.version}` });
    }
    layers.push({
      file,
      name: pack.pack,
      version: pack.version,
      label: pack.label,
      kind: "pack",
      codeLists: Object.fromEntries(Object.entries(pack.codeLists).flatMap(([k, v]) => ("values" in v ? [[k, v.values]] : []))),
      codeListAdds: Object.fromEntries(Object.entries(pack.codeLists).flatMap(([k, v]) => ("add" in v ? [[k, v.add]] : []))),
      groups: pack.groups,
      types: pack.types,
      extend: pack.extend,
      actions: pack.actions,
      narrow: [],
    });
  }
  layers.push({
    file: customerSchemaFile,
    name: customer.customer,
    version: "customer",
    label: label(customer.customer),
    kind: "customer",
    codeLists: {},
    codeListAdds: Object.fromEntries(Object.entries(customer.codeLists).map(([k, v]) => [k, v.add])),
    groups: customer.groups,
    types: customer.types,
    extend: customer.extend,
    actions: {},
    narrow: Object.keys(customer.narrow),
  });
  if (problems.length > 0) throw new SchemaLoadError(problems);
  return build(customer.customer, layers);
}

function build(customerId: string, layers: Layer[]): ResolvedSchema {
  const problems: SchemaProblem[] = [];
  const warnings: string[] = [];
  const groups = new Map<string, { label: Label; origin: string }>([[ADMIN_GROUP, { label: { en: "Platform admin (no content)", bg: "Администратор (без съдържание)" }, origin: "platform" }]]);
  const codeLists = new Map<string, string[]>();
  const types = new Map<string, ResolvedType>();
  const actions = new Map<string, ResolvedAction>();
  const derivedDefs: { owner: string; name: string; def: DerivedDef; file: string }[] = [];

  for (const layer of layers) {
    const fail = (path: string, message: string) => problems.push({ file: layer.file, path, message });
    for (const g of layer.groups) groups.set(g.id, { label: g.label, origin: layer.name });
    for (const [name, values] of Object.entries(layer.codeLists)) {
      if (codeLists.has(name)) fail(`codeLists.${name}`, `списъкът с кодове ${name} вече е дефиниран от по-ранен слой`);
      else codeLists.set(name, [...values]);
    }
    for (const [name, add] of Object.entries(layer.codeListAdds)) {
      const existing = codeLists.get(name);
      if (existing === undefined) fail(`codeLists.${name}`, `не може да се добавя към непознат списък с кодове ${name}`);
      else codeLists.set(name, [...existing, ...add.filter((v) => !existing.includes(v))]);
    }
    for (const [name, def] of Object.entries(layer.types)) {
      if (types.has(name)) {
        fail(`types.${name}`, `типът ${name} вече е дефиниран от ${types.get(name)?.origin ?? "по-ранен слой"}; използвайте extend`);
        continue;
      }
      const t: ResolvedType = {
        name,
        kind: def.kind,
        label: def.label,
        description: def.description,
        key: def.key,
        origin: layer.name,
        extendedBy: [],
        visibleTo: new Set(def.visibleTo),
        properties: new Map(),
        links: new Map(),
        rows: [...def.rows],
      };
      for (const [p, pdef] of Object.entries(def.properties)) t.properties.set(p, toProperty(p, pdef, layer.name));
      for (const [l, ldef] of Object.entries(def.links)) t.links.set(l, { name: l, to: ldef.to, required: ldef.required, label: ldef.label ?? label(l), origin: layer.name });
      for (const [d, ddef] of Object.entries(def.derived)) derivedDefs.push({ owner: name, name: d, def: ddef, file: layer.file });
      types.set(name, t);
    }
    for (const [name, ext] of Object.entries(layer.extend)) {
      const t = types.get(name);
      if (t === undefined) {
        if (layer.kind === "pack") warnings.push(`${layer.name}: пропуснато „extend ${name}“: нито един инсталиран пакет не дефинира ${name}`);
        else fail(`extend.${name}`, `не може да се разшири непознат тип ${name}`);
        continue;
      }
      t.extendedBy.push(layer.name);
      for (const g of ext.visibleTo) t.visibleTo.add(g);
      for (const [p, pdef] of Object.entries(ext.properties)) {
        if (t.properties.has(p)) fail(`extend.${name}.properties.${p}`, `${name}.${p} вече е дефинирано от ${t.properties.get(p)?.origin ?? "по-ранен слой"}; слой не може да го променя`);
        else t.properties.set(p, toProperty(p, pdef, layer.name));
      }
      for (const [l, ldef] of Object.entries(ext.links)) {
        if (t.links.has(l)) fail(`extend.${name}.links.${l}`, `${name}.${l} вече е дефинирано`);
        else t.links.set(l, { name: l, to: ldef.to, required: ldef.required, label: ldef.label ?? label(l), origin: layer.name });
      }
      for (const [d, ddef] of Object.entries(ext.derived)) derivedDefs.push({ owner: name, name: d, def: ddef, file: layer.file });
      t.rows.push(...ext.rows);
      for (const [p, gs] of Object.entries(ext.grants)) {
        const prop = t.properties.get(p);
        if (prop === undefined) {
          fail(`extend.${name}.grants.${p}`, `не може да се даде достъп до непознато свойство ${name}.${p}`);
          continue;
        }
        prop.visibleTo ??= new Set();
        for (const g of gs) prop.visibleTo.add(g);
      }
    }
    for (const n of layer.narrow) {
      const [typeName = "", propName = ""] = n.split(".");
      const prop = types.get(typeName)?.properties.get(propName);
      if (prop === undefined) fail(`narrow.${n}`, `не може да се стесни непознато свойство ${n}`);
      else prop.required = true;
    }
    for (const [name, def] of Object.entries(layer.actions)) {
      if (actions.has(name)) fail(`actions.${name}`, `действието ${name} вече е дефинирано`);
      else actions.set(name, { ...def, name, origin: layer.name });
    }
  }

  // Derived properties become read-only properties of their owner type.
  for (const { owner, name, def, file } of derivedDefs) {
    const fail = (message: string) => problems.push({ file, path: `${owner}.derived.${name}`, message });
    const t = types.get(owner);
    if (t === undefined) continue;
    if (t.properties.has(name)) {
      fail(`${owner}.${name} вече е дефинирано`);
      continue;
    }
    let valueType: PropertyType = def.fn === "count" ? "number" : "boolean";
    if (def.over.from === undefined) {
      if (!t.links.has(def.over.link)) fail(`${owner} няма връзка ${def.over.link}`);
    } else {
      const from = types.get(def.over.from);
      const link = from?.links.get(def.over.link);
      if (from === undefined || link === undefined) fail(`${def.over.from}.${def.over.link} не съществува`);
      else if (link.to !== owner) fail(`${def.over.from}.${def.over.link} сочи към ${link.to}, а не към ${owner}`);
      if (def.fn === "max") {
        const src = def.property === undefined ? undefined : from?.properties.get(def.property);
        if (src === undefined) fail(`max изисква свойство на ${def.over.from}`);
        else valueType = src.type;
      }
    }
    t.properties.set(name, {
      name,
      type: valueType,
      indexed: true,
      required: false,
      classification: "internal",
      label: def.label ?? label(name),
      origin: file.startsWith("packs/") ? (file.split("/")[1]?.replace(".yaml", "") ?? file) : customerId,
      derived: def,
    });
  }

  // Cross-references.
  const knownGroup = (g: string) => groups.has(g);
  for (const t of types.values()) {
    const file = layers.find((l) => l.name === t.origin)?.file ?? "?";
    for (const g of t.visibleTo) {
      if (!knownGroup(g)) {
        t.visibleTo.delete(g);
        warnings.push(`${t.name}: групата ${g} не е инсталирана; премахната е от visibleTo`);
      }
    }
    for (const p of t.properties.values()) {
      if (p.type === "code" && (p.list === undefined || !codeLists.has(p.list))) {
        problems.push({ file, path: `types.${t.name}.properties.${p.name}`, message: `списъкът с кодове ${p.list ?? "(липсва)"} не съществува` });
      }
      if (p.classification !== "internal" && p.visibleTo === undefined) p.visibleTo = new Set();
      for (const g of p.visibleTo ?? []) if (!knownGroup(g)) p.visibleTo?.delete(g);
    }
    for (const l of t.links.values()) {
      if (!types.has(l.to)) problems.push({ file, path: `types.${t.name}.links.${l.name}`, message: `връзката ${l.name} сочи към ${l.to}, който никой инсталиран слой не дефинира` });
    }
    for (const r of t.rows) {
      for (const p of Object.keys(r.where)) {
        if (!t.properties.has(p)) problems.push({ file, path: `types.${t.name}.rows`, message: `правилото за редове ползва непознато свойство ${p}` });
      }
    }
  }
  for (const a of actions.values()) {
    const file = layers.find((l) => l.name === a.origin)?.file ?? "?";
    if (!types.has(a.effect.type)) problems.push({ file, path: `actions.${a.name}.effect`, message: `типът на ефекта ${a.effect.type} не съществува` });
    for (const [p, def] of Object.entries(a.parameters)) {
      if (def.type === "ref" && (def.to === undefined || !types.has(def.to))) problems.push({ file, path: `actions.${a.name}.parameters.${p}`, message: `параметър от тип ref изисква съществуващ тип в "to"` });
    }
    for (const pre of a.preconditions) {
      if (!(pre.param in a.parameters)) problems.push({ file, path: `actions.${a.name}.preconditions`, message: `предусловието ползва непознат параметър ${pre.param}` });
    }
    for (const g of a.groups) if (!knownGroup(g)) problems.push({ file, path: `actions.${a.name}.groups`, message: `непозната група ${g}` });
  }
  if (problems.length > 0) throw new SchemaLoadError(problems);

  const version = createHash("sha256")
    .update(JSON.stringify(layers.map((l) => [l.name, l.version, l.types, l.extend, l.actions, l.codeLists, l.codeListAdds, l.narrow])))
    .digest("hex")
    .slice(0, 12);
  return {
    customer: customerId,
    version,
    layers: layers.map((l) => ({ name: l.name, version: l.version, label: l.label, kind: l.kind })),
    groups,
    codeLists,
    types,
    actions,
    warnings,
  };
}

function toProperty(name: string, def: PropertyDef, origin: string): ResolvedProperty {
  const p: ResolvedProperty = {
    name,
    type: def.type,
    indexed: def.indexed,
    required: def.required,
    classification: def.classification,
    label: def.label ?? label(name),
    origin,
  };
  if (def.list !== undefined) p.list = def.list;
  if (def.description !== undefined) p.description = def.description;
  if (def.visibleTo !== undefined) p.visibleTo = new Set(def.visibleTo);
  return p;
}

// ---------------------------------------------------------------------------
// Customer configuration
// ---------------------------------------------------------------------------

export interface CustomerConfig {
  dir: string;
  customer: CustomerFile;
  schema: ResolvedSchema;
  mappings: Mapping[];
  valueMaps: MappingsFile["valueMaps"];
  bindings: Binding[];
}

export function loadCustomer(files: FileSource, dir: string): CustomerConfig {
  const customer = parseYaml(`${dir}/customer.yaml`, files.read(`${dir}/customer.yaml`), CustomerFileSchema);
  const schema = resolveSchema(files, dir);
  const mappingsFile = parseYaml(`${dir}/mappings.yaml`, files.read(`${dir}/mappings.yaml`), MappingsFileSchema);
  const bindings = parseYaml(`${dir}/bindings.yaml`, files.read(`${dir}/bindings.yaml`), BindingsFileSchema).bindings;
  const problems: SchemaProblem[] = [];
  const mfile = `${dir}/mappings.yaml`;
  const ids = new Set<string>();
  for (const m of mappingsFile.mappings) {
    if (ids.has(m.id)) problems.push({ file: mfile, path: `mappings.${m.id}`, message: "повтарящ се идентификатор на съпоставяне" });
    ids.add(m.id);
    const t = schema.types.get(m.type);
    if (t === undefined) {
      problems.push({ file: mfile, path: `mappings.${m.id}.type`, message: `непознат тип ${m.type}` });
      continue;
    }
    for (const p of Object.keys(m.properties)) {
      const prop = t.properties.get(p);
      if (prop === undefined) problems.push({ file: mfile, path: `mappings.${m.id}.properties.${p}`, message: `${m.type} няма свойство ${p}` });
      else if (prop.derived !== undefined) problems.push({ file: mfile, path: `mappings.${m.id}.properties.${p}`, message: `${m.type}.${p} е изчислимо; не може да се съпоставя` });
    }
    for (const [l, spec] of Object.entries(m.links)) {
      const link = t.links.get(l);
      if (link === undefined) problems.push({ file: mfile, path: `mappings.${m.id}.links.${l}`, message: `${m.type} няма връзка ${l}` });
      else if (link.to !== spec.type) problems.push({ file: mfile, path: `mappings.${m.id}.links.${l}`, message: `${m.type}.${l} сочи към ${link.to}, а не към ${spec.type}` });
    }
    for (const k of m.identity.matchOn) {
      if ("key" in k && !t.properties.has(k.key)) problems.push({ file: mfile, path: `mappings.${m.id}.identity`, message: `ключът за съвпадение ${k.key} не е свойство на ${m.type}` });
      if ("source" in k && !mappingsFile.mappings.some((o) => o.source === k.source && o.from.entity === k.entity && o.type === m.type))
        problems.push({ file: mfile, path: `mappings.${m.id}.identity`, message: `няма съпоставяне от ${k.source}/${k.entity} към ${m.type}, в чиито ключове да се търси` });
    }
    for (const [l, spec] of Object.entries(m.links)) {
      const via = spec.via;
      if ("source" in via && !mappingsFile.mappings.some((o) => o.source === via.source && o.from.entity === via.entity && o.type === spec.type))
        problems.push({ file: mfile, path: `mappings.${m.id}.links.${l}`, message: `няма съпоставяне от ${via.source}/${via.entity} към ${spec.type}, в чиито ключове да се търси` });
    }
  }
  for (const id of customer.syncOrder) if (!ids.has(id)) problems.push({ file: `${dir}/customer.yaml`, path: "syncOrder", message: `непознато съпоставяне ${id}` });
  for (const b of bindings) {
    if (!schema.actions.has(b.action)) problems.push({ file: `${dir}/bindings.yaml`, path: `bindings.${b.action}`, message: `нито един инсталиран пакет не дефинира действие ${b.action}` });
    if (!ids.has(b.refresh.mapping)) problems.push({ file: `${dir}/bindings.yaml`, path: `bindings.${b.action}.refresh`, message: `непознато съпоставяне ${b.refresh.mapping}` });
  }
  for (const [dg, gs] of Object.entries(customer.groupMap)) {
    for (const g of gs) if (!schema.groups.has(g)) problems.push({ file: `${dir}/customer.yaml`, path: `groupMap.${dg}`, message: `непозната група на платформата ${g}` });
  }
  if (problems.length > 0) throw new SchemaLoadError(problems);
  return { dir, customer, schema, mappings: mappingsFile.mappings, valueMaps: mappingsFile.valueMaps, bindings };
}

/** The platform groups of a persona, from its directory groups through the customer's group map. */
export function groupsOf(config: CustomerConfig, personaId: string): Set<string> {
  const persona = config.customer.personas.find((p) => p.id === personaId);
  if (persona === undefined) throw new Error(`Непозната персона ${personaId}`);
  return new Set(persona.directoryGroups.flatMap((g) => config.customer.groupMap[g] ?? []));
}

export type { Where };
