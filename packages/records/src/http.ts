/** Small helpers every HTTP-based record source needs. */

/** At most `max` requests in flight. */
export class Slots {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
  }

  release(): void {
    const next = this.waiting.shift();
    if (next === undefined) this.active--;
    else next();
  }
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted", { cause: signal.reason }));
      },
      { once: true },
    );
  });
}

/** `Retry-After` in seconds, capped at a minute. */
export function retryAfterMs(res: Response): number | undefined {
  const v = res.headers.get("retry-after");
  if (v === null || !/^\d+$/.test(v.trim())) return undefined;
  return Math.min(Number(v.trim()) * 1000, 60_000);
}

/** A value as JSON.parse returns it. */
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

/** Narrows a parsed JSON value to an object. Only for values that came from JSON. */
export function isJsonObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
