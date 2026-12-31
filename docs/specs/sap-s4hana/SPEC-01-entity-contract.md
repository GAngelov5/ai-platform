# SPEC-01 — Record reader contract and entity catalogs

Phase 1 · Packages `packages/records` (`@platform/records`), catalogs in
packs · Status: implemented (refactored 16.12.2026)

## Goal

One read contract that **every** record source implements (SAP, Oracle,
Dynamics, Salesforce, Airtable records), so that mappings, types and agents
never see a protocol or a source's field names. Which entities a source
exposes is **data in a pack**, not code: platform code holds no customer or
industry names (ADR 0018, Decision 1).

The shape follows the source operations of established connector protocols
(Airbyte: spec, check, discover, read) and the sync rules they share with
Nango (full vs incremental, deletions only from full listings).

## Layers

```
packages/records          RecordReader, catalogs, normalizers, records,
                          check helpers, csv-extract adapter, HTTP helpers
packages/sap              SAP only: OData v2 adapter, SAP normalizers
                          (ALPHA, /Date()/), binding schema
packs/<industry>/         catalogs and per-source bindings, as JSON
  connectors/<source>/
customer connection       customizing: binding overrides, sales org, …
```

## The reader

```ts
interface RecordReader {
  readonly adapter: string;                    // "sap-odata", "csv-extract", …
  spec(): AdapterSpec;                         // config as JSON Schema (admin form)
  check(): Promise<CheckReport>;               // a little of every entity; never throws for a source failure
  describe(): Promise<SourceSchema>;           // entities and fields this connection fills
  list(entity: string, opts?: ListOptions): Promise<SourcePage>;
  get(entity: string, keys: string[]): Promise<SourceRecord[]>;
}

interface SourcePage {
  records: SourceRecord[];
  rejected: RejectedRecord[];   // failed validation: quarantined, never mirrored
  next?: string;                // opaque page token
  complete: boolean;            // true only on the LAST page of a FULL listing
  cursor: string;               // pass as `since` next time
  asOf: string;                 // when the source produced this data
}

interface SourceRecord { entity: string; key: string; fields: RecordFields; version: string }
```

- `complete: true` is the only thing that allows tombstones downstream. A
  delta listing, a failed page or a maintenance window never sets it.
  Tombstones are soft (Nango: never hard-delete on a reported deletion).
- `check` returns one entry per entity with `failure: "config"` (the customer
  or admin must act: credentials, authorization, inactive service, wrong
  column) or `"system"` (transient or ours: timeouts, 5xx, drop not ready).
  If `check` passes, a sync is expected to pass.
- No write method, by construction. Writes go through actions (ADR 0018, 9).

## Catalogs are data

```json
{
  "catalog": "machinery-dealer/sap",
  "version": 1,
  "entities": {
    "sale": {
      "key": ["documentNo", "itemNo"],
      "fields": {
        "documentNo": { "kind": "id", "required": true },
        "serialNo":   { "kind": "id" }
      }
    }
  }
}
```

- `compileCatalog` validates it with zod and builds a runtime schema per
  entity. Key fields must exist and be required.
- Field kinds: `id`, `text`, `longText` (cut to 200), `date`, `stamp`
  (date or date-time), `flag` (never null), `country` (ISO alpha-2).
- The record's `key` is the key fields' values joined with `/`.
- `version` = normalizer id + hash of the canonical fields. A source's
  adapters share one normalizer set, so the same record read from a file
  or an API gets the same version.

## Normalization

- Default (`std1`): trim, empty → null; dates from ISO, `YYYYMMDD`,
  `DD.MM.YYYY`; date-times without a zone are UTC; flags from `X`/`true`/`1`.
- SAP (`sap1`, `packages/sap`): ALPHA-out for ids (`"0000012345"` →
  `"12345"`, so they equal the numbers in Airtable); OData v2 `/Date(ms)/`;
  `00000000` and `9999-12-31` → null; a `/Date()/` at UTC midnight stays a
  date (Edm.DateTime shown as a date).

## Minimization (enforced, not just documented)

- A catalog field or a binding path matching the platform's forbidden list
  (`price|cost|margin|credit|bank|iban|netvalue|amount|technician|email|phone|salary|condition`)
  is refused when it is loaded. A pack or connection can only add to the list.
- Adapters request only catalog fields: OData `$select` is derived from the
  mapped paths; an extract file with a column outside the catalog is
  **refused**, not trimmed.
- The responsible sales employee on a sale (listed as "where maintained" in
  M15) is not in the catalog until a competency question needs it and the
  DPIA covers it. CQ 1–8 do not.

## The machinery-dealer SAP catalog

`packs/machinery-dealer/src/connectors/sap/catalog.json`. Required fields
in bold.

| Entity | Key | Fields | Ontology |
|---|---|---|---|
| `customer` | customerNo | **customerNo**, **name**, taxId, vatId, street, houseNo, postcode, city, country, blocked, deleted, changedAt | `Organization` (second source) |
| `sale` | documentNo/itemNo | **documentNo**, **itemNo**, **documentType**, salesOrg, **date**, **customerNo**, **material**, serialNo, status, changedAt | `Sale` |
| `machine` | material/serialNo | **material**, **serialNo**, equipmentNo, description, ownerCustomerNo, deliveryDate, warrantyEnd, changedAt | `Machine` |
| `serviceOrder` | orderNo | **orderNo**, **orderType**, customerNo, equipmentNo, material, serialNo, createdOn, startDate, endDate, status, shortText, changedAt | `ServiceOrder` |

## Deferred (from the research on connector practice)

- **Checkpoints inside a long full listing** (Airbyte state messages, Nango
  checkpoints). Volumes here are thousands of rows; a failed listing simply
  restarts. Needed once a source has millions of rows.
- **Per-entity sync state stored by the platform.** Today the caller keeps
  `cursor`; M8's sync job stores it per (connection, entity).

## Acceptance (tests)

- Catalog: compiles from data; refuses a missing/optional key field, a
  forbidden field and an unknown kind.
- Normalization tables (default and SAP); quarantine of a record with no key
  and one with an invalid date; a field outside the catalog is refused.
- Same values in different formats give the same version.
