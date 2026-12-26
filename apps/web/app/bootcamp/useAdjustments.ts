"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PlanAdjustments, PlanView } from "@platform/contracts";
import type { Bootcamp, SaveResult } from "./useBootcamp";

const SAVE_AFTER_MS = 500;

/**
 * The person's estimates: they count at once, and are saved a moment after the last change (or when
 * the page is left).
 */
export function useAdjustments(bootcamp: Bootcamp, plan: Pick<PlanView, "adjustments" | "writtenAt">) {
  const [adjustments, setAdjustments] = useState(plan.adjustments);
  const [result, setResult] = useState<SaveResult>();
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; next: PlanAdjustments } | undefined>(undefined);

  const save = async (next: PlanAdjustments) => {
    waiting.current = undefined;
    setResult(await bootcamp.adjustPlan(plan.writtenAt ?? "", next));
  };
  const change = (next: PlanAdjustments) => {
    setAdjustments(next);
    clearTimeout(waiting.current?.timer);
    waiting.current = { next, timer: setTimeout(() => void save(next), SAVE_AFTER_MS) };
  };
  const saveNow = useEffectEvent(() => {
    const last = waiting.current;
    if (last === undefined) return;
    clearTimeout(last.timer);
    void save(last.next);
  });
  useEffect(() => () => saveNow(), []);

  return { adjustments, change, result, retry: () => void save(adjustments) };
}
export type Adjust = Pick<ReturnType<typeof useAdjustments>, "adjustments" | "change">;
