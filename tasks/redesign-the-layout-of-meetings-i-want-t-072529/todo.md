# Todo: Meetings layout redesign (V1)

Plan: `tasks/redesign-the-layout-of-meetings-i-want-t-072529/plan.md`. Spec: `specs/redesign-the-layout-of-meetings-i-want-t-072529.md`.

**Standard checks for every task** (each "Verification" list below adds to these):
- `pnpm typecheck`, `pnpm lint:changed` and `pnpm --filter @platform/web build` pass.
- Read the `ts-lint-rules` skill before editing any `.ts` or `.tsx` file.
- Every new string is in both `en` and `bg` in `packages/ui/src/i18n.tsx`.
- Every new chrome element is `print:hidden`.
- Today's capabilities are still reachable.

---

## Task 0: Approve the mockups and answer the open questions
**Description:** The spec requires mockup approval before any code is written. The human reviews screens 1–5 and answers Q1–Q4 from the plan.
**Acceptance criteria:**
- [x] Mockups approved, or the changes are recorded in the spec.
- [x] Q1 (title field), Q3 (web tests) and Q4 (invite button) are answered. (Assumed in the spec's "Resolutions": Q1 yes, Q3 no runner, Q4 both.)
**Verification:** The answers are written into the spec's Open Questions section.
**Dependencies:** None. **Files:** the spec only. **Scope:** XS

## Task 1: Move the view helpers and the polling hook out of `page.tsx`
**Description:** A pure refactor with no visible change. Move the following out of `page.tsx`:
- `afterwards`, `BADGE`, `STEP_OF`, `BOT_STEPS`, `badgeOf`, `steps` and `sizeText` → into `meetingView.ts`.
- `statusText`, `titleOf`, `sourceOf`, `uploadHint` and `platformName` → into a `useMeetingText()` hook in the same file.
- The poll effect and the `onMeeting` / `onDetail` handlers → into `useMeeting(id)`.

`page.tsx` then uses the new files.
**Acceptance criteria:**
- [x] `page.tsx` no longer defines these helpers or the poll effect. Its behaviour is unchanged.
- [x] `useMeeting(id)` returns `{ detail, missing, unreachable, refresh, setDetail, onMeeting, onDetail }`. It polls exactly as today: every 2.5 s, 2 final checks at 6 s, a 5 s retry when the server is unreachable, and it stops when cancelled.
- [x] A 404 sets `missing`.
- Done: typecheck, lint (new files clean) and build pass. Manual browser check not run (no local API/DB in this headless run). A bot meeting in `transcribing` now shows "Writing down who said what." instead of the missing key `meetings.hint.transcribing`.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: on the old `/meetings`, select each of the 3 meetings. Badges, steps and hints are unchanged. "Write again" on one meeting shows Writing… and then the new protocol, without a reload.
**Dependencies:** Task 0
**Files:**
- `apps/web/app/meetings/page.tsx`
- `apps/web/app/meetings/meetingView.ts` (new)
- `apps/web/app/meetings/useMeeting.ts` (new)
**Scope:** M

## Task 2: `/meetings/[id]` for meetings in progress (screen 5)
**Description:** A new route. It shows:
- The page header: title, meta (date · source · language) and badge.
- **Stop**, for meetings that are not finished.
- The progress steps, the status hint and the "unreachable" note.
- For meetings without a protocol yet, the transcript inline in the main column.

An unknown id shows "Meeting not found" with a link back to `/meetings`. The old page's list rows get a small "Open" link to `/meetings/[id]`, so the new route can be reached.
**Acceptance criteria:**
- [x] Reloading `/meetings/<id>` stays on that meeting. A wrong id shows Not found and a link back to the list (AC12).
- [x] A meeting that is live, transcribing or being written updates without a reload, and switches to its finished state by itself (AC10). Stop works.
- [x] The page has no `role="tablist"`.
- Done: steps and hint are in a shared `MeetingProgress.tsx`. All new en/bg strings for Tasks 2–8 were added here in one go. Verified by typecheck, lint and build; the browser check is still to do (no local API in this run).
**Verification:**
- [ ] Standard checks.
- [ ] Manual: open an existing meeting, then a made-up id. Start "Write again" (or an upload) and watch the steps advance. In DevTools Network, polling stops after leaving the page.
**Dependencies:** Task 1
**Files:**
- `apps/web/app/meetings/[id]/page.tsx` (new)
- `apps/web/app/meetings/page.tsx` (Open link)
- `packages/ui/src/i18n.tsx`
**Scope:** M

### Checkpoint A (after Tasks 1–2)
- [ ] Standard checks are green. The old `/meetings` behaves exactly as before.
- [ ] On `/meetings/[id]`, a meeting that is live, uploading or transcribing updates by itself.

## Task 3: `/meetings/[id]` with a protocol: document and side column, no tabs, print
**Description:** Build two new components from `ProtocolPanel`:
- **`ProtocolDocument.tsx`**: the read-only branch. It keeps the time-stamp buttons, the labels toggle and the task "done" checkbox.
- **`ProtocolSidebar.tsx`**: status and counts, the questions (resolve, dismiss, reopen), approval (approve, unlock), `MeetingDetailsBox`, downloads (Word, PDF) and the labels toggle.

Also:
- Move today's trimming `save()` into a shared `saveProtocol()` in `meetingView.ts` (or `protocolApi.ts`).
- The meeting page shows the document in the main column and the sidebar on the side.
- Show the "pending" and "failed / none" protocol states as today, with the **Write protocol** button.
- Leave `ProtocolPanel.tsx` untouched for the old page until Task 8.
**Acceptance criteria:**
- [x] For a finished meeting with a protocol, the document is visible on load (AC4).
- [x] The light actions work in place: tick a task, resolve / dismiss / reopen a question, approve / unlock, edit details, download Word, print (AC5).
- [x] Print preview shows only the document, the same as today's output (AC11). (Same markup and `print:` classes; every other element is `print:hidden`. A real print preview is still to do.)
- Done: the shared rules live in `protocol.ts` (`DOC`, `LABEL_STYLE`, `bodyOf`, `cleanBody`, `saveProtocol`, `useProtocolActions`). In this commit the transcript sits below the protocol and time stamps scroll to it; Task 4 replaces that with the drawer.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: each light action on the demo meetings (then unlock and restore). Compare the print preview of the old and the new page side by side.
**Dependencies:** Task 2
**Files:**
- `apps/web/app/meetings/[id]/page.tsx`
- `apps/web/app/meetings/ProtocolDocument.tsx` (new)
- `apps/web/app/meetings/ProtocolSidebar.tsx` (new)
- `apps/web/app/meetings/meetingView.ts`
- `packages/ui/src/i18n.tsx`
**Scope:** M

## Task 4: Transcript drawer with `?t=`, and the ⋯ menu
**Description:**
- **Drawer:** the **Transcript** header button and every time stamp in the document open a right-hand drawer (`role="dialog"`) that hosts `TranscriptPanel`. A time stamp sets `?t=<seconds>`; the header button sets `?transcript=1`. Loading the page with `?t=` opens the drawer at that moment. Esc and ✕ close the drawer, remove the parameter and return focus.
- **⋯ menu:** offers Write again, Transcribe again and Delete. These calls move into `meetingActions.ts`. `TranscriptPanel` gains `actions={false}` so those buttons are not shown twice. Delete goes to `/meetings`.
**Acceptance criteria:**
- [x] Clicking a time stamp opens the drawer scrolled to that line and playing, and the URL gains `?t=` (AC6).
- [x] Loading a URL with `?t=` opens the drawer at that moment.
- [x] Renaming voices, Transcribe again and Delete work. Delete lands on `/meetings`.
- Done: the drawer traps Tab, closes on Esc, ✕ or a backdrop click, and returns focus to its opener. The ⋯ menu (`MeetingMenu.tsx`) is on every state of the meeting page, so TranscriptPanel runs with `actions={false}` there. TranscriptPanel is now keyed by meeting instead of resetting in an effect, and its legacy lint findings are fixed. Verified by typecheck, lint and build; the browser and keyboard checks are still to do.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: click 2 different time stamps; reload with `?t=`; use only the keyboard (Tab to a time stamp, Enter, Esc, and focus returns). Rename a voice and restore it. Test Delete on a throwaway transcript meeting.
**Dependencies:** Task 3
**Files:**
- `apps/web/app/meetings/[id]/page.tsx`
- `apps/web/app/meetings/TranscriptPanel.tsx`
- `apps/web/app/meetings/meetingActions.ts` (new)
- `apps/web/app/meetings/TranscriptDrawer.tsx` (new)
- `packages/ui/src/i18n.tsx`
**Scope:** M

### Checkpoint B (after Tasks 1–4)
- [ ] Standard checks are green. The old `/meetings` still works in full.
- [ ] AC4, 5, 6, 10, 11 and 12 pass on `/meetings/[id]`.
- [ ] Human reviews the meeting page.

## Task 5: `/meetings/[id]/protocol`: structured editor, Save/Cancel, locked redirect
**Description:** A new route with `ProtocolEditor.tsx`. It has:
- A sticky Save / Cancel bar with an unsaved-changes dot.
- Header fields: meeting type, date, time.
- Participants.
- One card per point: title, summary, and typed items (label select and text, add and remove).
- Add and remove points.
- The task table: task, owner, deadline, origin, add and remove.

Save uses `saveProtocol()`, which sends the same PATCH body as today, then goes to `/meetings/[id]?saved=1`. The meeting page shows "Saved". Cancel goes back without saving. An approved meeting, or one with no protocol, redirects to `/meetings/[id]`. The sidebar's **Edit protocol** links here; it is hidden when the protocol is locked.
**Acceptance criteria:**
- [x] Every field that today's inline editor offers can be changed and saved. The PATCH body has the same shape and trimming as today (AC7). (Both go through `saveProtocol()` → `cleanBody()`, the same rules as the old `save()`.)
- [x] After Save you are on `/meetings/[id]` and see "Saved". Cancel discards the changes.
- [x] `/meetings/<approved id>/protocol` redirects to the meeting page, where Unlock is offered (AC9).
- Done: the label select narrows its value through `PROTOCOL_LABELS` instead of a cast. Verified by typecheck, lint and build; comparing the PATCH body in DevTools is still to do.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: edit a field of each kind, save, and compare the request body with one from the old inline editor (DevTools). Reload `/protocol` to check the deep link. Approve a meeting, open `/protocol`, and confirm the redirect.
**Dependencies:** Task 3
**Files:**
- `apps/web/app/meetings/[id]/protocol/page.tsx` (new)
- `apps/web/app/meetings/ProtocolEditor.tsx` (new)
- `apps/web/app/meetings/ProtocolSidebar.tsx`
- `apps/web/app/meetings/[id]/page.tsx`
- `packages/ui/src/i18n.tsx`
**Scope:** M

## Task 6: Editor outline with reorder, transcript reference pane, unsaved-changes guard
**Description:**
- **Outline:** a column listing the points. Clicking a point jumps to its card. Up and down buttons reorder points (no drag-and-drop library); task `point` numbers are left to the server, as today.
- **Reference pane:** `TranscriptPanel` with `actions={false}`. Clicking an item's time stamp in the form scrolls and plays it there.
- **Guard:** while there are unsaved changes:
  - `beforeunload` is set;
  - a capture-phase click listener confirms before in-app links are followed;
  - Cancel confirms;
  - a sentinel history entry plus `popstate` confirms on Back.
**Acceptance criteria:**
- [x] Points can be reordered from the outline, and the saved order matches.
- [x] A time stamp in the editor plays that moment in the reference pane.
- [x] With unsaved edits, Header links, Back, Cancel and closing the tab all ask for confirmation. With no edits, none of them do (AC8).
- Done: three columns from `xl`; on smaller screens the outline sits above the form and the reference pane below it. Known limit: the Back guard adds one extra history entry for this page, so after saving, pressing Back twice from the meeting page passes through the editor once more. Chrome and Safari checks are still to do.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: reorder 2 points and save, then check the meeting page. Run each guard path with and without changes, in Chrome and in Safari.
**Dependencies:** Task 5
**Files:**
- `apps/web/app/meetings/ProtocolEditor.tsx`
- `apps/web/app/meetings/[id]/protocol/page.tsx`
- `apps/web/app/meetings/useUnsavedGuard.ts` (new)
- `packages/ui/src/i18n.tsx`
**Scope:** M

### Checkpoint C (after Tasks 5–6)
- [ ] Standard checks are green. AC7, 8 and 9 pass.
- [ ] Human reviews the editor.

## Task 7: `/meetings/new` with the four choice cards
**Description:** Move the upload, record, transcript and invite flows out of `page.tsx` into `new/page.tsx`:
- The tabs become choice cards: Upload / Record / Paste or attach a transcript / Invite the notetaker. The choice is kept in `?source=`.
- The Details form sits below the cards (not shown for invite, as today).
- On success, `router.push('/meetings/<id>')`.
- Errors, the progress bar, Cancel and the Recorder's saved recording behave as today.
- The cards follow the feature flags, and the default source follows `meetingUploadsEnabled`.
**Acceptance criteria:**
- [x] Each of the 4 sources creates a meeting and lands on `/meetings/<newId>` showing its progress (AC3).
- [x] An oversized file, a failed upload and Cancel during an upload behave as today.
- [x] With `meetingUploadsEnabled` or `meetingBotEnabled` off, the matching cards are hidden. Reloading `/meetings/new?source=transcript` keeps that choice (AC12, AC14).
- Done: the cards are a `radiogroup`. The details start from the server's defaults, set once at first render (no effect). With `meetingsEnabled` off, the page redirects to `/meetings`. Verified by typecheck, lint and build; real uploads are still to do.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: paste a short transcript, upload a small audio file, cancel an upload mid-way, and invite with a bad link (expect the error text). Toggle the flags in the API env.
**Dependencies:** Task 1 (and Task 2, for where it lands)
**Files:**
- `apps/web/app/meetings/new/page.tsx` (new)
- `apps/web/app/meetings/meetingView.ts`
- `packages/ui/src/i18n.tsx`
**Scope:** M. The code mostly moves.

## Task 8: `/meetings` as the list only; remove the old code
**Description:** Rewrite `page.tsx` as the list:
- A header with **＋ New meeting** and **Invite the notetaker** (as Q4 decides), each shown only when its flag is on.
- Filter chips: All / Needs attention / Approved. "Needs attention" means a draft with open questions, failed, or awaiting admission / needs help.
- A client-side search over title, source and date.
- A full-width table with title, date, source · language, length and badge. On narrow screens, rows become cards. Each row is a link to `/meetings/[id]`.
- The empty state keeps today's text, plus a **＋ New meeting** button.

Delete `ProtocolPanel.tsx` and all form, poll and selection code from `page.tsx`.
**Acceptance criteria:**
- [x] `/meetings` shows all meetings, newest first, with today's badges. It has no form. Clicking a row opens the meeting (AC1).
- [x] With no meetings, the empty text and **＋ New meeting** are shown (AC2).
- [x] `ProtocolPanel.tsx` is gone and `git grep ProtocolPanel apps/web` is empty (only old `.next` build output matched a plain `grep -r`). The header buttons follow the flags (AC14).
- Done: a draft's badge adds "questions: N" when the server sends `openQuestions`. The list checks again every 5 s while any meeting is still in progress, so its badges stay current. Removed the i18n keys only the old tabs used. Verified by typecheck, lint and build; the narrow-window and empty-state checks are still to do.
**Verification:**
- [ ] Standard checks.
- [ ] Manual: the 3 demo meetings show, and the filters and search narrow them. Check a narrow window (≈ 390 px). Check the empty state, for example with a fresh user.
**Dependencies:** Tasks 2, 3, 4, 5 and 7
**Files:**
- `apps/web/app/meetings/page.tsx`
- `apps/web/app/meetings/ProtocolPanel.tsx` (deleted)
- `apps/web/app/meetings/meetingView.ts` (filters)
- `packages/ui/src/i18n.tsx`
**Scope:** M

## Task 9: (only if Q1 = yes) `title` and `openQuestions` on `MeetingView`
**Description:**
- In the contract, add optional fields: `title: z.string().nullable().optional()` and `openQuestions: z.number().optional()`.
- In `toView`, set `title` from `detailsOf(row).meetingType || null` and `openQuestions` from the stored protocol's open questions.
- In the web app, `titleOf` prefers `title` and falls back to today's value. "Needs attention" counts open questions.
**Acceptance criteria:**
- [x] `GET /api/meetings` returns `title` (the meeting type when set, null otherwise) and `openQuestions`.
- [x] Old clients and older stored rows are unaffected (both fields are optional and additive).
- [x] The list shows the meeting type as the title when it is set. (`titleOf` prefers it; done before Task 2, which the dependencies allow.)
**Verification:**
- [ ] `pnpm test`, with new cases in `apps/api/test/api.test.ts` (meeting type set → title; not set → null).
- [ ] Standard checks.
**Dependencies:** Task 1 (Task 8 to show it)
**Files:**
- `packages/contracts/src/index.ts`
- `apps/api/src/meetings.service.ts`
- `apps/api/test/api.test.ts`
- `apps/web/app/meetings/meetingView.ts`
**Scope:** S

### Checkpoint D (after Tasks 7–9)
- [ ] Standard checks and `pnpm test` are green. AC1, 2, 3 and 14 pass.

## Task 10: Final pass: i18n, flags, the full manual checklist
**Description:** Run AC1–14 from the spec one by one, in `en` and in `bg`. Cover:
- a live or uploading meeting
- print preview
- an edit with a reorder
- the unsaved-changes prompt
- an approved meeting's `/protocol` redirect
- each feature flag turned off

Fix any gaps found. Check that no strings are hard-coded and every key exists in both languages.
**Acceptance criteria:**
- [ ] Every AC in the spec passes, and every success criterion holds. (Covered in code; the manual browser checklist was **not** run, since this headless run had no API or database. See below.)
- [x] typecheck, lint:changed, test and build are green. `smoke` was not run because it needs a running stack.

**Final pass results (2026-12-22):**
- `pnpm test`: 18/18 turbo tasks green, including 85 API tests with the new `title`/`openQuestions` cases.
- `pnpm typecheck`: green. `pnpm --filter @platform/web build` (via turbo): green; routes `/meetings`, `/meetings/new`, `/meetings/[id]`, `/meetings/[id]/protocol`.
- `pnpm lint:changed main`: every web file in this change is clean. The remaining findings are older code in `apps/api/src/meetings.service.ts` (26), `apps/api/test/api.test.ts` (93) and `packages/ui/src/i18n.tsx` (1, in `I18nProvider`), none on lines this change touched. `Recorder.tsx` (unchanged) keeps its 10 older findings.
- HTTP check against the production build: all six meetings URLs return 200, and none contains `role="tablist"`.
- i18n: en and bg each have 260 `meetings.*` keys. `bg` is typed `Record<MessageKey, string>`, so typecheck guarantees completeness.
- **Still to do by a person, in the dev app:** the AC1–14 checklist in en and bg (live or uploading meeting, print preview, edit with a reorder, the unsaved-changes prompt in Chrome and Safari, the approved meeting's `/protocol` redirect, each flag turned off, and a 390 px window).
**Verification:**
- [ ] `pnpm typecheck && pnpm lint:changed && pnpm test && pnpm --filter @platform/web build && pnpm smoke`
- [ ] The manual checklist is recorded in the final report.
**Dependencies:** Tasks 1–9
**Files:** any small fixes, plus `packages/ui/src/i18n.tsx`. **Scope:** S

### Checkpoint: Complete
- [ ] All spec success criteria are met. Ready for human review.

## Review (2026-12-22, commits a9c1ad2..33a587b)
- **Fixed (Required):** moving or removing a point in the editor left the tasks' `point` ("т. N") and numeric question points on the old numbers. Fixed in `protocolEdits.ts` with tests (commit 0b0e086).
- **Assumption:** the fix's tests use Node's built-in `node --test` (no new dependency), wired into `@platform/web`'s `test` script. This is not the Vitest runner that Q3 declined. Revert the `test` script if even that is unwanted.
- **Open (Optional):** the list shows the empty state when the API is unreachable; Cancel/Save push a new history entry (Back returns to the editor); `?t=` is ignored before a protocol exists; the unsaved-changes guard still needs its manual browser check (Task 10).
