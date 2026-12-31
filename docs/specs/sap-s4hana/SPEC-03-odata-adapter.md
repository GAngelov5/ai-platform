# SPEC-03 — `sap-odata` adapter

Phase 2 · `packages/sap/src/odata.ts`, `bindings.ts`; bindings in
`packs/machinery-dealer/src/connectors/sap/odata-bindings.json` · Status:
implemented (refactored 16.12.2026; transport auth is basic or none in this
phase, mTLS and BTP are SPEC-04)

## Goal

Read the four entities from S/4HANA's **released OData v2 APIs** (SAP
Gateway), with paging, deltas, scoping and minimization, and map every
failure to the platform's connector error vocabulary.

## Bindings are data

A pack ships one bindings file per catalog (`{ "catalog": "…", "bindings":
{ "<entity>": … } }`), validated with zod when the reader is built. The
reader refuses bindings for another catalog, an override for an entity
without a binding, a mapped field the catalog does not have, and an
unmapped required field. A binding tells the adapter how one entity is read
from one OData entity set:

```ts
interface ODataBinding {
  service: string;          // "/sap/opu/odata/sap/API_SALES_ORDER_SRV"
  entitySet: string;        // "A_SalesOrder"
  confidence: "standard" | "candidate";  // candidate = confirm against $metadata (SPEC-05)
  filter?: string;          // static OData filter, e.g. "Customer ne ''"
  scope?: string;           // property filtered by the connection's sales organization
  delta?: { property: string; type: "datetime" | "datetimeoffset" };
  explode?: string;         // a to-many navigation whose items become one record each
  itemWhere?: { path: string; in: string[] };   // client-side filter on exploded items
  requireSelection?: string; // the connection must set filter or itemWhere; the text says how
  fields: Record<string, string>; // catalog field ← path
}
```

- **Paths**: `/`-separated. `to_X/Y` reads a to-one navigation or, on a
  collection, its first element; `to_X/[Prop=Value]/Y` picks the first
  element where `Prop = Value`; under `explode`, `to_Item/Y` reads the
  current item.
- `$select` and `$expand` are **derived** from the mapped paths (and
  `itemWhere`, `[Prop=…]` predicates): nothing outside the allowlist is ever
  requested.
- Every required catalog field must be mapped; this is checked when the
  reader is built.
- `requireSelection` keeps minimization in data: the machinery pack's `sale`
  binding requires the connection to say which orders are machine sales, so
  spare-part sales are never read.
- A connection may override any binding field (`overrides.sale.filter`,
  `overrides.machine.fields.ownerCustomerNo`…). This is where customizing
  lives: order types, partner functions, custom `YY1_` fields.

## Default bindings (S/4HANA, OData v2)

| Entity | Service · entity set | Confidence | Notes |
|---|---|---|---|
| `customer` | `API_BUSINESS_PARTNER` · `A_BusinessPartner` | standard | `filter: Customer ne ''`; expands `to_Customer` (tax numbers, deletion flag) and `to_BusinessPartnerAddress`; delta on `LastChangeDate` (date precision) |
| `sale` | `API_SALES_ORDER_SRV` · `A_SalesOrder` | standard | explodes `to_Item`; `scope: SalesOrganization`; delta on `LastChangeDateTime`; `requireSelection`: the connection sets the machine-sale filter (order types and/or material groups); no serial number in this API (see below) |
| `machine` | `API_EQUIPMENT` · `Equipment` | candidate | `Material`, `SerialNumber`, `EquipmentName`; owner partner function is customizing → override |
| `serviceOrder` | `API_MAINTENANCEORDER` · `MaintenanceOrder` | candidate | for PM/CS service; customers on S/4HANA Service use `API_SERVICE_ORDER_SRV` instead (override) |

- Customers are client-level master data and cannot be scoped by sales
  organization in OData v2 without a second query; the default reads all
  business partners with a customer role. A connection can add a `filter`.
- Serial numbers of sold machines live on deliveries
  (`API_OUTBOUND_DELIVERY_SRV`), not on sales orders. Phase 2 leaves
  `sale.serialNo` null on OData; machines are linked through `machine`. If
  CQ 6 needs it, a fifth binding reads delivery serial numbers (decided in
  phase 5).

## Requests

- `GET {base}{service}/{entitySet}?$format=json&$select=…&$expand=…&$filter=…&$top=500&$skip=N&$orderby={key props}`,
  plus `sap-client` when the connection sets a client.
- **Paging**: follow `d.__next` when the server returns one (server-driven,
  `$skiptoken`); otherwise `$skip` until a short page. The page token is
  opaque (`skip:N` or the relative `__next`).
- **Deltas**: with `since`, add `{delta.property} ge datetime'…'` (date
  precision, the whole day is re-read; harmless because versions are hashes)
  or `datetimeoffset'…'`. The returned `cursor` is the run's start minus a
  10-minute overlap for clock skew. Delta listings are never `complete`.
- Without `since`: full listing; the last page is `complete: true`.
- **Limits**: at most 2 requests in flight per reader; 30 s timeout per
  request.

## Errors (mapped to `ConnectorError`)

| SAP answer | Kind | Retry |
|---|---|---|
| 401 | `denied` — "SAP did not accept the credentials (certificate expired or user locked)" | no |
| 403 | `denied` — names the service: "the technical user lacks authorization for API_…" | no |
| 404 | `invalid_input` (a `config` failure) — "service API_… is not active" (typical after an upgrade; the customer activates it) | no |
| 429, 503 | `throttled` / `unavailable` | up to 3 times, back-off 1 s, 4 s, 16 s, or `Retry-After` |
| other 5xx, timeout, network error | `unavailable` | up to 3 times |
| invalid JSON | `unavailable` | no |
| other 4xx | `invalid_input` — "run the connection check" | no |

- The SAP error body (`error.code`, `error.message.value`) is included, cut
  to 200 characters. URLs in messages carry only the path (no query).
- A failure mid-listing fails the listing; nothing is `complete`.

## Spec and check

- `spec()` returns the connection config (`baseUrl`, `client`, `salesOrg`,
  `overrides`) as JSON Schema, for the admin form.
- `check()` reads one row (`$top=1`) of every bound entity with the real
  `$select`/`$expand`, so a missing service, authorization or property is
  named per entity before a sync runs. Checking against `$metadata` (to
  promote `candidate` bindings) is SPEC-05.

## Fake for CI: `FakeSapOData`

In `@platform/sap/testing`. A local HTTP server serving the default bindings'
entity sets from synthetic data:

- `$select` enforced: a property not selected is not returned, and every
  requested `$select` is recorded so tests can assert minimization;
- `$filter` subset: `eq`, `ne`, `ge`, `and`, `or` with parentheses,
  `datetime'…'` and `datetimeoffset'…'` literals;
- `$top`, `$skip`, optional server-driven `__next`;
- `$expand` of one level, results as OData v2 (`{ d: { results } }`,
  `/Date(ms)/` values, expanded collections as `{ results: [] }`);
- basic auth check; failure injection per entity set (status queue, delay).

## Acceptance (tests)

- Full listing of each entity across several pages, `complete` on the last.
- `$select` contains only properties derived from the binding.
- Sales org scope and machine-sale filter appear in `$filter`; exploded items
  filtered by `itemWhere`.
- Delta listing sends the `ge` filter and is not complete.
- 401, 403, 404, 503-then-200 (retried), and timeout map as specified.
- Same fields from extract and OData produce the same `version`.
