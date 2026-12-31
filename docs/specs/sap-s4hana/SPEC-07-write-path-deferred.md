# SPEC-07 — Write path (reference only, not in the MVP)

Status: deferred. Needs its own ADR, approver roles (ADR 0008 addendum) and a
licence check (R11). Nothing here is built; the action layer refuses any
binding to `sap` (M9).

The reference integration writes to S/4HANA. If a later stage needs writes,
these are the patterns to start from, with the services it uses:

| Use | Service | Pattern |
|---|---|---|
| Create or find a business partner | `API_BUSINESS_PARTNER` (OData) | reuse by external id, then by name; else create with roles, country, VAT, company code |
| Journal entry | `JournalEntryCreateRequest` (SOAP; `/sap/bc/srt/scs_ext/…` on public cloud, `/sap/bc/srt/scs/…` on private) | one document per business event, one G/L line per line, creditor line for the gross total |
| Supplier invoice | `API_SUPPLIERINVOICE_PROCESS_SRV` (OData) | tax lines sent explicitly so SAP does not recalculate a cent off; parked or posted |
| Attachments | `API_CV_ATTACHMENT_SRV` | file or link per document |
| Payment and clearing | `JournalEntryCreateRequest` (type KZ), `JournalEntryBulkClearingRequest` | clear the open item against the payment |

Patterns worth keeping, whatever is written:

- **One write at a time per business object** (the reference takes a Redis
  lock per expense so an export and a delete never overlap). Here that is the
  outbox's exactly-once execution (ADR 0008).
- **Idempotent re-export**: store SAP document ids; a second export updates
  or reverses and re-posts instead of duplicating.
- **Report back**: SAP document ids and Fiori links are saved and shown.
- **Write timeout = `ambiguous_outcome`**, reconciled by reading back
  (`ConnectorCallOptions.classification: "write"`).
