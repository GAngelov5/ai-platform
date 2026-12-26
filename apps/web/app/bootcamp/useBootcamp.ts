"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnswerState, AnyAnswerValue, BootcampDetail, QuestionId, SaveAnswerRequest, UpdateBootcampRequest } from "@platform/contracts";
import { api, ApiRequestError } from "../../lib/api";

const RETRY_MS = 5000;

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

  /** Sends a change and shows what the server made of it. */
  const send = useCallback(
    async (method: string, path: string, body: SaveAnswerRequest | UpdateBootcampRequest): Promise<SaveResult> => {
      try {
        accept(await api<BootcampDetail>(`/api/bootcamps/${id}${path}`, { method, body }));
        return "saved";
      } catch (error) {
        return error instanceof ApiRequestError && error.body?.error === "bootcamp_conflict" ? "conflict" : "failed";
      }
    },
    [id, accept],
  );

  const actions = useMemo(
    () => ({
      saveAnswer: (question: QuestionId, answer: { state: AnswerState; value?: AnyAnswerValue }, position: string) =>
        send("PUT", `/answers/${question}`, { revision: revision.current, ...answer, position }),
      /** Goes to a question; it is remembered, so the bootcamp opens there next time. */
      move: (position: string) => send("PATCH", "", { position }),
      /** Loads the bootcamp again, as someone else (another tab) left it. */
      reload: () => setLoadKey((k) => k + 1),
    }),
    [send],
  );

  const current = state?.id === id ? state : undefined;
  return { detail: current?.detail, missing: current?.missing ?? false, unreachable: current?.unreachable ?? false, loadKey, ...actions };
}
export type Bootcamp = ReturnType<typeof useBootcamp>;
