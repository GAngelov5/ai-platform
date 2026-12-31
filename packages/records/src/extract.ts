import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ConnectorError } from "@platform/connectors";
import { z } from "zod";
import type { CompiledCatalog, CompiledEntity } from "./catalog.js";
import { checkEntities, withCause, type AdapterSpec, type CheckReport, type ListOptions, type RecordReader, type SourcePage, type SourceSchema } from "./reader.js";
import { buildRecord, DEFAULT_NORMALIZERS, type Normalizers, type RejectedRecord, type SourceRecord } from "./record.js";

/**
 * The `csv-extract` adapter (SPEC-02): a scheduled job in the source system
 * writes one CSV file per entity and, last, a manifest. A drop is read only
 * when the manifest is there and every file matches it. Every listing is
 * full. Works for any source that can export files (SAP, Oracle, an
 * accounting package); the catalog decides the entities.
 */

export const EXTRACT_FORMAT = "relentix-extract/1";
export const MANIFEST_FILE = "manifest.json";

export const ExtractManifestSchema = z.strictObject({
  format: z.literal(EXTRACT_FORMAT),
  createdAt: z.iso.datetime({ offset: true }),
  system: z.string().max(40).optional(),
  files: z.record(
    z.string(),
    z.strictObject({
      file: z.string().regex(/^[A-Za-z0-9._-]+\.csv$/),
      rows: z.number().int().min(0),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
});
export type ExtractManifest = z.infer<typeof ExtractManifestSchema>;

/** The connection's settings. Secrets (SFTP keys) are not here. */
export const CsvExtractConfigSchema = z.strictObject({
  delimiter: z.enum([",", ";"]).default(","),
  /** Header name in the file → catalog field, for exports that keep their own column names. */
  columns: z.record(z.string(), z.string()).default({}),
});
export type CsvExtractConfig = z.input<typeof CsvExtractConfigSchema>;
export type CsvDelimiter = "," | ";";

/** Where drops are read from: a directory now, SFTP through the egress proxy later (SPEC-05). */
export interface ExtractFileStore {
  /** The file's bytes, or undefined when it is not there. */
  read(name: string): Promise<Uint8Array | undefined>;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** A local or mounted directory. Names are plain file names: no paths, so no traversal. */
export class DirectoryFileStore implements ExtractFileStore {
  constructor(private readonly dir: string) {}

  async read(name: string): Promise<Uint8Array | undefined> {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) throw new Error(`Invalid extract file name ${name}`);
    try {
      return await readFile(join(this.dir, name));
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw new Error(`Reading extract file ${name} failed`, { cause: error });
    }
  }
}

/** One CSV row and the line it starts on (1-based, header is line 1). */
export interface CsvRow {
  line: number;
  cells: string[];
}

/** RFC 4180: quoted cells may hold delimiters, quotes ("") and line breaks. A leading BOM is dropped. */
export function parseCsv(input: string, delimiter: CsvDelimiter = ","): CsvRow[] {
  const text = input.startsWith("﻿") ? input.slice(1) : input;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let rowHasContent = false;
  const endRow = () => {
    cells.push(cell);
    if (rowHasContent || cells.length > 1 || cell !== "") rows.push({ line: rowLine, cells });
    cells = [];
    cell = "";
    rowHasContent = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      rowHasContent = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      rowHasContent = true;
    } else if (ch === "\r" && text[i + 1] === "\n") {
      // CRLF: the \n ends the row.
    } else if (ch === "\n") {
      endRow();
      line++;
      rowLine = line;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new ConnectorError("invalid_input", `CSV has an unclosed quote starting on line ${rowLine}`, "csv-extract");
  if (cell !== "" || cells.length > 0 || rowHasContent) endRow();
  return rows;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Entry = { record: SourceRecord; rejected?: undefined } | { record?: undefined; rejected: RejectedRecord };

interface ParsedEntity {
  /** Records and rejections in file order, so pages slice both the same way. */
  entries: Entry[];
  fields: string[];
}

const PageTokenSchema = z.strictObject({ drop: z.string(), offset: z.number().int().min(0) });
type PageToken = z.infer<typeof PageTokenSchema>;

export interface CsvExtractReaderOptions {
  catalog: CompiledCatalog;
  store: ExtractFileStore;
  config?: CsvExtractConfig;
  /** The source system's normalizers (SAP: ALPHA, its dates), shared with its other adapters. */
  normalizers?: Normalizers;
  pageSize?: number;
  /** Names the source in errors and metrics, e.g. "sap". */
  connectorId?: string;
}

export class CsvExtractReader implements RecordReader {
  readonly adapter = "csv-extract";
  private readonly cache = new Map<string, ParsedEntity>();
  private readonly config: z.infer<typeof CsvExtractConfigSchema>;
  private readonly id: string;

  constructor(private readonly opts: CsvExtractReaderOptions) {
    this.config = CsvExtractConfigSchema.parse(opts.config ?? {});
    this.id = opts.connectorId ?? "csv-extract";
  }

  spec(): AdapterSpec {
    return { adapter: this.adapter, title: "Scheduled CSV extract", config: z.toJSONSchema(CsvExtractConfigSchema) };
  }

  private error(kind: ConnectorError["kind"], message: string): ConnectorError {
    return new ConnectorError(kind, message, this.id);
  }

  private async manifest(): Promise<ExtractManifest> {
    const bytes = await this.opts.store.read(MANIFEST_FILE);
    if (bytes === undefined) throw this.error("unavailable", "The extract is not ready: no manifest");
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch (error) {
      throw withCause(this.error("unavailable", "The extract manifest is not valid JSON"), error);
    }
    const parsed = ExtractManifestSchema.safeParse(json);
    if (!parsed.success) throw this.error("unavailable", `The extract manifest is invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`);
    return parsed.data;
  }

  private headerField(entity: CompiledEntity, header: string): string {
    const name = this.config.columns[header] ?? header;
    // Refused, not trimmed: the platform must not hold a field outside the catalog (SPEC-01).
    if (!entity.hasField(name)) throw this.error("invalid_input", `The extract for ${entity.name} has a column outside the catalog: ${header}`);
    return name;
  }

  private async load(entityName: string, manifest: ExtractManifest): Promise<{ drop: string; parsed: ParsedEntity }> {
    const entity = this.opts.catalog.entity(entityName);
    const entry = manifest.files[entityName];
    if (entry === undefined) throw this.error("unavailable", `The extract has no ${entityName} file`);
    const drop = `${manifest.createdAt}:${entry.sha256}`;
    const cached = this.cache.get(`${entityName}:${drop}`);
    if (cached !== undefined) return { drop, parsed: cached };

    const bytes = await this.opts.store.read(entry.file);
    if (bytes === undefined) throw this.error("unavailable", `The extract file ${entry.file} is missing`);
    if (sha256(bytes) !== entry.sha256) throw this.error("unavailable", `The extract file ${entry.file} does not match the manifest`);

    const [header, ...rows] = parseCsv(Buffer.from(bytes).toString("utf8"), this.config.delimiter);
    if (header === undefined) throw this.error("unavailable", `The extract file ${entry.file} has no header`);
    const fields = header.cells.map((h) => this.headerField(entity, h.trim()));
    if (new Set(fields).size !== fields.length) throw this.error("invalid_input", `The extract for ${entityName} names a field twice`);
    if (rows.length !== entry.rows) throw this.error("unavailable", `The extract file ${entry.file} has ${rows.length} rows, the manifest says ${entry.rows}`);

    const entries: Entry[] = rows.map((row) => {
      const at = `line ${row.line}`;
      if (row.cells.length !== fields.length) return { rejected: { entity: entityName, key: null, at, reason: `expected ${fields.length} cells, found ${row.cells.length}` } };
      const raw: { [field: string]: string } = {};
      fields.forEach((f, i) => {
        raw[f] = row.cells[i] ?? "";
      });
      const built = buildRecord(entity, raw, this.opts.normalizers ?? DEFAULT_NORMALIZERS);
      return built.ok ? { record: built.record } : { rejected: { entity: entityName, key: built.key, at, reason: built.reason } };
    });
    const parsed = { entries, fields };
    // One drop per entity is kept.
    for (const k of this.cache.keys()) if (k.startsWith(`${entityName}:`)) this.cache.delete(k);
    this.cache.set(`${entityName}:${drop}`, parsed);
    return { drop, parsed };
  }

  async check(): Promise<CheckReport> {
    let manifest: ExtractManifest | undefined;
    let manifestError: unknown;
    try {
      manifest = await this.manifest();
    } catch (error) {
      manifestError = error;
    }
    return checkEntities(this.opts.catalog.entityNames, async (entity) => {
      if (manifest === undefined) throw manifestError instanceof Error ? manifestError : new Error("The extract manifest could not be read");
      await this.load(entity, manifest);
    });
  }

  async describe(): Promise<SourceSchema> {
    const manifest = await this.manifest();
    const entities: SourceSchema["entities"] = [];
    for (const entity of this.opts.catalog.entityNames) {
      if (manifest.files[entity] === undefined) continue;
      const { parsed } = await this.load(entity, manifest);
      entities.push({ entity, fields: parsed.fields });
    }
    return { adapter: this.adapter, catalog: this.opts.catalog.name, entities };
  }

  private decodeToken(token: string): PageToken {
    try {
      return PageTokenSchema.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));
    } catch (error) {
      throw withCause(this.error("invalid_input", "Invalid page token for the extract"), error);
    }
  }

  async list(entity: string, opts: ListOptions = {}): Promise<SourcePage> {
    const manifest = await this.manifest();
    const { drop, parsed } = await this.load(entity, manifest);
    const token = opts.page === undefined ? undefined : this.decodeToken(opts.page);
    if (token !== undefined && token.drop !== drop) throw this.error("invalid_input", "The extract changed during the listing; start the listing again");
    const offset = token?.offset ?? 0;
    const size = this.opts.pageSize ?? 500;
    const records: SourceRecord[] = [];
    const rejected: RejectedRecord[] = [];
    for (const e of parsed.entries.slice(offset, offset + size)) {
      if (e.rejected === undefined) records.push(e.record);
      else rejected.push(e.rejected);
    }
    const end = offset + size >= parsed.entries.length;
    const page: SourcePage = { records, rejected, complete: end, cursor: manifest.createdAt, asOf: manifest.createdAt };
    if (!end) page.next = Buffer.from(JSON.stringify({ drop, offset: offset + size } satisfies PageToken)).toString("base64url");
    return page;
  }

  async get(entity: string, keys: string[]): Promise<SourceRecord[]> {
    const wanted = new Set(keys);
    const { parsed } = await this.load(entity, await this.manifest());
    return parsed.entries.flatMap((e) => (e.record !== undefined && wanted.has(e.record.key) ? [e.record] : []));
  }
}
