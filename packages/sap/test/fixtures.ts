import { sapCatalog, sapODataBindings } from "@platform/pack-machinery-dealer";
import { compileCatalog } from "@platform/records";
import type { ExtractRows } from "@platform/records/testing";
import { SEED_CUSTOMERS, SEED_MACHINES, SEED_SALES, SEED_SERVICE_ORDERS } from "../src/testing.js";

/** The machinery-dealer pack is the reference pack for SAP: its catalog and bindings drive these tests. */
export const catalog = compileCatalog(sapCatalog);
export const bindings = sapODataBindings;

const dats = (iso: string) => iso.replaceAll("-", "");

/** The fake SAP's seeds as an SAP job writes them to an extract (DATS dates, X flags, padded numbers). */
export function syntheticExtractRows(): ExtractRows {
  return {
    customer: SEED_CUSTOMERS.map((c) => ({
      customerNo: c.no,
      name: c.name,
      taxId: c.taxId ?? "",
      vatId: c.vatId ?? "",
      street: c.street,
      houseNo: c.houseNo,
      postcode: c.postcode,
      city: c.city,
      country: "BG",
      blocked: c.blocked === true ? "X" : "",
      deleted: c.deleted === true ? "X" : "",
      changedAt: dats(c.changed),
    })),
    sale: SEED_SALES.filter((s) => s.type === "ZMA").flatMap((s) =>
      s.items.flatMap((i) =>
        i.group === "MACH"
          ? [{ documentNo: s.doc, itemNo: i.item, documentType: s.type, salesOrg: s.org, date: dats(s.date), customerNo: s.customer, material: i.material, serialNo: i.serial ?? "", status: s.status, changedAt: s.changed }]
          : [],
      ),
    ),
    machine: SEED_MACHINES.map((m) => ({ material: m.material, serialNo: m.serial, equipmentNo: m.equipment, description: m.name, ownerCustomerNo: m.owner })),
    serviceOrder: SEED_SERVICE_ORDERS.map((o) => ({ orderNo: o.order, orderType: o.type, equipmentNo: o.equipment, startDate: dats(o.start), endDate: dats(o.end), shortText: o.text })),
  };
}
