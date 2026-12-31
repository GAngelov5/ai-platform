import sapCatalogJson from "./connectors/sap/catalog.json" with { type: "json" };
import sapODataBindingsJson from "./connectors/sap/odata-bindings.json" with { type: "json" };

/**
 * The machinery-dealer pack: what a dealer reads from its systems, as data.
 * Consumers validate these with `compileCatalog` (@platform/records) and
 * `parseODataBindings` (@platform/sap) when they load them.
 *
 * The SAP customizing of one customer (order types, material groups,
 * partner functions) is not here: it is that customer's connection config.
 */
export const sapCatalog: unknown = sapCatalogJson;
export const sapODataBindings: unknown = sapODataBindingsJson;
