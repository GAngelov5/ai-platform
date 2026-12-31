import { CsvExtractReader, type CompiledCatalog, type CsvExtractConfig, type ExtractFileStore } from "@platform/records";
import { SAP_NORMALIZERS } from "./normalize.js";

/**
 * The SAP extract (SPEC-02): the generic CSV extract adapter with SAP's
 * value conventions, so a record read from a file and the same record read
 * through OData get the same version.
 */
export function sapExtractReader(opts: { catalog: CompiledCatalog; store: ExtractFileStore; config?: CsvExtractConfig; pageSize?: number }): CsvExtractReader {
  const options: ConstructorParameters<typeof CsvExtractReader>[0] = { ...opts, normalizers: SAP_NORMALIZERS, connectorId: "sap" };
  return new CsvExtractReader(options);
}
