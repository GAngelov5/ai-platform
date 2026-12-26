"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdjustPlanRequest, AnswerState, AnyAnswerValue, BootcampDetail, BootcampStage, EditMapRequest, MapEdit, PlanAdjustments, QuestionId, SaveAnswerRequest, UpdateBootcampRequest } from "@platform/contracts";
import { api, ApiRequestError } from "../../lib/api";

const RETRY_MS = 5000;
/** How often to look while the model is working. */
const POLL_MS = 2000;

/** The model is working on something the page waits for. */
const isWorking = (d: BootcampDetail) => d.plan.status === "pending" || d.preparation.status === "pending" || d.reviews.some((r) => r.status === "pending");

/** How a save ended: "conflict" when another tab saved first. */
export type SaveResult = "saved" | "conflict" | "failed";

interface State {
  id: string;
  detail?: BootcampDetail;
  /** There is no such bootcamp (unknown, deleted, or someone else's). */
  missing: boolean;
  unreachable: boolean;
}

/** One bootcamp, and everything a person can change in it. Saves are based on the newest revision seen here. */
export function useBootcamp(id: string | undefined) {
  const [state, setState] = useState<State>();
  const [loadKey, setLoadKey] = useState(0);
  const revision = useRef(1);
  /** Changes are sent one after another, each based on what the one before it left. */
  const queue = useRef(Promise.resolve());
  /** Counts the changes sent, so that an answer asked for before one can't undo it on screen. */
  const sent = useRef(0);

  const accept = useCallback((detail: BootcampDetail) => {
    revision.current = detail.bootcamp.revision;
    setState({ id: detail.bootcamp.id, detail, missing: false, unreachable: false });
  }, []);

  useEffect(() => {
    if (id === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const detail = await api<BootcampDetail>(`/api/bootcamps/${id}`);
        if (!cancelled) accept(detail);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          setState({ id, missing: true, unreachable: false });
          return;
        }
        setState((s) => ({ ...s, id, missing: false, unreachable: true }));
        timer = setTimeout(() => {
          void load();
        }, RETRY_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, loadKey, accept]);

  const working = state?.detail !== undefined && isWorking(state.detail);
  useEffect(() => {
    if (id === undefined || !working) return;
    let cancelled = false;
    const look = async () => {
      const before = sent.current;
      try {
        const detail = await api<BootcampDetail>(`/api/bootcamps/${id}`);
        if (!cancelled && sent.current === before) accept(detail);
      } catch {
        // The next look tries again.
      }
    };
    const timer = setInterval(() => void look(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, working, accept]);

  /** Sends a change and shows what the server made of it. */
  const send = useCallback(
    (method: string, path: string, body: () => SaveAnswerRequest | UpdateBootcampRequest | AdjustPlanRequest | EditMapRequest | string | undefined): Promise<SaveResult> => {
      const work = async (): Promise<SaveResult> => {
        sent.current += 1;
        try {
          const content = body();
          accept(await api<BootcampDetail>(`/api/bootcamps/${id}${path}`, typeof content === "string" ? { method, text: content } : { method, body: content }));
          return "saved";
        } catch (error) {
          return error instanceof ApiRequestError && error.body?.error === "bootcamp_conflict" ? "conflict" : "failed";
        } finally {
          sent.current += 1;
        }
      };
      const result = queue.current.then(work);
      queue.current = result.then(() => undefined);
      return result;
    },
    [id, accept],
  );

  const actions = useMemo(
    () => ({
      /** Saves the answer to a question or a follow-up, and goes on when `position` says where. */
      saveAnswer: (question: string, answer: { state: AnswerState; value?: AnyAnswerValue }, position?: string) =>
        send("PUT", `/answers/${question}`, () => ({ revision: revision.current, ...answer, position })),
      /** Goes to a question; it is remembered, so the bootcamp opens there next time. */
      move: (position: string) => send("PATCH", "", () => ({ position })),
      /** Drafts answers from notes. */
      prepare: (notes: string) => send("POST", "/preparation", () => notes),
      clearDraft: (question: QuestionId) => send("DELETE", `/drafts/${question}`, () => undefined),
      /** Lets the model read a finished stage. */
      analyse: (stage: BootcampStage) => send("POST", `/stages/${stage}/analysis`, () => undefined),
      /** Writes the plan, or writes it again. */
      writePlan: () => send("POST", "/plan", () => undefined),
      /** Saves the estimates of the plan that was written at `writtenAt`; a conflict when there is a newer one. */
      adjustPlan: (writtenAt: string, adjustments: PlanAdjustments) => send("PATCH", "/plan", () => ({ revision: revision.current, writtenAt, adjustments })),
      editMap: (edit: MapEdit) => send("PUT", "/map", () => ({ revision: revision.current, edit })),
      /** Loads the bootcamp again, as someone else (another tab) left it. */
      reload: () => setLoadKey((k) => k + 1),
    }),
    [send],
  );

  const current = state?.id === id ? state : undefined;
  return { detail: current?.detail, missing: current?.missing ?? false, unreachable: current?.unreachable ?? false, loadKey, ...actions };
}
export type Bootcamp = ReturnType<typeof useBootcamp>;
