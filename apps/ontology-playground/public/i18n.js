// The UI language: Bulgarian or English, switched in the header and kept in localStorage.
// Server messages (validation errors, refusals, sync notes) stay Bulgarian.

let current = localStorage.getItem("lang") === "en" ? "en" : "bg";

export const lang = () => current;
export function setLang(l) {
  current = l === "en" ? "en" : "bg";
  localStorage.setItem("lang", current);
  document.documentElement.lang = current;
}
/** A UI string in both languages: L("Схема", "Schema"). */
export const L = (bg, en) => (current === "en" ? en : bg);
/** A { en, bg } label from the YAML, in the current language, falling back to the other. */
export const tr = (l) => (l === null || l === undefined ? "" : current === "en" ? (l.en ?? l.bg ?? "") : (l.bg ?? l.en ?? ""));
/** A number in the current locale. */
export const num = (n) => Number(n).toLocaleString(current === "en" ? "en-GB" : "bg-BG");

document.documentElement.lang = current;
