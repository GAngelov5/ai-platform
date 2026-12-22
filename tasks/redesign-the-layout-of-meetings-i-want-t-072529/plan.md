## Summary
- **Approach:** split the 667-line `apps/web/app/meetings/page.tsx` one route at a time. First move the helpers and polling into shared files. Then build `/meetings/[id]`, then the editor at `/meetings/[id]/protocol`, then `/meetings/new`. The list page is rewritten last. Each step leaves today's features reachable.
- **Tasks:** 10 tasks in 5 phases, with a review checkpoint after each phase. Task 0 is approving the mockups, which the spec requires before any code.
- **Touches:** `apps/web/app/meetings/**` (4 routes, 6 new files, `ProtocolPanel.tsx` removed) and `packages/ui/src/i18n.tsx`. Optionally `packages/contracts` and `apps/api/src/meetings.service.ts` plus the API tests, for the `title` field (Q1).
- **Riskiest task:** Task 2, the meeting page: polling, Stop and the switch from progress view to protocol view, moved out of `page.tsx`. Task 6's Back-button guard is the hardest single detail, because the App Router has no navigation-blocking API.

# Implementation Plan: Meetings layout redesign (V1)

Source spec: `specs/redesign-the-layout-of-meetings-i-want-t-072529.md`
Mockups: `specs/redesign-the-layout-of-meetings-i-want-t-072529-mockups.html`, screens 1–5

## Overview
Today one page holds the meetings list, the creation forms, the selected meeting with Protocol/Transcript tabs, and an inline protocol editor. We replace it with four routes:
- `/meetings`: the list
- `/meetings/new`: create a meeting
- `/meetings/[id]`: the protocol, with no tabs, a side column and a transcript drawer
- `/meetings/[id]/protocol`: a dedicated editor

The API calls and request bodies stay the same. The one exception is an optional, additive `title` on `MeetingView`.

## What the code looks like today
- **`page.tsx` (667 lines)** holds:
  - list loading
  - the per-meeting poll effect (lines 109–139): every 2.5 s while the meeting is live or the protocol is pending, then 2 final checks at 6 s for bot meetings
  - the upload, record, transcript and invite flows (lines 152–239)
  - stop, `onMeeting`, `onDetail` and `onDeleted`
  - the view helpers `statusText`, `badgeOf`, `titleOf`, `sourceOf`, `uploadHint` and `steps` (lines 277–327)
  - the JSX for all of the above
- **`ProtocolPanel.tsx` (549 lines)** has two parts:
  - The document, with inline `editing` branches. It also handles time-stamp jumps, the labels toggle and the task "done" checkbox, which saves through PATCH.
  - The aside: status and counts, Edit and Write again buttons, `MeetingDetailsBox`, questions, approval, and downloads (Word, and PDF via `window.print()`).
  - Its `save()` trims empty lines before it sends `PATCH /api/meetings/:id/protocol`. The editor must keep that.
- **`TranscriptPanel.tsx`** takes `focus={at,n}` to scroll and play. It also holds voice renaming, **Transcribe again** (`retranscribe`) and **Delete**.
- **Print:** handled only through Tailwind `print:` classes. The Header wrapper, the asides and the steps are `print:hidden`. There are no print rules in `globals.css`.
- **Tests:** the web package has no test runner. The API has vitest in `apps/api/test/api.test.ts`, which already includes meetings tests around line 1000.
- **`MeetingView`** has no title. The meeting type lives in `row.details` (`detailsOf(row)`), so the API can add `title` cheaply.

## Dependency graph
```
Task 0 (mockups approved)
  └─ Task 1  meetingView.ts + useMeeting.ts (pure moves; page.tsx uses them)
       ├─ Task 2  /meetings/[id]: header, steps, hint, Stop, polling, not-found, live transcript (screen 5)
       │    └─ Task 3  /meetings/[id] with a protocol: ProtocolDocument + ProtocolSidebar, print
       │         ├─ Task 4  transcript drawer, ?t=, ⋯ menu (Write again / Transcribe again / Delete)
       │         └─ Task 5  /meetings/[id]/protocol: ProtocolEditor form, Save/Cancel, locked redirect
       │              └─ Task 6  editor: outline + reorder, transcript reference pane, unsaved-changes guard
       ├─ Task 7  /meetings/new: choice cards, upload/record/transcript/invite → /meetings/[id]
       │    └─ Task 8  /meetings: list table/cards, filters, search, header buttons; remove old code
       └─ Task 9  (only if Q1 is yes) MeetingView.title (+ openQuestions) in the API, test, list uses it
Task 10  final pass: i18n completeness, flags, the full manual checklist, build
```
Tasks 7 and 9 do not depend on Tasks 2–6. They can run in parallel with them, but each must start after Task 1.

## Architecture decisions
- **Strangler order.** New routes are added next to the old page, and the old page is removed last (Task 8). Every commit keeps every capability reachable, as the spec's "Always" boundary requires. Until Task 8, the old `page.tsx` and `ProtocolPanel.tsx` stay. Between Tasks 1 and 8, the old page's list rows link to `/meetings/[id]`, so the new page can be tried early.
- **`useMeeting(id)`.** The poll effect moves into this hook as-is, keyed by `id`. It returns `{ detail, missing, unreachable, refresh, setDetail, onMeeting, onDetail }`:
  - `refresh` replaces `pollKey`.
  - `onMeeting` and `onDetail` keep today's semantics. In particular, `onMeeting` clears the protocol and the segments when transcription starts again, then polls again.
  - `missing` is set on a 404 and drives "Meeting not found".
- **`meetingView.ts`.** It holds the pure helpers (`afterwards`, `BADGE`, `badgeOf`, `steps`, `sizeText`, the list filters). Helpers that need text take `t` as an argument, so they stay pure and need no React. A small `useMeetingText()` wraps `statusText`, `titleOf`, `sourceOf` and `uploadHint` with `useT`.
- **`ProtocolDocument` is read-only.** It keeps the time-stamp buttons (they call `onJump`), the labels toggle, and the task "done" checkbox (a light action, AC5). **`ProtocolSidebar`** holds the status and counts, the questions, approval, `MeetingDetailsBox`, downloads and the labels toggle. Its **Edit protocol** link replaces the inline editor. A shared `saveProtocol(meetingId, body)` holds the trimming rules from today's `save()`, so the sidebar's quick saves and the editor send identical bodies.
- **Drawer state lives in the URL.** `?t=<seconds>` opens the drawer at that moment; `?transcript=1` opens it without a moment. Changes use `router.replace` with `scroll: false`. The drawer is a `role="dialog"` with `aria-modal`. Esc and ✕ close it, and focus returns to the control that opened it. The drawer hosts `TranscriptPanel`, which gains an optional `actions={false}` prop so that **Transcribe again** and **Delete** are offered once, in the ⋯ menu. The menu calls the same endpoints, using a small `meetingActions.ts` (retranscribe, delete, rewrite) shared by the menu and the panel.
- **Editor saves return with `?saved=1`.** The meeting page shows "Saved" for 2.5 s and then drops the parameter with `router.replace`. This keeps today's "Saved" feedback without shared state.
- **Unsaved-changes guard, without a library:**
  - `beforeunload` while the editor has unsaved changes.
  - A capture-phase `click` listener on `document` that confirms before following in-app `<a>` links, which includes the Header.
  - Cancel confirms.
  - **Back:** on entering the editor we push a sentinel history entry. A `popstate` handler asks for confirmation, and pushes the sentinel again if the user stays.
  This is the one non-obvious piece, so it gets its own task (Task 6).
- **Locked or missing protocol:** the editor page calls `router.replace('/meetings/[id]')` once the detail has loaded and `approvedAt` is set or `protocol` is null (AC9).
- **No new dependencies and no web test runner**, unless Q3 says otherwise. Verification is typecheck, lint, build, the API tests and the manual checklist.

## Task list
Full task details (acceptance criteria, verification, files) are in `todo.md`, next to this file.

### Phase 0: Gate
- [x] Task 0: Human approves the mockups and answers Q1–Q4 (no code)

### Phase 1: Foundation
- [x] Task 1: Move the view helpers and the polling hook out of `page.tsx` (no visible change)
- [x] Task 2: `/meetings/[id]` for meetings in progress: header, steps, hint, Stop, polling, not-found

### Checkpoint A: after Tasks 1–2
- [ ] typecheck, lint:changed and build pass. The old `/meetings` behaves exactly as before.
- [ ] A live, uploading or transcribing meeting updates by itself on `/meetings/[id]`.

### Phase 2: Meeting page
- [x] Task 3: `/meetings/[id]` with a protocol: read-only document + side column, no tabs, print
- [x] Task 4: Transcript drawer with `?t=`, and the ⋯ menu

### Checkpoint B: after Tasks 3–4
- [ ] AC4, 5, 6, 10, 11 and 12 hold on `/meetings/[id]`. Print preview matches today's output.
- [ ] Human review of the meeting page before the editor is built.

### Phase 3: Editor
- [ ] Task 5: `/meetings/[id]/protocol`: structured editor, Save/Cancel, locked redirect
- [ ] Task 6: Editor outline with reorder, transcript reference pane, unsaved-changes guard

### Checkpoint C: after Tasks 5–6
- [ ] AC7, 8 and 9 hold. A saved edit produces the same PATCH body as today (compare in DevTools).

### Phase 4: Create and list
- [ ] Task 7: `/meetings/new` with the four choice cards
- [ ] Task 8: `/meetings` as the list only; remove the old page code and `ProtocolPanel.tsx`
- [x] Task 9: (if Q1 = yes) `title` / `openQuestions` on `MeetingView`, with an API test

### Checkpoint D: after Tasks 7–9
- [ ] AC1, 2, 3 and 14 hold. `pnpm test` is green.

### Phase 5: Finish
- [ ] Task 10: i18n completeness, the full manual checklist (AC1–14) in `en` and `bg`, final build

### Checkpoint: Complete
- [ ] All success criteria in the spec are met. typecheck, lint:changed, test and build are green. Ready for review.

## Risks and mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| A polling regression: live meetings stop updating, or polling keeps going after leaving the page | High | Move the effect verbatim into `useMeeting` (Task 1) before changing any layout. Cancel it on unmount. In Task 2, test a live or uploading meeting; with no bot, use an upload, a transcript, or "Write again". |
| The Back-button guard is unreliable in the App Router | Med | A sentinel history entry plus `popstate`, with `beforeunload` and link interception around it. If it proves flaky, fall back to `beforeunload` + Cancel + links, and tell the human. |
| Print output changes (the drawer, header or side column leaks into print) | Med | Mark every new chrome element `print:hidden`. Compare print preview before and after in Task 3, and again in Task 10. |
| Upload state is lost when the user navigates away from `/meetings/new` mid-upload | Low | The same is true today when leaving `/meetings`. The in-app link guard is not applied here (out of scope). The Recorder's saved recording persists in IndexedDB as before. |
| Old and new code coexist from Task 3 to Task 8 (the document markup is duplicated in `ProtocolPanel` and `ProtocolDocument`) | Low | Temporary and intended. Task 8 deletes `ProtocolPanel.tsx` and the old page body. |
| Header `active="meetings"` highlighting on the nested routes | Low | Pass `active="meetings"` on every new page. |

## Parallelization
- Task 7 (`/meetings/new`) and Task 9 (API) depend only on Task 1. They can run alongside Tasks 2–6.
- Tasks 3→4 and 5→6 must run in order, because they edit the same files.
- `packages/ui/src/i18n.tsx` is touched by most tasks. Parallel agents must merge it carefully, adding keys and never reordering them.

## Open questions (from the spec, still unanswered)
1. May `MeetingView` gain `title: string | null` (and `openQuestions: number`)? If not, Task 9 is dropped and the list shows the file name or platform.
2. Are the mockups approved, including the table list, the transcript **drawer** and the 3-column editor? If the editor is simplified to one column, Task 6 shrinks.
3. Is manual verification plus typecheck acceptable for the web side, or should Vitest be added to `apps/web`? If Vitest is added, Task 1 gains tests for `meetingView.ts`.
4. Should **Invite the notetaker** be both a list header button and a choice card, or only the card? This affects Task 8.
