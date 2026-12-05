import { TERMINAL_MEETING_STATUSES, type MeetingStatus } from "@platform/contracts";

export const isTerminalMeeting = (s: MeetingStatus) => TERMINAL_MEETING_STATUSES.includes(s);
