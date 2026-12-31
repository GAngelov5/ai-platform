# SPEC-06 — Mapping SAP into the ontology

Phase 5 · Customer extension (M4), M8 sync · Status: blocked on
`packages/ontology` (M2, M8)

The mappings name the **entities** of SPEC-01, never the protocol, so they
are the same for the extract and OData adapters.

```yaml
- source: sap
  from: { entity: customer }
  sourceKey: customerNo
  type: Organization
  identity:
    matchOn: [ { key: sapCustomerNo }, { key: eik } ]
    onNoMatch: review
  properties:
    sapCustomerNo: fields.customerNo
    legalName:     fields.name
    eik:           normalizeEik(fields.taxId ?? fields.vatId)
    address:       parseAddress(fields.street, fields.houseNo, fields.postcode, fields.city)
  survivorship:
    legalName: [sap, airtable]
    address:   [sap, airtable]
    phone:     [airtable, sap]

- source: sap
  from: { entity: sale }
  sourceKey: saleId
  type: Sale
  properties: { documentNo: fields.documentNo, date: fields.date, status: fields.status }
  links:
    soldTo:  { via: { source: sap, key: fields.customerNo } }      # → Organization
    machine: { via: { source: sap, key: concat(fields.material, "/", fields.serialNo) }, optional: true }

- source: sap
  from: { entity: machine }
  sourceKey: machineId
  type: Machine
  links:
    ownedBy: { via: { source: sap, key: fields.ownerCustomerNo } }
    model:   { via: { source: catalogue, key: fields.material } }  # MachineModel

- source: sap
  from: { entity: serviceOrder }
  sourceKey: orderNo
  type: ServiceOrder
  links:
    onMachine: { via: { source: sap, key: concat(fields.material, "/", fields.serialNo) } }
    forOrg:    { via: { source: sap, key: fields.customerNo } }
```

- `customerStatus` (Function over `Sale`): existing if a machine sale in the
  last N years (N agreed with the customer); shown next to the Airtable field,
  disagreements reported (ADR 0018, 17a).
- A sale without a serial number links to the organization only and is
  counted in `sap_sales_without_serial`.

## Acceptance

- Golden test: fake Airtable + fake SAP → one `Organization` per real
  customer, matched on customer number then ЕИК, review queue for the rest,
  survivorship as above, removing SAP as a source restores Airtable-only.
- Competency questions 6–8 answered with citations on synthetic data.
