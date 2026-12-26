/** Thousands in groups of three, then maybe decimals after the other separator: 1,200.5 or 1.200,5 or 1 200. */
const GROUPED = /^[1-9]\d{0,2}([ ,.'’])\d{3}(?:\1\d{3})*(?:(?!\1)[,.]\d*)?$/;
/** Digits with at most one decimal comma or point, also while it is still being typed ("2,"). */
const PLAIN = /^(?:\d+[,.]?\d*|[,.]\d+)$/;

export interface TypedNumber {
  /** null when the field is empty or isn't a number. */
  value: number | null;
  invalid: boolean;
  /** Someone else could read it differently (1,200 is also 1.2), so people should see how it was read. */
  unclear: boolean;
}

/**
 * A number as people type it, in English and in Bulgarian. A separator before exactly three digits
 * means thousands: nobody gives minutes or people to three decimals.
 */
export function readNumber(raw: string): TypedNumber {
  const text = raw.trim().replaceAll(/\s/g, " ");
  if (text === "") return { value: null, invalid: false, unclear: false };
  const separator = GROUPED.exec(text)?.[1];
  if (separator !== undefined) return { value: Number(text.replaceAll(separator, "").replace(",", ".")), invalid: false, unclear: true };
  if (!PLAIN.test(text)) return { value: null, invalid: true, unclear: false };
  return { value: Number(text.replace(",", ".")), invalid: false, unclear: /[,.]\d{3}/.test(text) };
}
