/** Shared bits of the Meetings pages. */

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

export const newId = () => Math.random().toString(36).slice(2, 10);

export const inputClass = "min-h-9 w-full rounded-lg border border-line-strong bg-canvas px-2.5 text-[14px] text-ink outline-none focus:border-brand";
export const textareaClass = "w-full rounded-lg border border-line-strong bg-canvas px-2.5 py-2 text-[14px] leading-relaxed text-ink outline-none focus:border-brand";
export const buttonClass =
  "min-h-9 cursor-pointer rounded-[10px] border border-line-strong bg-surface px-3.5 text-sm font-semibold text-ink hover:bg-panel disabled:cursor-default disabled:opacity-60";
export const primaryClass =
  "min-h-10 cursor-pointer rounded-[10px] border-0 bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-hover disabled:cursor-default disabled:opacity-60";
export const dangerClass =
  "min-h-9 cursor-pointer rounded-[10px] border border-danger-line bg-surface px-3.5 text-sm font-semibold text-danger hover:bg-alert-bg disabled:cursor-default disabled:opacity-60";

/** Today as the company's protocols write it: "04.12.2026 г.". */
export const bgDate = (d = new Date()) => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()} г.`;
export const bgTime = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ч.`;

/** Colours that tell the voices apart (readable on the light surface). */
export const VOICE_COLORS = ["#1f4d3a", "#1d3f66", "#8a3b00", "#5b2a73", "#8a2a12", "#3d6b8a", "#6b5d1f", "#2f6b55"];
