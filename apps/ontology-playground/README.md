# Ontology playground

A local, interactive playground for the whole ontology module from the MVP
Technical Design (M2 core, M3 packs, M4 customer extensions, M5 actions, M6
evals, M8 mapping/identity/sync, M9 write-back, M10 permissions/audit). It covers
four packs, **field sales, products, procurement and finance**, for two
synthetic customers.

```bash
pnpm install
pnpm --filter @platform/ontology-playground start      # → http://localhost:4321
pnpm --filter @platform/ontology-playground test
```

It needs no database, Docker or network. Postgres 18 runs in-process as
[PGlite](https://pglite.dev) (WebAssembly), so partitions, row-level security,
expression indexes, extended statistics and `EXPLAIN ANALYZE` are real
Postgres. Everything is in memory, and a restart starts over. `PORT=…` changes
the port.

**All data is synthetic.** Every company, person, ЕИК, phone number and note
comes from `src/generator.ts`. Real customer schemas and data do not belong in
this repository.

## What is in it

| Layer | Files |
| --- | --- |
| Metamodel (what a schema may say) | `src/metamodel.ts` (zod) |
| Packs | `packs/core.yaml`, `field-sales.yaml`, `products.yaml`, `procurement.yaml`, `finance.yaml` |
| Customer: machinery dealer `cust_agro` | `customers/agro/{schema,customer,mappings,bindings}.yaml`: Airtable (Bulgarian field names, Excel dates, "Пловдив / Иван Петров"), SAP (YYYYMMDD, codes), registers that were Excel sheets |
| Customer: fertilizer distributor `cust_fert` | `customers/fert/…`: the same field-sales pack, English Airtable fields, ISO dates, its own `Crop` type |
| Customer: building-materials distributor `cust_build` | `customers/build/…`: the onboarding demo. A local ERP (dd.mm.yyyy dates, a duplicate customer, broken ЕИК), an Excel sheet of construction projects with hand-typed contractors. Reuses `field-sales` and `finance` and adds `Project`, `Delivery` and a confidential credit limit. `onboarding.yaml` holds the business, its pains and why each question matters |
| Onboarding (requirements from questions, coverage by layer, draft extension, source profiling, walkthrough stages) | `src/onboarding.ts` |
| Loader (layering, cross-checks, file:line errors) | `src/loader.ts` |
| Mapping expressions | `src/expr.ts` |
| Storage (partitions, RLS, generated indexes) | `src/store.ts` |
| Sync (identity, survivorship, review, quarantine, tombstones, links, extractor, derived properties, events) | `src/sync.ts` |
| Agent tools `ontology.query` / `search` / `get` (ObjectSet → SQL CTE chain, permissions) | `src/query.ts` |
| Actions and write-back (preconditions, approval by hash, idempotency, reconciliation, refresh, SAP gap check) | `src/actions.ts` |
| Competency questions, checked against generator truth | `src/competency.ts` |
| HTTP API and UI | `src/server.ts`, `public/` |

## Tabs

The header has a BG/EN switch. Server messages (validation errors, refusals) stay in Bulgarian.

- **Onboarding a business**: builds the ontology for `cust_build` as a process: business → questions → sources → model → mapping → value → reuse.
  - **Walkthrough**: starts from core and `bg` only and installs the packs. It shows a draft extension derived from the questions, adds the customer's own extension, then does a dry run, a sync, and runs the questions against the truth.
  - **Workbench**: write or copy a question as an ObjectSet query and run it as any persona, to see which model it needs. "Accept answer as expected" saves today's answer; later runs are checked against it.
- **Overview**: layers, counts, the type graph.
- **Schema**: every type, with properties, classification, visibility and the layer each came from. Edit any pack or customer YAML, validate it (zod plus layering rules, with errors at file:line:col), see the diff and the new index DDL, then activate it (re-index and re-sync).
- **Sources & sync**: browse and edit the fake Airtable, SAP and registers. Dry-run (write, then roll back) or sync. Per-mapping counts, the review queue (merge or create) and quarantine.
- **Query**: competency questions and other examples, run as any persona. Shows the compiled SQL, parameters, applied row rules, hidden properties, citations and `EXPLAIN ANALYZE`. Click a row to see the object with per-property provenance and links.
- **Actions**: gap check (the SAP binding is refused). Propose, then approve; simulate a lost response (reconciled by idempotency key); tamper with a proposal (refused on hash mismatch). Finance payment-match suggestions.
- **Evals**: 26 questions (sales, products, procurement, finance, safety) with precision and recall. S2 fails with the `fast` extractor and passes with `strong`.
- **Events & audit**: change events, notices (subscriptions) and the append-only audit log (try to delete a row).
- **Security**: a persona × type matrix, and a read-only SQL console that runs as the app role inside the tenant (try to read the other tenant).
- **Scale**: regenerates `cust_agro` at ×0.5 to ×10, re-syncs, and reports p50/p95 per question. This shows how a single tenant grows in WASM Postgres. It is not a multi-client or multi-tenant benchmark.

## Things the playground already taught us

- **Declare foreign keys per tenant partition, not on the partitioned parent.**
  With the links → objects foreign keys on the parent tables, adding a second
  tenant made link inserts about 4× slower (a ×3 sync took 24.5 s instead of
  5.7 s). Declaring them partition to partition removed the slowdown.
  `store.ts` does it this way, and the production schema should too.
- **A keyword extractor misreads "не търси X, но иска оферта за Y".** Eval S2
  catches it (recall 0.63 with `fast`, 0.94 with `strong`).
- **Organizations without an ЕИК that look like existing ones go to review,
  not to auto-merge.** They cost a few points of recall until someone resolves
  them. That is the intended trade-off.
