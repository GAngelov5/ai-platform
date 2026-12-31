import { DEFAULT_NORMALIZERS, normDate, normStamp, normText, type Normalizers, type RawValue } from "@platform/records";

/**
 * SAP's value conventions, shared by every SAP adapter (extract and OData),
 * so the same record gets the same version whatever the protocol.
 */

const ODATA_DATE = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/;

/** SAP's ALPHA conversion, outward: "0000012345" → "12345"; keys with letters stay. */
export function alphaOut(v: RawValue): string | null {
  const s = normText(v);
  if (s === null || !/^\d+$/.test(s)) return s;
  const stripped = s.replace(/^0+/, "");
  return stripped === "" ? "0" : stripped;
}

/** Dates from SAP: also OData v2 `/Date(ms)/`; the empty (`00000000`) and open-ended (`9999-12-31`) dates are null. */
export function sapDate(v: RawValue): string | null {
  const s = normText(v);
  const odata = s === null ? null : ODATA_DATE.exec(s);
  const iso = odata?.[1] === undefined ? normDate(s) : new Date(Number(odata[1])).toISOString().slice(0, 10);
  return iso === "0000-00-00" || iso === "9999-12-31" ? null : iso;
}

/** Change times from SAP: `/Date(ms)/` at UTC midnight is an Edm.DateTime shown as a date, so it stays a date. */
export function sapStamp(v: RawValue): string | null {
  const s = normText(v);
  const odata = s === null ? null : ODATA_DATE.exec(s);
  if (odata?.[1] === undefined) {
    const out = normStamp(s);
    // A date-only stamp goes through the date rules, so SAP's empty and open-ended dates become null.
    return out !== null && out.length === 10 ? sapDate(out) : out;
  }
  const ms = Number(odata[1]);
  const iso = new Date(ms).toISOString();
  return ms % 86_400_000 === 0 ? iso.slice(0, 10) : iso;
}

export const SAP_NORMALIZERS: Normalizers = {
  id: "sap1",
  kinds: {
    ...DEFAULT_NORMALIZERS.kinds,
    id: alphaOut,
    date: sapDate,
    stamp: sapStamp,
  },
};
