/** Checks of what a person with low vision, a keyboard or a screen reader needs, on the screen as it is now. */
import { expect, type Page } from "@playwright/test";

/** A colour as the screen shows it: red, green and blue, 0 to 255. */
type Rgb = readonly number[];
interface VisibleText {
  text: string;
  colour: Rgb;
  behind: Rgb;
  size: number;
  bold: boolean;
}

/** Runs in the browser: what can be used without a name, labels that point nowhere, and ids used twice. */
function badNames(): string[] {
  const shown = { visibilityProperty: true, opacityProperty: true };
  const found: string[] = [];
  for (const el of document.querySelectorAll<HTMLInputElement>("a[href], button, input, select, textarea, summary, [role=button], [tabindex='0']")) {
    if (!el.checkVisibility(shown)) continue;
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    for (const id of by) if (document.getElementById(id) === null) found.push(`label #${id} is missing: ${el.outerHTML.slice(0, 120)}`);
    const own = el.matches("input, select, textarea") ? Array.from(el.labels ?? [], (l) => l.textContent) : [el.textContent];
    const names = [el.getAttribute("aria-label"), ...by.map((id) => document.getElementById(id)?.textContent), ...own];
    if (names.every((n) => (n ?? "").trim() === "")) found.push(`no name: ${el.outerHTML.slice(0, 120)}`);
  }
  const ids = Array.from(document.querySelectorAll("[id]"), (el) => el.id);
  return [...found, ...new Set(ids.flatMap((id, i) => (ids.indexOf(id) === i ? [] : [`id used twice: ${id}`])))];
}

/** Runs in the browser: every visible text with its colours. What is switched off doesn't count. */
function visibleTexts(): VisibleText[] {
  const shown = { visibilityProperty: true, opacityProperty: true };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx === null) throw new Error("no canvas to read colours with");
  /** The colours painted over each other, the last one on top. */
  const painted = (colours: readonly string[]) => {
    for (const c of ["white", ...colours]) {
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
    }
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
  };
  const texts: VisibleText[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = (node.textContent ?? "").trim();
    // Text only for screen readers is 1 px wide.
    if (el === null || text === "" || !el.checkVisibility(shown) || el.getBoundingClientRect().width <= 1 || el.closest(":disabled, [aria-hidden=true], option, script, style") !== null) continue;
    const style = getComputedStyle(el);
    const behind: string[] = [];
    for (let up: Element | null = el; up !== null; up = up.parentElement) behind.unshift(getComputedStyle(up).backgroundColor);
    const colour = el.closest("svg") === null ? style.color : style.fill;
    texts.push({ text: text.slice(0, 50), colour: painted([...behind, colour]), behind: painted(behind), size: Number.parseFloat(style.fontSize), bold: Number(style.fontWeight) >= 700 });
  }
  return texts;
}

const luminance = (rgb: Rgb) => {
  const [r = 0, g = 0, b = 0] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Too little contrast for WCAG AA: 4.5 for text, 3 for large text. */
const tooFaint = ({ text, colour, behind, size, bold }: VisibleText) => {
  const [a, b] = [luminance(colour), luminance(behind)];
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const large = size >= 24 || (size >= 18.66 && bold);
  return ratio < (large ? 3 : 4.5) ? [`contrast ${ratio.toFixed(2)}: ${text}`] : [];
};

/** Runs in the browser: the parts that make the page scroll sideways. */
function tooWide(): string[] {
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth <= width) return [];
  return Array.from(document.querySelectorAll("main *, header *")).flatMap((el) => (el.getBoundingClientRect().right > width + 1 ? [el.outerHTML.slice(0, 100)] : []));
}

/** Names, unique ids and contrast; and with 200% zoom of a 1280 px window the page doesn't scroll sideways. */
export async function expectAccessible(page: Page, where: string) {
  expect.soft(await page.evaluate(badNames), where).toEqual([]);
  const texts = await page.evaluate(visibleTexts);
  expect(texts.length).toBeGreaterThan(0);
  expect.soft(texts.flatMap(tooFaint), where).toEqual([]);
  const size = page.viewportSize();
  if (size === null) throw new Error("no window size");
  await page.setViewportSize({ width: 640, height: 450 });
  expect.soft(await page.evaluate(tooWide), `${where}, at 200% zoom`).toEqual([]);
  await page.setViewportSize(size);
}

/** Runs in the browser: how the element with the focus looks, with and without it. Null when nothing has the focus. */
function focusLook() {
  const el = document.querySelector<HTMLElement>(":focus");
  if (el === null) return null;
  // The toolbar `next dev` adds to every page isn't part of the app.
  if (el.localName === "nextjs-portal") return { html: "", seen: true };
  const style = getComputedStyle(el);
  const outlined = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 2;
  const focused = `${style.borderColor} ${style.boxShadow}`;
  if (outlined) return { html: el.outerHTML.slice(0, 200), seen: true };
  // No outline: then the border has to change.
  el.blur();
  const without = `${style.borderColor} ${style.boxShadow}`;
  el.focus();
  return { html: el.outerHTML.slice(0, 200), seen: focused !== without };
}

/** Goes through the page with Tab: every stop can be seen to have the focus. Returns how many there were. */
export async function expectVisibleFocus(page: Page, where: string): Promise<number> {
  await page.evaluate(() => document.querySelector<HTMLElement>(":focus")?.blur());
  let stops = 0;
  for (; stops < 80; stops += 1) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(focusLook);
    if (focus === null) break;
    expect.soft(focus.seen, `${where}: focus can't be seen on ${focus.html}`).toBe(true);
  }
  return stops;
}
