# SPEC-02 — `csv-extract` adapter (SAP extract)

Phase 1 · `packages/records/src/extract.ts` (generic),
`packages/sap/src/extract.ts` (`sapExtractReader`: the same adapter with SAP
normalizers) · Status: implemented

## Goal

The fallback that needs the least from the customer's SAP partner, and the
first adapter to run (M15): a scheduled SAP job or query writes four CSV
files and a manifest; the platform reads them. Works with any release, no
Gateway, no API licence.

Nothing in the adapter is SAP-specific: any source that can export files
(Oracle, an accounting package) uses it with its own catalog. For SAP it is
created with SAP's normalizers, so a record from a file and the same record
from OData have the same version.

## Files

One directory per drop: `manifest.json` and one `<entity>.csv` per catalog
entity (for the machinery-dealer SAP catalog: `customer.csv`, `sale.csv`,
`machine.csv`, `serviceOrder.csv`).

`manifest.json` is written **last** by the SAP job; without it the drop is
not ready.

```json
{
  "format": "relentix-extract/1",
  "createdAt": "2026-12-16T05:40:00Z",
  "system": "PRD/100",
  "files": {
    "customer": { "file": "customer.csv", "rows": 2481, "sha256": "…" },
    "sale":     { "file": "sale.csv",     "rows": 913,  "sha256": "…" }
  }
}
```

- A catalog entity missing from `files` is "not delivered"; listing it
  fails with `unavailable`.
- CSV: RFC 4180, UTF-8 (a BOM is accepted), header row, delimiter `,` or `;`
  (per connection, default `,`), quotes `"` with `""` escaping, CRLF or LF.
- **Header names**: the catalog field names (SPEC-01) by default. A
  connection may map other headers (for example an SAP query's `KUNNR`) with
  `columns: { KUNNR: "customerNo" }`.
- Dates as `YYYY-MM-DD`, `YYYYMMDD` or `DD.MM.YYYY` (SPEC-01 normalization).

## Checks, in order (each refusal leaves the previous mirror untouched)

1. `manifest.json` exists and parses (`format` known) — else `unavailable`
   ("extract not ready").
2. The entity's file exists, its sha256 equals the manifest's — else
   `unavailable` ("extract file does not match the manifest"); counts as
   `sap_extract_manifest_mismatch_total`.
3. Every header maps to a catalog field of that entity — else
   `invalid_input` naming the column. **The file is refused**, not trimmed
   (SPEC-01 minimization).
4. Data rows equal `rows` in the manifest — else `unavailable`.
5. Each row is normalized and validated; failures go to `rejected` with the
   line number. A row with the wrong number of cells is rejected, not fatal.

## Reading

- `list(entity)` is always a **full listing**: `since` is ignored, the last
  page has `complete: true`, `cursor` and `asOf` are the manifest's
  `createdAt`.
- Pages of 500 records; the page token is the row offset. The file is parsed
  once per drop and kept in memory (volumes are thousands of rows, M15).
- `get(entity, keys)` filters the parsed file.
- `describe()` lists the entities in the manifest with the fields of their
  headers.

## Check

`check()` reads the manifest and parses every catalog entity's file. A
missing drop is a `system` failure (the job has not run yet); a column
outside the catalog is a `config` failure (the export must change).

## Transport

```ts
interface ExtractFileStore {
  read(name: string): Promise<Uint8Array | undefined>;   // undefined = not there
}
```

- Phase 1: `DirectoryFileStore` (a local or mounted directory).
- Phase 4: `SftpFileStore` through the egress proxy (M15). Adding an SSH
  dependency is a supply-chain decision for that phase.

## Acceptance (tests)

- A drop written by the test helper lists all four entities with
  `complete: true` and the expected records.
- Missing manifest; sha mismatch; row-count mismatch; an unknown column
  (`netValue`) — each refused with the specified kind.
- `;` delimiter, BOM, quoted cells with commas and newlines, `columns` map.
- A row with an invalid date is rejected with its line number; the rest of
  the file is read.
