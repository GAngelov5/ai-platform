import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompiledCatalog } from "./catalog.js";
import { EXTRACT_FORMAT, MANIFEST_FILE, parseCsv, type CsvDelimiter, type ExtractManifest } from "./extract.js";

/** One extract row: catalog field → cell text. */
export interface ExtractRow {
  readonly [field: string]: string;
}
export interface ExtractRows {
  readonly [entity: string]: readonly ExtractRow[];
}

function csvCell(v: string, delimiter: CsvDelimiter): string {
  return v.includes(delimiter) || v.includes('"') || v.includes("\n") || v.includes("\r") ? `"${v.replaceAll('"', '""')}"` : v;
}

/** Render rows as CSV with the entity's catalog fields as the header. */
export function toCsv(fields: readonly string[], rows: readonly ExtractRow[], delimiter: CsvDelimiter = ","): string {
  const lines = [fields.join(delimiter), ...rows.map((r) => fields.map((f) => csvCell(r[f] ?? "", delimiter)).join(delimiter))];
  return `${lines.join("\r\n")}\r\n`;
}

/** Write a complete drop (one file per catalog entity, manifest last). Returns the manifest. */
export async function writeExtractDrop(
  dir: string,
  catalog: CompiledCatalog,
  rows: ExtractRows,
  opts: { delimiter?: CsvDelimiter; createdAt?: string; files?: { readonly [entity: string]: string } } = {},
): Promise<ExtractManifest> {
  const manifest: ExtractManifest = { format: EXTRACT_FORMAT, createdAt: opts.createdAt ?? "2026-12-16T05:40:00Z", system: "PRD/100", files: {} };
  const delimiter = opts.delimiter ?? ",";
  for (const name of catalog.entityNames) {
    const csv = opts.files?.[name] ?? toCsv(catalog.entity(name).fields.map((f) => f.name), rows[name] ?? [], delimiter);
    const file = `${name}.csv`;
    await writeFile(join(dir, file), csv);
    manifest.files[name] = { file, rows: parseCsv(csv, delimiter).length - 1, sha256: createHash("sha256").update(csv).digest("hex") };
  }
  await writeFile(join(dir, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
  return manifest;
}
