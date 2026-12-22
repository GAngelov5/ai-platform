# Review packet: Enterprise Ontology implementation plan

Prepared 22 December 2026 for an independent review. This file is self-contained:
part A is your brief, part B the context you would otherwise lack, part C the
inconsistencies we already know about, part D the plan itself (verbatim) and
part E the data model and layers it builds on.

---

## A. Your brief

**What to review.** The implementation plan in part D: twelve steps (O0–O10
plus O2a) that build an "Enterprise Ontology" module into an existing
TypeScript platform, each step run by a coding agent in its own git worktree.

**What we want from you**, in this order:

1. **Blocking problems.** Anything that would make a step fail, produce the
   wrong thing, or force rework in a later step: missing dependencies, wrong
   order, a step that cannot be accepted as written, a security or tenancy gap.
2. **Design risks.** Places where the design (decisions 1–9, the storage model
   in part E) will not hold at the stated scale: 100 customers, the largest
   with about 5M objects and 20M links, interactive queries under 1 s p95.
3. **Scope.** Steps that are too large for one agent run, or work that is
   missing (migrations, rollback, observability, data protection).
4. **Inconsistencies** between the plan, part E and the technical design
   facts in part B, beyond those already listed in part C.

**Format.** A numbered list of findings, most severe first. For each: the
step or decision it concerns, what is wrong, a concrete failure scenario, and
the change you propose. Mark each as *blocking*, *should fix* or *nit*. Say
so when you are unsure. Do not rewrite the plan.

**Out of scope.** Wording and style; pricing and go-to-market; the choice of
PostgreSQL itself (decided); building a graph database (a benchmark found it
unnecessary, see B.4).

---

## B. Context

### B.1 The product and the first customer

- A B2B platform of AI agents for Bulgarian mid-sized companies. Agents answer
  questions over the customer's data and propose actions that a person
  approves; nothing writes to a customer system without approval.
- **First customer ("Rapid"):** an agricultural machinery dealer. Systems:
  Airtable CRM (sales reps share accounts, so "who visited" is unreliable),
  SAP (customers, machine sales, machines, service orders), Excel for deals.
- **Pilot 1:** a rep records a voice note after a visit; it becomes a
  proposed visit record (with interests and next steps) that the rep approves
  and that is written back to Airtable. Managers ask questions such as "which
  customers with an old baler have we not visited in 90 days?"

### B.2 The platform as it exists (TypeScript, pnpm monorepo)

- `TrustedContext` carries the customer and the user on every call;
  `customer_id` is on every customer table.
- Capabilities (ADR 0007): agents call registered read and write
  capabilities, never SQL.
- Actions and approvals (ADR 0008): `ActionService` with a payload hash,
  idempotency, approval, write, reconcile and audit.
- Ingestion pipeline (ADR 0009): versioning by content hash, tombstones only
  after a complete listing, quarantine for invalid records.
- Workflows (ADR 0011), an admin console (ADR 0012), a licence that enables
  modules (ADR 0014), an Airtable source (ADR 0017).
- Database: PostgreSQL with Drizzle migrations; tests run on a real Postgres
  and on PGlite.
- ADR 0018 (the ontology) is cited by the plan but not available to you.

### B.3 The technical design (draft 0.2.2) in brief

The plan implements modules of a separate technical design. Facts from it
that matter for this review:

- **M2 Ontology core** (3.5–5 person-weeks): a zod metamodel; a loader that
  reads YAML packs and customer schemas and resolves layering
  (core → industry → customer); a store; an ObjectSet query API compiled to
  SQL; a DDL generator (indexes, extended statistics, derived properties,
  typed views); generic tools `ontology.search`, `ontology.get`,
  `ontology.traverse`.
- **Store:** `ontology_objects` (one JSONB document per object, per-property
  provenance, content hash), `ontology_links` (typed edges, foreign keys
  including the customer), `ontology_source_records` (what each source said,
  for identity and survivorship), `ontology_schema_versions`,
  `ontology_events` (change events in the same transaction). All
  list-partitioned by `customer_id`, with row-level security; the app role has
  no BYPASSRLS. PostgreSQL 17.
- **Query limits:** traversal depth 4, statement timeout 5 s, row cap per
  call. Permissions (type, property, row) are compiled into the SQL; every
  result row carries a citation.
- **M8 Mapping, identity and sync:** two-phase sync (objects, then links),
  identity by source key, then declared keys, then `onNoMatch`
  (create / review); per-property survivorship across sources (SAP wins legal
  name and address, Airtable wins phone); a review queue for unmatched
  parties; mapping rollout by validate → dry run → review → activate.
- **M15 SAP connector, read-only, is in the MVP** (added in revision 2 of
  the design).

### B.4 Evidence so far

- **Traversal benchmark** (from the technical design): 1.2M objects and 4.1M
  links in one tenant, a second tenant in the same database, RLS on, 8
  parallel clients: all eight competency questions under p95 0.5 s, with
  three measures (extended statistics on links, compiler-controlled join
  order with MATERIALIZED CTEs, derived properties for aggregates). Without
  them one question took 0.9 s. Run once, on a 4-CPU laptop, no concurrent
  writes, synthetic data.
- **A working playground** (`apps/ontology-playground`): YAML core,
  country, function and industry packs; two synthetic customers; SAP-like and
  Airtable-like sources; crosswalk identity; actions with approval; row and
  field permissions; 21 competency questions pass; 17 tests pass. It runs on
  PGlite with about 9,000 objects per customer, so it proves the design is
  expressible, not that it is fast.

---

## C. Known inconsistencies (please check, and look for more)

1. **SAP in or out of the MVP.** The plan's Phase A is "Airtable only, no
   SAP" and puts SAP in Phase B (B3). The technical design moved SAP into the
   MVP as M15. One of them must change.
2. **Table names and columns.** Plan decision 2 lists `ontology_objects`
   with `acl_groups`, `version`, `source_refs` and a table
   `ontology_identities`; the design and part E use
   `ontology_source_records` (identities plus what each source said),
   `ontology_schema_versions` and `ontology_events`, and per-object ACL groups
   are not in the design (permissions are row rules compiled into SQL).
3. **Traversal depth.** O2's `find` traverses one link; the design's query
   API traverses up to four, and O2a measures three.
4. **Pack format.** Plan decision 1 says packs are TypeScript plus Zod; the
   design and the playground use YAML validated by zod. To be settled at the
   O1 spec gate.
5. **PostgreSQL version.** The design says 17; the playground's PGlite is 18.
6. **Estimates.** The design estimates in person-weeks; the plan budgets
   agent runs in dollars. They have not been reconciled.
7. **`sapCustomerNo`.** The design's M15 mapping example (page 36) matches
   on a `sapCustomerNo` property; plan decision 8 and part E forbid system
   identifiers as properties and use the crosswalk. Part E states that it
   supersedes the example.

---

## D. The implementation plan (verbatim)

### Enterprise Ontology: implementation plan

Status: draft, 2026-12-18. Written to be run through the local agent harness
(`harness serve`, localhost:4317), one harness run per step.

### Sources this plan is built on

- **"Relentix reuse by GTM"** (artifact): the Enterprise Ontology layer and
  which parts are MVP for the first client (Rapid KB), mid-term or later.
- **Client profile, agricultural machinery dealer** (doc): Rapid's systems
  (Airtable CRM with shared accounts, SAP core, Excel "Deals"), its pain
  points, and Pilot 1 (voice report → Airtable, interest search, manuals).
- **Agent harness wireframes** (artifact): the phases
  spec → plan → build → review → security → ship, gates, one git worktree per
  run, budget caps, and "the harness never merges or pushes".
- **This repository:** capabilities and the context router (ADR 0007),
  actions and approvals (ADR 0008), the ingestion pipeline (ADR 0009),
  workflows (ADR 0011), the licence (ADR 0014), the Airtable source (ADR 0017).

**Gap:** the GTM page cites **ADR 0018** (ontology Stage 1 for Rapid: the
actions and the five control questions). It is not in the repository or on
any branch. If it is on your machine, commit it as
`docs/adr/0018-enterprise-ontology.md` before run O1. Where this plan and
ADR 0018 disagree, the ADR wins; then update this plan.

### What we are building

One model of the business that every source fills and every agent reads and
writes through. It has five layers.

| Layer | What it is | Rapid MVP |
|---|---|---|
| **Object types** | Typed objects with identity. Core types: Organization (keyed by EIK, the Bulgarian company ID), Person, Document. Field Sales pack: Visit, Interest, SalesRep, Route | Core + Visit, Interest, SalesRep. Route is mid-term |
| **Link types** | Visit → Organization, Visit → SalesRep, Interest → Visit, Interest → Organization, Person → Organization | Yes |
| **Actions** | `recordVisit`, `setNextStep`, `excludeFromRoute`: the only way anything writes. They go through approvals and are written back to the source system | `recordVisit`, `setNextStep` |
| **Functions and rules** | Parameterized business logic, for example "no interest 3 times → off the route" | Mid-term (route) |
| **Evals** | Control questions with expected answers, per pack and per customer | The five control questions |

Packaging (from GTM): **core** types + **packs** (Field Sales, Dealers) +
**customer extensions** (for example `Visit.salesRep` for Rapid's shared
Airtable accounts). Each is versioned data, never a fork. **Mappings** connect
a customer's fields to the types. **Write-back bindings** say where each
action lands (`recordVisit` → Airtable for Rapid).

#### Design decisions (proposed; confirm at the O1 spec gate)

1. **New package `@platform/ontology`.** Pack definitions are TypeScript and
   Zod, so properties are validated server-side like capability input. A pack
   is plain data plus Zod schemas: `{ id, version, types, links, actions,
   rules, evals }`.
2. **Generic storage in PostgreSQL.** Tables: `ontology_objects`
   (`customer_id, type, id, properties jsonb, acl_groups text[], version,
   source_refs`), `ontology_links`, and `ontology_identities` (the
   crosswalk of system keys: Airtable record ID, later SAP KUNNR → object
   ID; see decision 8). Properties are validated against the pack schema on
   write. Hot keys get expression indexes. A table per type would make every
   new pack a migration, which breaks "packs are data".
   jsonb is the default, not a promise: queries compile from the ontology
   query layer to SQL, so a type can move to typed storage without changing
   any caller. The escape hatches are hot columns (a property promoted to a
   generated column), typed projections for reporting (materialized views or
   tables fed from events, exported to a columnar store if needed) and
   `CREATE STATISTICS` on expressions that are filtered together. The query
   layer refuses a filter on a non-indexed property of a large type. O2a
   measures whether the default holds before anything builds on it.
3. **Permissions are enforced in the service, as in the knowledge service.**
   Object-level ACL groups come from the source (Airtable base groups, as in
   ADR 0017). Field-level policy is declared on the property, for example
   `Machine.deliveryPrice` hidden from `sales-reps`. Every read goes through
   `TrustedContext`. Nothing is unfiltered.
4. **Agents read through capabilities, not SQL.** The new capabilities
   `ontology.find` and `ontology.get` are read capabilities. Results become
   live evidence (`lv_…`) with `connectorId: "ontology"` and
   `resourceId: <type>/<id>`, so citations work without a contract change.
5. **Agents write only through actions.** Each ontology action compiles to a
   `kind: "write"` capability with a `WriteBinding`. Approval, the payload
   hash, idempotency, reconcile and audit all come from the existing
   `ActionService`. The agent never writes directly (GTM: "Yours to own").
6. **Ingestion is mapping, not text.** The Airtable listing code is shared.
   The text source (knowledge search) keeps running beside it, so free-text
   notes are still searchable with citations. The structured objects answer
   "who, when, how many".
7. **Customer config is versioned files.** For example
   `customers/<id>/ontology.ts`: installed packs, extensions, mappings,
   write-back bindings and rule parameters. Checked at startup like the
   licence. The admin console shows them but doesn't edit them yet (the agent
   builder is mid-term).
8. **System identifiers are never properties.** A key that exists only
   because some system assigned it (Airtable record ID, SAP KUNNR, a
   Salesforce Account ID, a second SAP company code's customer number) lives
   only in `ontology_identities`, keyed by `(customer_id, source, entity,
   key)`. One object can hold any number of them. Properties are reserved for
   facts about the thing itself: EIK, VAT number, IBAN, a machine's serial
   number. The test: would the value exist if we did not run that system?
   - **Why:** a property per integration means every new connector changes
     core or a pack, adds an index per type, and cannot hold two keys from
     the same kind of system. That does not scale past a few integrations.
   - **Matching:** a mapping matches its own key, then business identifiers,
     then other systems' keys through the crosswalk:
     `matchOn: [{ sourceKey: true }, { key: eik }, { source: sap, entity: customer, sourceKey: 'fields["Клиентски номер"]' }]`.
   - **Links:** a record that names another system's key resolves through
     the crosswalk: `via: { source: sap, entity: customer, sourceKey: fields.customerNo }`.
   - **Write-back:** bindings ask the crosswalk for the target system's key
     (`sourceKeyOf(params.organization, "airtable", "Клиенти")`).
   - **People and agents:** `ontology.get` lists an object's sources and
     keys; `ontology.search` finds an object by an exact system key
     ("client 100154"). If a customer really wants a number shown as a
     field, their layer may add a derived property read from the crosswalk.
     Core and packs never do.
   - **Cost:** one indexed lookup per reference, in the link phase of a
     sync that already runs after all objects exist.
   - **Proven in the playground:** `sapCustomerNo` was first modelled as a
     core property and has been moved to the crosswalk. Objects, links,
     review and quarantine counts stayed identical, and all 21 competency
     questions still pass.
9. **Core holds concepts, not national or industry values.** A type, a
   property or a code list enters core only when (a) at least two
   independent packs need it, (b) it means the same in every industry, and
   (c) it is identified by a business key, not a system key. Core changes
   only by adding (a minor version); anything that breaks is a major version
   that customers move to on purpose (`extends: [core@1, …]`).
   - **Open code lists.** Core may name a list without values
     (`Region: { values: [] }`, `ProductCategory: { values: [] }`). A later
     layer adds them with `{ add: [...] }`: a country pack, an industry pack
     or the customer.
   - **Country packs.** National facts live in a pack per country, starting
     with `bg`: the 28 regions now, the ЕИК when the first customer outside
     Bulgaria comes (core then gets a neutral `registrationId` + `country`).
   - **Industry values stay out of core.** Machinery categories (tractor,
     combine, baler…) belong to the dealer or a machinery pack; a fertilizer
     distributor adds fertilizer, seed and crop protection. A new industry,
     such as defense manufacturing, is a new pack; where it needs a new kind
     of rule (a "controlled" classification, row rules by clearance), that is
     a metamodel version, not a core change.
   - **Promotion path.** Customer extension → pack once 2–3 customers need
     it (B4) → core once two independent packs need it. Likely next core
     candidates: `Document` and `Contract`.
   - **Proven in the playground:** core no longer carries the Bulgarian
     regions or the machinery categories. Objects, links and review counts
     stayed identical and all 21 competency questions still pass; before
     the change the fertilizer customer inherited "tractor" and "combine".

### How each step runs in the harness

- **The harness is `agent-harness` driving the agent-skills plugin**
  (`/agent-skills:spec`, `:plan`, `:build`, `:review`, `:ship`), with
  claude-security in the security phase. It is not Titan: the Titan section
  of `.claude/skills/ts-lint-rules/SKILL.md` is a generic example, and the
  same checks run here in each step's verification.
- **One step = one run** in its own worktree. The task text is the
  **Harness task** block of the step.
- **Gates:** spec ⏸, plan ⏸, ship ⏸ (the defaults). Steps marked
  *security-heavy* also need you to read the security phase report before
  ship.
- **Merging:** the harness never merges. Merge each GO branch into `main`
  yourself before starting a step that depends on it. Dependent steps must
  start from a `main` that already contains their dependencies.
- **Parallel slots (3):** the dependency graph below shows what can run at
  the same time.
- **Verify in every step:** `pnpm typecheck && pnpm test && pnpm lint:changed`
  (the ts-lint-rules skill), plus the step's own checks. Steps that touch the
  database: `pnpm db:migrate` on a fresh database.
- **Model and budget:** Sonnet for most steps. Steps with real design
  weight are marked **Opus**. Budgets are a first guess; adjust after O1
  shows the real cost.
- **Every step leaves:** tests, an updated ADR 0018 section where design
  changed, and a `docs/MANUAL-TESTING.md` section where there is something a
  person can try.

```
O0 ─► O1 ─► O2 ─► O2a ─┬─► O3 ─┬─► O5 ─► O6 ─► O8 ─► O10
                       │       │            └─► O9
                       └─► O4 ─┘        O7 (after O3, O6)
```

---

### Phase A: MVP for Rapid (Pilot 1, Airtable only, no SAP)

#### O0 · Ground rules for agents in this repo
- **Why:** every later run starts cold. A short guide saves re-discovering
  conventions in each spec phase.
- **Harness task:** "Add `CLAUDE.md` at the repo root: workspace layout,
  how to run typecheck, tests, lint:changed and migrations; that capabilities,
  ActionService and TrustedContext are the only ways to read and write; that
  fixtures are synthetic only; ADR style. Keep the turbo-managed AGENTS.md
  block. Commit ADR 0018 if provided."
- **Accept:** a fresh run can find the test commands and the rules without
  searching.
- **Size:** small · Sonnet · $1 · gates: ship only.

#### O1 · Ontology metamodel and the core pack · **Opus**
- **Scope:** `packages/ontology` (scaffold with `scripts/scaffold-pkg.mjs`).
  - Types: `ObjectTypeDef`, `PropertyDef` (Zod schema, `sensitive`,
    `visibleTo` groups), `LinkTypeDef` (cardinality), `ActionTypeDef`
    (input schema, preconditions, effects), `RuleDef` (parameters, evaluate),
    `PackDef`, `CustomerOntologyConfig`.
  - A loader that composes core + packs + extensions and rejects conflicts:
    duplicate property, extension changing a core property's type, a link to
    an unknown type, and a crosswalk match or link naming a source and entity
    that no mapping provides for that type.
  - Review rule for packs (decision 8): no property holds a system
    identifier. Pack review checks every new `…Id`/`…No` property against
    the "would it exist without that system?" test.
  - The core pack: Organization (`eik` validated with the EIK checksum, 9 or
    13 digits; name; normalized name), Person, Document, and open code lists
    without values (decision 9).
  - The `bg` country pack: the regions now, the ЕИК later. Pack files may
    define a list (`values`, empty means open) or add to an earlier layer's
    list (`add`).
  - `normalizeOrgName` for Bulgarian company names (ООД/ЕООД/АД suffixes,
    quotes, case, Latin and Cyrillic look-alikes). Needed by O4's duplicate
    check (the five "Златно зърно" companies).
- **Accept:** unit tests for composition, conflicts, EIK checksum and name
  normalization. No database, no runtime wiring.
- **Spec gate questions to settle:** jsonb storage (decision 2; O2a checks
  it with numbers); whether
  packs live in this package or in `packs/*` workspaces.
- **Size:** medium · $4.

#### O2 · Object store, identity and policy · **Opus · security-heavy**
- **Scope:**
  - Migration `0012_ontology.sql`: `ontology_objects`, `ontology_links`,
    `ontology_identities`, `ontology_sync_state`. Every row has
    `customer_id`. The unique key is `(customer_id, type, id)`. Identities
    are unique per `(customer_id, source, entity, key)` and indexed by
    `(customer_id, key)` for search. A merge moves the losing object's
    identities to the survivor; nothing is copied into properties.
  - `OntologyRepository` (Drizzle) and `PolicyEnforcingOntologyService`:
    `get`, `find` (type, property filters, link traversal of depth 1,
    limit), and `upsertFromSource` (worker only). Field-level redaction by
    `visibleTo`. A row the caller may not read is `NotFoundOrForbidden`, never
    "exists but hidden".
  - Audit events for reads by agents, and every write.
- **Accept:** tests on a real Postgres (`packages/database/src/testing.ts`
  pattern): cross-customer isolation, object ACL, field redaction, identity
  merge by EIK, merge through another system's key in the crosswalk, an
  object holding two keys from the same kind of system, and an idempotent
  re-upsert that doesn't bump the version.
- **Size:** medium · $5.

#### O2a · Storage performance gate · **Opus**
- **Depends on:** O2. O4 and everything that writes real data waits for a
  GO here; O3 does not (it needs O1 only).
- **Why:** jsonb is fast where an expression index exists and slow where it
  doesn't: unindexed filters scan and detoast every document, the planner
  has no statistics for unindexed expressions and misjudges joins, sums cast
  `doc->>'amount'` on every row, and an update rewrites the whole document.
  The playground has about 9,000 objects per customer, which proves nothing.
- **Scope:**
  - `scripts/ontology-bench/`: a synthetic data generator on the core and
    field-sales packs (types, link fan-out and document sizes like the
    Rapid look-alike), deterministic by seed.
  - Scale: 100 customers, sizes skewed (one with 5M objects and 20M links,
    ten with 500k, the rest 10k–50k), all in one database with the O2
    partitioning, RLS and the non-superuser app role.
  - A fixed query set run through `PolicyEnforcingOntologyService`, not raw
    SQL: lookup by business key and by crosswalk key; filter on 1–3 indexed
    properties with sort and limit; link traversal of depth 1–3; an
    aggregation over a year of a large type; a search by name; and the
    sync's bulk upsert (100k changed objects).
  - Concurrency: 50 parallel readers across customers while one large
    customer syncs.
  - For each query: p50/p95/p99, rows read, and `EXPLAIN (ANALYZE,
    BUFFERS)` saved, with estimated against actual rows.
- **Targets (proposed; confirm at the spec gate):** p95 under 50 ms for
  lookups and indexed filters, under 300 ms for depth-3 traversal and under
  2 s for the aggregation on the largest customer; no plan with an estimate
  off by more than 100×; bulk upsert of 100k objects under 5 min; the large
  customer's sync moves the other customers' p95 by less than 20%.
- **If a target fails:** fix it in this step with the decision 2 escape
  hatches (hot columns, statistics, a typed projection for the aggregation)
  and run again. If those are not enough, stop and bring the numbers to the
  O1 owner: a table per type for the failing types is the fallback.
- **Accept:** `docs/eval/<date>-ontology-storage-bench.{md,json}` with the
  numbers, the plans of the slowest queries and a GO/NO-GO against the
  targets. The bench can be re-run (`pnpm bench:ontology`) and is re-run
  before B3 (SAP adds the largest tables).
- **Not in `pnpm test`:** the full scale takes too long; a 1% scale smoke
  test is.
- **Size:** medium · $4.

#### O3 · Field Sales pack and the Rapid extension
- **Depends on:** O1 (O2 only for the tests that persist objects).
- **Scope:** the `field-sales` pack v1:
  - `SalesRep`: links to a platform principal, which fixes the shared-account
    problem
  - `Visit`: date, organization, salesRep, channel, notes, outcome, nextStep,
    nextStepDue
  - `Interest`: organization, product/category text, strength, sourceVisit,
    quote
  - `Route`: defined now, unused until O7
  - links between them
  - action definitions only (no bindings): `recordVisit`, `setNextStep`,
    `excludeFromRoute`

  Plus the `rapid` customer extension `Visit.salesRep` (required). Rapid's
  config file installs core + field-sales + the extension.
- **Accept:** composition tests. A fixture config loads. Action input
  schemas reject bad input (future dates on `recordVisit`, missing
  organization).
- **Size:** small · $2.

#### O4 · Airtable → ontology mapping
- **Depends on:** O2 and a GO from O2a. The O3 types are needed for the Rapid mapping test, so
  start it after O3 or in parallel and merge O3 first.
- **Scope:**
  - Extract the listing, rate limiting (5/s per base), 429/422 handling and
    token use from `AirtableSourceAdapter` into a shared `AirtableClient`. The
    text source keeps working, and its tests stay green unchanged.
  - Declarative mapping: Airtable table → type; field → property with
    converters (date, number, single select → enum, linked record → link,
    "EIK as text" → the `eik` property, used as a match key). The record ID
    goes to the crosswalk, never to a property. Unknown or unmapped fields
    are reported, not dropped silently.
  - The `ontology-sync` worker job runs after the scheduled ingest, under the
    same per-customer advisory lock. A full listing deletes objects whose
    source record is gone.
  - Duplicate candidates (same EIK, or a normalized-name match without an
    EIK) go into a review list. They are never auto-merged.
  - A new synthetic fixture base `fixtures/airtable/field-sales/`
    (Organizations, Visits, Interests, SalesReps), shaped like what we know of
    Rapid's base: a shared account, a free-text notes field, Cyrillic, and
    near-duplicate company names. Every value is made up.
- **Accept:** tests against the fake Airtable in `connectors/src/testing.ts`.
  A second run with no changes writes nothing. A deleted record disappears.
  The unmapped-field report is correct.
- **Size:** large · $6.

#### O5 · Agents read the ontology
- **Depends on:** O2, O3, O4.
- **Scope:**
  - The read capabilities `ontology.find` and `ontology.get` (bounded
    results, an excerpt per object), registered with `requiredGroups` from
    the customer config.
  - The context router: route questions about counts, people, dates and
    accounts ("which customers did Ivan visit last week", "who showed
    interest in a Xerion") to the ontology. Route "what did they say" to
    knowledge search over the notes, and cite both.
  - The **interest search for campaigns** (Pilot 1): find Interest objects by
    product or category, with the quote from the visit note as a cited
    excerpt.
  - A `field-sales-assistant` agent definition, as a licence add-on (ADR 0014),
    with Bulgarian example questions.
- **Accept:** runtime tests with the fake model: the right capability is
  picked, citations resolve, a user without the group gets nothing, and
  redacted fields never reach the prompt.
- **Size:** medium · $4.

#### O6 · Actions and Airtable write-back · **Opus · security-heavy**
- **Depends on:** O5 (capability registration), O3.
- **Scope:**
  - Add the `data.records:write` scope to the Airtable provider, behind a
    config flag. Existing read-only connections keep working and show
    "reconnect to allow writes".
  - An Airtable write connector with `createRecord` and `updateRecord`,
    through the egress proxy. Idempotency: the platform's key goes into a
    hidden text field, which `reconcile` reads back.
  - Bindings that compile ontology actions into capabilities:
    `recordVisit` → create a Visit record with `salesRep` from the
    **trusted principal**, never from model input; `setNextStep` → update.
    The approval card speaks the business language ("Record a visit to
    Агро Север ООД on 17.12, next step: offer by 20.12").
  - After a confirmed write, upsert the object locally so it is readable
    before the next sync.
- **Accept:** ActionService tests: hash mismatch, expiry, an unknown outcome
  reconciled through the idempotency field, and a write refused when the
  scope is missing. The security phase checks that the model cannot choose
  `salesRep`, the table or the base.
- **Size:** large · $6.

#### O7 · Voice visit report → `recordVisit` proposal
- **Depends on:** O6. Uses the existing transcriber (`connectors/src/transcriber.ts`).
- **Scope:** a short voice note (upload, later phone) is transcribed in
  Bulgarian. The model extracts organization, outcome, interests and next
  step. The result is a **`recordVisit` proposal** plus `Interest` drafts,
  with the transcript as evidence. The organization is matched by EIK or
  normalized name. If it is ambiguous, the rep is asked; the model never
  guesses. Audio stays in the platform, and only text goes to Airtable (the
  record limits).
- **Accept:** fixture transcripts covering a clean case, two candidate
  organizations, a missing next step and an unknown company. Nothing is
  written without approval.
- **Size:** medium · $4. (In the GTM page this is "the heart of the pilot".
  If it should come before O5, swap them: it only needs O6.)

#### O8 · Evals: the five control questions
- **Depends on:** O5, O6.
- **Scope:** `packs/field-sales/evals/questions.json` holds the five control
  questions from ADR 0018 (or a draft if the ADR is missing: visits per rep
  in a period, interest in a product line, next steps overdue, the last
  contact with a company, a permission probe). Expected answers are computed
  from the fixture base. `scripts/eval-answers.mjs` gets
  `--pack field-sales`. Each customer can add its own questions, and they
  are reported per customer, so "accuracy improves with every deployment" is
  measured (GTM metric).
- **Accept:** deterministic-model eval in `pnpm test`. A real-model run is
  written to `docs/eval/<date>-ontology-field-sales.{md,json}`.
- **Size:** medium · $3.

#### O9 · Admin console: Ontology
- **Depends on:** O4. Can run in parallel with O6–O8.
- **Scope:** an admin page, metadata only (ADR 0012: no content):
  - installed packs and versions
  - object counts per type
  - last sync and errors
  - the unmapped-field report and the duplicate review list (approve a merge,
    which becomes an action)
- **Accept:** API tests for the role checks. Check it in the browser.
- **Size:** medium · $3.

#### O10 · Pilot readiness
- **Depends on:** everything above.
- **Scope:**
  - a `MANUAL-TESTING.md` section and a live-check script
    (`scripts/ontology-live-check.mjs`)
  - a ROADMAP entry
  - a runbook for connecting Rapid's base: mapping review with Rapid,
    reconnecting with write scope, the first sync, and the eval with their
    own questions
- **Size:** small · $2.

**Phase A total:** 12 runs, about $44 at the guesses above (the toy run cost
$1.54). Critical path: O0 → O1 → O2 → O2a → O3 → O4 → O5 → O6 → O7/O8 → O10.

---

### Phase B: mid-term (after the pilot, or when the second customer comes)

| Step | What | Trigger |
|---|---|---|
| B1 · Rules engine + Route | `RuleDef` evaluation, a `route-hygiene` workflow kind that proposes `excludeFromRoute` (no interest 3 times; the threshold is a customer parameter, 2 for the "second dealer"), and Route objects | Rapid asks for routes |
| B2 · Dealers pack | Machine (serial number, delivery price visible only to back office), ServiceJob, manufacturer tasks (CLAAS) | Quote and service modules |
| B3 · SAP connector, read-only | KNA1 (customers) → Organization as a second source, matched by EIK. KUNNR goes to the crosswalk (decision 8), not to a property, and VBAK/VBAP (orders) and machine stock find their customer through it. An Airtable field that copies the SAP number is a crosswalk match, not a property. Mapping templates | Rapid's SAP read user and interface are known (Stage 3) |
| B4 · Mapping templates | Salesforce (Account → Organization, Event → Visit) and Dynamics templates. An extension used by 2–3 customers is promoted into a pack | Second customer |
| B5 · Ontology-backed workflows | Pack-defined workflow kinds instead of hand-written `WorkflowKind`s. This is the step toward the agent builder | Phase 2 gate |
| B6 · Object permissions from the source | Per-record ACL where the source exposes it (SAP sales org, Salesforce sharing) instead of per-base groups | Regulated customers |

### Phase C: later (GTM "future")

An AI FDE agent that proposes types and mappings from master data, a
fine-tuned open-weight model on the ontology, and Relentix-hosted DC
packaging. These are out of scope here; they are listed so that O1's
metamodel doesn't block them. Packs and mappings must stay plain data that a
model can propose.

### Risks and how the plan handles them

- **Rapid's real Airtable schema is unknown.** O4 is built on a synthetic
  look-alike and reports unmapped fields. The real mapping is a config file
  reviewed with Rapid (O10), not code.
- **The shared Airtable accounts** make "who visited" unreliable in the
  source. `salesRep` comes from the platform sign-in (O6), and historic
  records without it stay "unknown" rather than guessed.
- **Domain values leaking into core.** A list of regions or product
  categories put in core "for now" is inherited by every customer in every
  industry. Decision 9 keeps core to concepts; pack review rejects values
  that are true only for one country or industry.
- **Integration keys leaking into the model.** Adding `sapCustomerNo`,
  `salesforceId`, … to core types feels quick and stops scaling at the
  second or third connector. Decision 8 keeps them in the crosswalk; the
  loader and pack review enforce it.
- **jsonb storage slows down at scale.** Unindexed filters, planner
  estimates and aggregations over documents get slow long before 100
  customers. O2a measures it at that scale before data is built on it, the
  query layer refuses unindexed filters on large types, and decision 2's
  escape hatches let one type move to typed storage without touching
  callers. The bench is re-run before SAP (B3).
- **Airtable limits** (100k API calls per month, 50k records): the ontology
  sync shares the text source's listing and runs after it, not twice. Check
  the call budget in O4 tests (calls per full run ≤ tables × pages).
- **Writing to a customer system** is the highest-risk change. O6 is
  security-heavy, keeps scopes off by default, and writes only after
  approval.
- **The harness can't see merged work** until you merge it. Merge in order,
  and start each run from current `main`.

### Decisions for you before O1

1. Where is ADR 0018? Commit it, or confirm this plan replaces it.
2. Is voice (O7) before or after agent reads (O5)?
3. Is the field-sales assistant a licence add-on, or part of the core
   assistant for Rapid?
4. Is the Airtable write scope acceptable for Rapid's pilot, or should Pilot 1
   stay read-only and propose only? In that case O6 drops to "proposal + copy
   to clipboard".

---

## E. Appendix: data model and layers

(Pages 22a–22d of the technical design, draft 0.2.2.)

### E.1 The database

The store is the same for every industry. A new industry comes as a pack
(data), not as tables.

| Table | Columns (besides `customer_id`) | Role |
|---|---|---|
| `ontology_objects` | `type_id`, `pk`, `doc jsonb` (flat properties), `provenance jsonb` (per property), `hash`, `schema_version`, `synced_at`, `tombstoned_at`. PK `(customer_id, pk)` | Every object of every type |
| `ontology_links` | `link_type_id`, `from_type`, `from_pk`, `to_type`, `to_pk`, `source_record`. PK `(customer_id, from_pk, link, to_pk)`; FKs from/to → objects, declared per partition | Every link |
| `ontology_source_records` | `source`, `entity`, `source_key`, `pk`, `state` (active, review, quarantined…), `values jsonb` (mapped values from this source, for survivorship), `hash`, `seen_at`. UNIQUE `(customer_id, source, entity, source_key)` | The crosswalk: any system's key → one object |
| `ontology_events` | `id` (dedup key), `type_id`, `pk`, `kind`, `changed` (property names, not values), `schema_version`, `at` | Change events for workflows |
| `ontology_schema_versions` | `version` (core@1, bg@1, …), `resolved jsonb`, `activated_at`, `activated_by`, `ddl` | Which schema is active, and what activation ran |

Every table is `PARTITION BY LIST (customer_id)` with row-level security on
`app.customer_id`. Actions and approvals stay in the platform's
`ActionService` tables.

**One SAP invoice in these tables (synthetic):**

| Table | Row |
|---|---|
| `ontology_objects` | `Invoice · inv_8f2c · {"invoiceNo":"2400001234","issuedOn":"2026-11-03","status":"open","amountEur":18400}` |
| `ontology_links` | `billTo · Invoice inv_8f2c → Organization org_51a0` |
| `ontology_source_records` | `sap/invoice/2400001234 → inv_8f2c` · `sap/customer/100154 → org_51a0` · `airtable/client/recA1b2 → org_51a0` |

The organization holds no SAP number. The invoice finds its customer through
the crosswalk row `sap/customer/100154`, and so does every later SAP table.

**What each kind of change produces:**

| Change | In the database |
|---|---|
| New customer | One partition per table, the link → object foreign keys inside it, link statistics |
| New type, property or link in a schema file | Nothing. Validated on write; old objects simply lack the new property |
| Property marked `indexed: true` | A partial expression index: `((doc->>'eik')) WHERE type_id = 'Organization'` |
| Derived property, typed view | Generated at activation |
| Rename, or a type change of a property | A major version and a data migration job, run at activation with a dry-run report |

### E.2 Five levels, and how often each changes

| Level | Where | What it holds | Changes |
|---|---|---|---|
| Customer | `customers/<id>/*.yaml` | Extensions for one customer, mappings to its systems, write-back bindings, groups | Every deployment |
| Packs | `packs/field-sales.yaml`, `finance.yaml`, `bg.yaml` | One industry, function or country: types, links, actions, competency questions | Per industry |
| Core pack | `packs/core.yaml` | The shared vocabulary: Organization, Person, Product, Location, Employee, Document; open code lists | Rarely, additive only |
| Metamodel | `metamodel` (zod) | What a schema file can say: property types, classifications, row rules, derived properties | New kind of rule |
| Store | migrations | The tables above, partitions, RLS | Almost never |

### E.3 How the schema files connect

Each file names what it builds on, with a major version. A later layer adds;
it never edits or removes. The loader refuses an edit, a clash, or a link to
a type no layer defines.

```yaml
# packs/core.yaml — concepts only
pack: core
version: 1.0.0
codeLists:
  Region: { values: [] }        # open: values come from country packs
types:
  Organization:
    key: [eik]
    properties:
      legalName: { type: string, indexed: true }
      eik:       { type: string, indexed: true }
```

```yaml
# packs/bg.yaml — country pack
pack: bg
version: 1.0.0
codeLists:
  Region:
    add: [Благоевград, Бургас, Варна, …]   # 28 regions; adds to core's open list
# the ЕИК moves here with the first customer outside Bulgaria
```

```yaml
# packs/finance.yaml — function pack
pack: finance
types:
  Invoice:
    key: [invoiceNo]
    properties:
      invoiceNo: { type: string, indexed: true }
      amountEur: { type: number, classification: confidential }
    links:
      billTo: { to: Organization }   # core type
```

```yaml
# customers/rapid/schema.yaml — customer extension
extends: [core@1, bg@1, field-sales@1, finance@1]
codeLists:
  MachineType: { values: [tractor, baler, …] }
extend:                          # adds, never edits
  Organization:
    properties:
      farmedAreaHa: { type: number }
narrow:
  Visit.in: { required: true }
```

```yaml
# customers/rapid/mappings.yaml — source → types; system keys go to the crosswalk
- source: sap
  from: { entity: customer }
  sourceKey: fields.customerNo
  type: Organization
  identity:
    matchOn: [ { sourceKey: true }, { key: eik } ]
    onNoMatch: review
- source: sap
  from: { entity: invoice }
  sourceKey: fields.invoiceNo
  type: Invoice
  links:
    billTo: { type: Organization,
              via: { source: sap, entity: customer, sourceKey: fields.customerNo } }
```

### E.4 Rules every schema file follows

- **Extends, never edits.** Packs and customers add types, properties, links
  and code-list values. Narrowing (making a property required) is allowed;
  removing or changing is not.
- **Flat properties only.** A property is a string, number, date, boolean or
  code. Anything nested (invoice lines, parts, shared addresses) is its own
  type with links. Long text and files go to the knowledge service; the
  object keeps a reference. This keeps `doc` small (typically under 2 kB,
  below TOAST) and gives each line its own key, permissions and history.
- **System identifiers are never properties.** SAP, Airtable or Salesforce
  keys live in `ontology_source_records`. Matching (`matchOn`) and links
  (`via`) look keys up there, and search finds an object by an exact system
  key.
- **Versions.** Additive changes are a minor version. Anything that breaks is
  a major version; customers stay pinned (`core@1`) and move with a dry run
  at activation.

### E.5 When the core pack changes

Rarely, and only by adding. A type or property enters core when all three
hold: two independent packs need it; it means the same in every industry; it
has a business key (ЕИК, serial number), not a system key.

Never in core: system identifiers, values true for one country or industry
(regions, product categories), concepts of one workflow. Likely next:
Contract.

Moving a type between layers moves no data: objects are stored by type
name, not by pack.

Path up: customer extension (one customer) → pack (2–3 customers of an
industry) → core (two independent packs, same meaning; a minor core version)
→ metamodel (a new kind of rule many packs need; a metamodel version and a
loader change).

### E.6 Example: a new industry (defense manufacturing)

Nothing in the database changes. A new pack `defense-manufacturing` adds
ExportLicence, EndUserCertificate, Contract, SerialisedItem, Shipment,
ProductionOrder, Lot and Inspection. It links them to core (Organization,
Person, Product, Location) and to the existing `procurement` and `finance`
packs (Invoice, GoodsReceipt, Supplier), which are reused unchanged.

| Level | What defense adds | Why there |
|---|---|---|
| Store | Nothing | Types are data in `doc`; indexes come from the files |
| Metamodel | Classification `controlled`; row rules by clearance (project, level); audit of reads | A new kind of rule, not a type; pharma and energy will need it too |
| Core | Probably nothing; Contract if not already there | Shared by many packs, minor version |
| Pack | The eight types; `Organization.country`, `Product.controlCategory`; actions (request a licence, record an inspection); competency questions | Concepts of the industry; extensions of core are additive |
| Customer | Mappings to its ERP, MES and licence register; groups; who sees which project | Different in every plant |

Access by project fits today's row rules. Access by level (item level ≤ the
user's clearance) needs a comparison operator in row rules: a metamodel
version, done once for every regulated industry.
