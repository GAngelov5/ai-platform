# SAP S/4HANA connector — specifications and development plan

Status: draft · Date: 2026-12-16 · Implements ADR 0018 Decision 17a and the
MVP technical design, module M15 (`docs/design/mvp-technical-design/`).

"ADR 0018" in these specs and in the connector's code is the draft
"Enterprise ontology" ADR. It and the MVP technical design are not in this
repository yet; `docs/adr/0018-bootcamp.md` is a different decision.

## Where this comes from

Two inputs:

1. **The platform's own decisions.** ADR 0018 (17a) and M15 fix the scope:
   SAP is a **read-only** second source for `Organization`, plus `Sale`,
   `Machine` and `ServiceOrder`. One entity contract, interchangeable
   adapters (`sap-extract`, `sap-odata`, `sap-rfc` only if needed). No
   prices, costs, finance or technicians' data. No write path.
2. **A reference integration** with S/4HANA. It is a write-heavy
   finance integration (journal entries, supplier invoices, payments), so
   most of its use cases are out of our scope. What it does teach, and what
   these specs reuse, is **how to reach a customer's S/4HANA reliably**:

   | Lesson from the reference | Where it lands |
   |---|---|
   | Three ways in: public cloud direct, private cloud / on-prem through a BTP app, with different SOAP paths (`scs_ext` vs `scs`) and different available APIs | SPEC-04 deployment profiles |
   | No SAP password: mTLS with the platform's client certificate; customer registers the public certificate in SAP | SPEC-04 auth |
   | Certificate rotation without downtime: keep two key versions, use the older of "newest" and "the version this customer confirmed" | SPEC-04 rotation |
   | BTP token: `client_credentials` to `certUrl` over mTLS, refreshed 5 min before expiry, sent as `x-approuter-authorization` | SPEC-04 BTP |
   | Probe the deployment type when unknown: call one service the possible ways at once, first answer wins, save it | SPEC-04 probe |
   | Scope every read to one organizational unit (company code there; sales organization for us) | SPEC-01, SPEC-03 |
   | Released APIs (`API_BUSINESS_PARTNER`, `API_COMPANYCODE_SRV`, `API_PRODUCT_SRV`…) read through OData with `$select` | SPEC-03 |
   | What has no released API needs an add-on in the customer's SAP (a registered namespace on public cloud, `Z_` on private) | Not needed for our four entities; noted as a risk |
   | Customer-specific fields (`YY` extension fields) only when enabled | SPEC-03 overrides |

## Is S/4HANA "the same everywhere"?

Partly. What **is** standard: the released OData APIs, their entity sets and
field names (`A_BusinessPartner.BusinessPartnerFullName` means the same in
every tenant), versioned and kept compatible by SAP. What is **not**:

- **Edition.** Public cloud, private cloud and on-premise expose different
  API sets and paths (the reference: internal orders do not exist on public
  cloud; SOAP lives under different paths).
- **Release.** Older releases lack some APIs or fields (`$metadata` decides).
- **Customizing.** Which sales order types are "machine sales", which material
  groups are machines, whether service runs as PM maintenance orders or as
  S/4HANA Service orders, which partner function is the "owner": every
  customer decides this differently.
- **Extensions.** Custom fields (`YY1_*`, `ZZ*`) and Z-services.

So the connector ships **standard default bindings** (data, not code) and a
**per-connection override** for customizing, checked by the connection check
against the tenant's `$metadata`. That keeps "one connector for every SAP
customer" true without pretending every SAP is identical.

## Structure (after the refactor of 16.12.2026)

```
packages/records          generic: RecordReader (spec, check, describe, list, get),
                          entity catalogs as data, normalizers, records and versions,
                          csv-extract adapter, HTTP helpers
packages/sap              SAP only: sap-odata adapter, SAP normalizers, binding schema,
                          FakeSapOData for tests
packs/machinery-dealer    industry data: connectors/sap/catalog.json,
                          connectors/sap/odata-bindings.json
customer connection       customizing: overrides, sales org, schedule (SPEC-05)
```

Platform code names no industry entity: `customer`, `sale`, `machine` and
`serviceOrder` exist only in the pack's JSON (ADR 0018, Decision 1).

**A new integration** is a transport package (like `packages/sap`) that
implements `RecordReader`, plus a catalog and bindings in a pack. A new
industry on SAP is only a new pack. A new customer is only a connection.

## How this compares with connector practice

Checked against the Airbyte protocol, Nango's sync guides, SAP's clean-core
guidance and the anti-corruption-layer pattern (16.12.2026):

- **Kept:** spec / check / discover / read as the reader's operations;
  catalog vs configured catalog (pack bindings vs connection overrides);
  deletions only from a complete full listing, as soft tombstones;
  failures split into `config` and `system`; released SAP APIs only, never
  `RFC_READ_TABLE` or ODP RFC modules (not supported for third-party use).
- **Changed:** the entity contract moved from code to pack data, so the
  translation from SAP to the platform's terms is declared once per pack
  instead of being coded into the connector.
- **Deferred:** checkpoints inside a long listing (volumes are small);
  SAP business events through Event Mesh as a change trigger (needs BTP;
  polling with a nightly full listing is enough for the MVP).

## Specifications

| Spec | Title | Phase | Status |
|---|---|---|---|
| [SPEC-01](./SPEC-01-entity-contract.md) | Record reader contract, entity catalogs, minimization | 1 | implemented |
| [SPEC-02](./SPEC-02-extract-adapter.md) | `csv-extract` adapter (SAP extract) | 1 | implemented |
| [SPEC-03](./SPEC-03-odata-adapter.md) | `sap-odata` adapter, bindings as data, fake OData service | 2 | implemented |
| [SPEC-04](./SPEC-04-connectivity-and-auth.md) | Deployment profiles, mTLS, certificate rotation, BTP token, probe | 3 | specified |
| [SPEC-05](./SPEC-05-connection-sync-operations.md) | Connection setup, connection check, sync schedule, monitoring | 4 | specified |
| [SPEC-06](./SPEC-06-ontology-mapping.md) | Mapping into the ontology (`Organization`, `Sale`, `Machine`, `ServiceOrder`) | 5 | blocked on M2/M8 |
| [SPEC-07](./SPEC-07-write-path-deferred.md) | Write path (reference only, not in the MVP) | — | deferred, needs its own ADR |

## Development plan

Each phase ends with green `pnpm typecheck`, `pnpm test` for the touched
packages, and `pnpm lint:changed`.

| Phase | Deliverable | Depends on | Estimate | Exit criteria |
|---|---|---|---|---|
| 0 | These specs | — | done | reviewed by the tech lead |
| 1 | `packages/records`: reader contract with spec/check, catalogs as data, `csv-extract`; machinery pack catalog | nothing | 0.75–1 pw | an extract with a manifest is read; a bad manifest, an unknown column, a malformed row and a forbidden field each fail as specified |
| 2 | `sap-odata` adapter + pack bindings + `FakeSapOData` | phase 1 | 0.5–0.75 pw | paging, deltas, `$select` equal to the mapped paths, sales-org scoping, error mapping (401/403/404/429/503/timeout), `check` per entity, all tested against the fake |
| 3 | Connectivity: mTLS dispatcher, rotation, BTP token, deployment probe | phase 2 | 0.5–0.75 pw | the fake accepts only the registered certificate; a token is refreshed 5 min before expiry; the probe picks the profile that answers |
| 4 | Connection in API/admin console, `$metadata` check, worker sync job, metrics | phase 3, `SecretSealer` | 0.5–1 pw | admin connects a fake SAP end to end; the check names a missing service or field |
| 5 | Ontology mappings and `customerStatus` | M2, M8 (`packages/ontology`) | 0.5 pw | golden test: Airtable + SAP → one `Organization` with survivorship; CQ 6–8 |
| — | Write path | its own ADR, approver roles, licence check | — | out of the MVP |

Phase 1 and 2 need no SAP access and no ontology, so they run now (M15
plan, step 1–2). Phase 3 can run before access too, against the fake.
Phase 4's check against the first customer's SAP is the first step that needs
a real SAP.

## Open questions (from M15, still open)

- The first customer's release and edition: S/4HANA with Gateway (→ `sap-odata`) or not
  (→ `sap-extract`, or `sap-rfc` as a last resort).
- Service orders: PM maintenance orders or S/4HANA Service? Decides the
  `serviceOrder` binding.
- Which sales order types and material groups are "machine sales".
- Which partner function on the equipment is the owner.
- Licence position for read access by another system (R11).
