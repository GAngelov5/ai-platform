"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MeetingDetail, MeetingView } from "@platform/contracts";
import { api, ApiRequestError } from "../../lib/api";
import { afterwards } from "./meetingView";
import { isTerminalMeeting as isTerminal } from "./status";

/** How often a meeting is checked while something is happening, after a bot meeting ends, and when the API is unreachable. */
const POLL_MS = 2500;
const FINAL_CHECK_MS = 6000;
const RETRY_MS = 5000;
/** A bot meeting is checked this many more times after it ends, for the last lines of the transcript. */
const FINAL_CHECKS = 2;

interface State {
  id: string;
  detail?: MeetingDetail;
  /** The API says there is no such meeting (unknown, deleted, or someone else's). */
  missing: boolean;
  unreachable: boolean;
}

/** The meeting as it is after an action that starts work again: its old protocol (and, when transcribed again, its lines) is gone. */
function restarted(d: MeetingDetail, m: MeetingView): MeetingDetail {
  const next: MeetingDetail = { ...d, meeting: m, protocol: null, protocolError: null };
  if (m.status === "transcribing") next.segments = [];
  return next;
}

/**
 * Follows one meeting: every 2.5 s while it is live or being transcribed and while its protocol is
 * being written; a couple more times after a bot meeting ends, for the last lines. `onChange` hears
 * every new state of the meeting (the list uses it to keep its badges current).
 */
export function useMeeting(id: string | undefined, onChange?: (m: MeetingView) => void) {
  const [state, setState] = useState<State>();
  const [pollKey, setPollKey] = useState(0);
  const notify = useRef(onChange);
  useEffect(() => {
    notify.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (id === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finalChecks = 0;
    const later = (ms: number) => {
      timer = setTimeout(() => {
        void tick();
      }, ms);
    };
    const tick = async () => {
      try {
        const d = await api<MeetingDetail>(`/api/meetings/${id}`);
        if (cancelled) return;
        setState({ id, detail: d, missing: false, unreachable: false });
        notify.current?.(d.meeting);
        if (!isTerminal(d.meeting.status) || d.meeting.protocolStatus === "pending") later(POLL_MS);
        else if (d.meeting.protocolStatus === "none" && !afterwards(d.meeting) && finalChecks++ < FINAL_CHECKS) later(FINAL_CHECK_MS);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          setState({ id, missing: true, unreachable: false });
          return;
        }
        setState((s) => ({ id, detail: s?.id === id ? s.detail : undefined, missing: false, unreachable: true }));
        later(RETRY_MS);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, pollKey]);

  const current = state?.id === id ? state : undefined;

  /** Checks the meeting again now, and follows it again if work has started. */
  const refresh = useCallback(() => setPollKey((k) => k + 1), []);

  /** Changes the shown meeting in place (an answer from the API that needs no new poll). */
  const setDetail = useCallback((change: (d: MeetingDetail) => MeetingDetail) => {
    setState((s) => (s?.detail ? { ...s, detail: change(s.detail) } : s));
  }, []);

  /** A fresh detail from an action (saved protocol, approval, details). */
  const onDetail = useCallback((d: MeetingDetail) => {
    setState({ id: d.meeting.id, detail: d, missing: false, unreachable: false });
    notify.current?.(d.meeting);
  }, []);

  /** A meeting changed by an action that starts work again (protocol written again, transcribed again): followed again. */
  const onMeeting = useCallback((m: MeetingView) => {
    setState((s) => (s?.detail?.meeting.id === m.id ? { ...s, detail: restarted(s.detail, m) } : s));
    notify.current?.(m);
    setPollKey((k) => k + 1);
  }, []);

  /** A meeting changed by an action that needs no new poll (Stop). */
  const onMeetingView = useCallback((m: MeetingView) => {
    setState((s) => (s?.detail?.meeting.id === m.id ? { ...s, detail: { ...s.detail, meeting: m } } : s));
    notify.current?.(m);
  }, []);

  return { detail: current?.detail, missing: current?.missing ?? false, unreachable: current?.unreachable ?? false, refresh, setDetail, onDetail, onMeeting, onMeetingView };
}
