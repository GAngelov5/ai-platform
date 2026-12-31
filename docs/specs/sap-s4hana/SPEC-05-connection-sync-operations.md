# SPEC-05 — Connection setup, connection check, sync and monitoring

Phase 4 · `apps/api`, `apps/web` (admin), `apps/worker` · Status: specified

## Connection

An **organization connection** (ADR 0015), kind `sap`, owned by the
customer, created by an admin. The adapter's part of the config is its
`spec()` schema (`SapODataConfigSchema`, `CsvExtractConfigSchema`); the
connection adds the pack it uses, the schedule and the secrets' references:

```ts
const SapConnectionSchema = z.strictObject({
  adapter: z.enum(["sap-odata", "csv-extract"]),
  profile: z.enum(["public-cloud", "private-cloud", "on-premise"]).optional(), // probed if absent
  baseUrl: z.url().optional(),                 // odata
  client: z.string().regex(/^\d{3}$/).optional(),
  btp: z.object({ mode: z.enum(["none", "personal"]), certUrl: z.url(), clientId: z.string() }).optional(),
  salesOrg: z.string().max(4).optional(),
  confirmedCertVersion: z.number().int().optional(),
  extract: z.object({ path: z.string(), delimiter: z.enum([",", ";"]), columns: z.record(z.string(), z.string()) }).optional(),
  overrides: z.record(z.string(), z.unknown()).optional(),  // SPEC-03 binding overrides, validated per entity
  schedule: z.object({ deltaMinutes: z.number().int().min(15), fullAt: z.string() }),
});
```

Secrets (password, BTP token) are sealed with `SecretSealer`; the record
above holds no secret.

Admin console wizard (mirrors the reference's five steps):

1. Adapter and URL (or extract path).
2. Register the certificate (shown) or enter the technical user.
3. Probe the profile (SPEC-04).
4. Pick the sales organization; set the machine-sale filter.
5. Run the connection check; save.

## Connection check

Run on save and nightly. The reader's `check()` (SPEC-01) already reads one
row of every entity and classifies failures as `config` or `system`. This
phase adds, for OData:

- fetch `$metadata` of every bound service; for each binding report missing
  services, entity sets and properties by name;
- flag `candidate` bindings that passed, so they can be promoted.

Output is a short report in the admin console (counts and names only, never
record content, ADR 0012).

## Sync (worker, BullMQ)

- OData: delta every 60 minutes in business hours, full listing at night
  (detects deletions). Extract: once a day after the drop is ready.
- At most 2 parallel requests per connection; pages of 500; back-off as in
  SPEC-03.
- A failed or partial full listing **never** tombstones.
- Records go to M8 (`ontology_source_records`) once `packages/ontology`
  exists; until then the job can write a dry-run report only.

## Metrics and alerts (from M15)

| Metric | Alert |
|---|---|
| `sap_requests_total{entity,status}` | 5xx/timeouts > 5% for 15 min |
| `sap_auth_failures_total` | any |
| `sync_freshness_seconds{source="sap"}` | > 2 h (OData), > 26 h (extract) |
| `sap_rows_total{entity}` per full listing | change > 20% vs previous |
| `sap_extract_manifest_mismatch_total` | any |
| `sap_rejected_total{entity}` | reported |
| `sap_sales_without_serial` | weekly to the data steward |

## Acceptance

- An admin connects the fake SAP end to end in the console; the contract
  test lists a deliberately missing property by name.
- A worker run against the fake produces a dry-run report with counts per
  entity.
