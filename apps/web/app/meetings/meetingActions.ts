/** The meeting's heavier actions, shared by the meeting page's ⋯ menu and the transcript panel. Callers confirm first. */

import type { MeetingView } from "@platform/contracts";
import { api } from "../../lib/api";

/** Writes the protocol again from the transcript (people's corrections are replaced). */
export const rewriteProtocol = (meetingId: string) => api<MeetingView>(`/api/meetings/${meetingId}/protocol`, { method: "POST" });

/** Transcribes the kept recording again; the transcript and protocol are replaced. */
export const retranscribe = (meetingId: string) => api<MeetingView>(`/api/meetings/${meetingId}/retranscribe`, { method: "POST" });

/** Deletes the meeting with its recording, transcript and protocol. */
export const deleteMeeting = (meetingId: string) => api<unknown>(`/api/meetings/${meetingId}`, { method: "DELETE" });
