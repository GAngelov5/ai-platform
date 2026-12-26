# Todo: Bootcamp (V1)

Plan: `tasks/i-want-to-develop-a-bootcamp-module-in-t-163212/plan.md`. Spec: `specs/i-want-to-develop-a-bootcamp-module-in-t-163212.md`.

**Standard checks for every task** (each "Verification" adds to these):
- `pnpm typecheck`, `pnpm lint:changed` and `pnpm test` pass. Web tasks also pass `pnpm --filter @platform/web build`.
- Read the `ts-lint-rules` skill before editing `.ts` or `.tsx` files.
- Every visible string is in both `en` and `bg` in `packages/ui/src/i18n.tsx`.
- Every new route checks ownership and has a test that another user and an admin get 404.
- Only made-up companies appear in fixtures and tests.

`i18n.tsx` and test files are not counted in a task's scope.

---

## Phase 1: Start

- [x] ### Task 1: API to create, list, rename and delete bootcamps
**Description:** The `bootcamps` table, its repository, service and controller, and the `BOOTCAMP_ENABLED` setting. The table gets all its columns now, so only one migration is needed.
**Acceptance criteria:**
- [x] A signed-in user can create (name and language), list, read, rename and delete their own bootcamps. Another user or an admin gets 404. A save with an old `revision` gets 409.
- [x] Bootcamp is on by default and needs no licence. With `BOOTCAMP_ENABLED=false`, every route answers 404 and the public config says it is off. The Compose file passes the setting through.
- [x] A forced database error leaves no bootcamp text in the log.
**Verification:**
- [x] `pnpm --filter @platform/api test`: new `bootcamp.test.ts` covers the cases above.
- [x] Migration `0013` is made with `db:generate`, applies on PGlite, and adds only this table.
**Dependencies:** None
**Files:**
- `packages/contracts/src/bootcamp.ts` (new), and `index.ts` for the export and the public config
- `packages/database/src/schema.ts`, `repositories.ts`, `drizzle/0013_bootcamps.sql` (generated)
- `packages/security/src/config.ts`, `infra/compose/compose.yaml`, `.env.example`
- `apps/api/src/bootcamp.service.ts`, `controllers/bootcamp.controller.ts` (new)
- Wiring: `app.ts`, `deps.ts`, `errors.ts`, `health.controller.ts`
**Scope:** L. Most files get only a few lines of wiring, and splitting it would leave a table that nothing uses.

- [x] ### Task 2: Bootcamp list, "New bootcamp" and the navigation link
**Description:** `/bootcamp` with the list and the start form, and an empty `/bootcamp/[id]` page with its tabs.
**Acceptance criteria:**
- [x] "Bootcamp" is the first navigation link, and is hidden when the feature is off (AC1, AC17).
- [x] The start form asks for a name and language, and says whether answers stay on the local model or go to an external one. With the fake model it says that drafts, suggestions and the plan need a real one.
- [x] The list shows name, stage reached or "Plan ready", and date. Rename works. Delete asks for confirmation.
**Verification:**
- [x] First Playwright test in `10-bootcamp.spec.ts`: create, see it in the list, rename, delete, and feature off.
- [x] Existing e2e tests still pass with the new link.
**Dependencies:** 1
**Files:** `apps/web/app/bootcamp/page.tsx`, `NewBootcamp.tsx`, `[id]/page.tsx` (new), `Header.tsx`
**Scope:** M

### Checkpoint A
- [x] A bootcamp can be created and deleted in the browser. Existing unit and e2e tests pass.

---

## Phase 2: Interview and map

- [x] ### Task 3: The 27 questions, and saving answers
**Description:** The question list with text in EN and БГ, stage, answer type, method and "Why we ask" note. An answer schema for each type, and `PUT /:id/answers/:questionId`.
**Acceptance criteria:**
- [x] All 27 questions exist in both languages with a method and a note. A test checks that none is missing and that the numbers match the spec.
- [x] An answer can be saved, skipped or marked "I don't know". The wrong type, an unknown question or an old revision is refused, and earlier answers are kept.
- [x] List items have their own ids, and later questions refer to those ids. The largest allowed Bulgarian answer is below 64 KB (tested).
**Verification:**
- [x] Contract tests for each answer type. API tests for save, skip, resume and 409.
**Dependencies:** 1
**Files:** `packages/contracts/src/bootcamp-questions.ts` (new), `bootcamp.ts`, `apps/api/src/bootcamp.service.ts`, `bootcamp.controller.ts`
**Scope:** M

- [x] ### Task 4: Interview screen
**Description:** One question at a time with the stage bar, progress, "Why we ask", Back, Skip and Continue. Includes the text, choice and measure inputs: questions 1–5, 9 and 25–27. Other questions show only Skip until Tasks 6 and 7.
**Acceptance criteria:**
- [x] Continue saves and moves on. Reloading, or opening the bootcamp later, returns to the same question with all answers intact (AC3).
- [x] If saving fails, the typed answer stays on screen with **Try again**. If another tab saved first, the page explains this and offers to load the newer version.
- [x] Works with the keyboard alone. Focus moves to the new question and the progress is announced.
**Verification:**
- [x] Playwright: answer, skip, go back, reload mid-interview, and a two-tab conflict.
**Dependencies:** 2, 3
**Files:** `apps/web/app/bootcamp/useBootcamp.ts`, `Interview.tsx`, `StageBar.tsx`, `inputs/BasicInputs.tsx` (new), `[id]/page.tsx`
**Scope:** M

- [x] ### Task 5: Build the map from answers
**Description:** The pure `buildMap()` function, covering questions 6–8, 10–14, 16–20. The API returns the map with the bootcamp.
**Acceptance criteria:**
- [x] Teams, systems, entities (with fields, stages, record system and responsible team), steps and problems appear with their links, sources and status, without a model call (AC4).
- [x] Renaming an answer item keeps its id and links. Removing it also removes links to it, without an error.
- [x] The same answers always give the same map in the same order.
**Verification:**
- [x] Unit tests using two made-up companies (EN and БГ). Tasks 9–10 and 19 reuse these fixtures.
**Dependencies:** 3
**Files:** `apps/api/src/bootcamp-map.ts`, `apps/api/test/bootcamp-fixtures.ts` (new), `packages/contracts/src/bootcamp.ts`, `apps/api/src/bootcamp.service.ts`
**Scope:** M

- [x] ### Task 6: Inputs for stages 2–3
**Description:** List with numbers (6), chips with own entries (7, 10, 12, 15), grids (8, 11), ordered chips (13) and the sentence builder (14).
**Acceptance criteria:**
- [x] Questions 6–8 and 10–15 can be answered, and reopening them shows the saved answer.
- [x] Later questions offer what was entered earlier. If the earlier question was skipped, the input says so and links to it.
- [x] Items can be reordered with buttons, not only by dragging. Every control has a label.
**Verification:**
- [x] Playwright: complete stages 2–3 and check the map returned by the API.
**Dependencies:** 4, 5
**Files:** `apps/web/app/bootcamp/inputs/ChipsInput.tsx`, `ListInput.tsx`, `GridInput.tsx`, `ConnectionsInput.tsx` (new), `Interview.tsx`
**Scope:** M

- [x] ### Task 7: Inputs for stages 4–5
**Description:** Process step cards (16), picking steps (17–19), problem cards (20), figures (21), results and causes (22–23), and the ranking (24).
**Acceptance criteria:**
- [x] Questions 16–24 can be answered. At most 7 problems can be added, and questions 21–24 show those same problems.
- [x] "How often" accepts per day, week or month. Each figure can be left empty, which is not the same as 0.
- [x] No question shows only Skip any more.
**Verification:**
- [x] Playwright: complete stages 4–5, then reopen question 21 and check its figures.
**Dependencies:** 6
**Files:** `apps/web/app/bootcamp/inputs/StepsInput.tsx`, `StepPicker.tsx`, `ProblemsInput.tsx`, `RankInput.tsx` (new), `Interview.tsx`
**Scope:** M

- [x] ### Task 8: Draw the map beside the interview
**Description:** The SVG map with a pure layout function, item details, and the same content as a list. Read-only for now.
**Acceptance criteria:**
- [x] The map updates after each Continue and shows the number of things and links. On narrow screens it opens with "Show map".
- [x] Selecting an item shows its details, connections and source answers. The list view offers the same with the keyboard.
- [x] 60 items don't overlap, and items keep their column when others are added. Suggested items differ by more than colour.
**Verification:**
- [x] `node --test`: layout with 0, 1 and 60 items and with a circular link.
- [x] Manual: long Bulgarian names, a narrow window and 200% zoom.
**Dependencies:** 5 (7 for the full manual check)
**Files:** `apps/web/app/bootcamp/mapLayout.ts`, `MapView.tsx`, `MapList.tsx`, `ItemDetails.tsx` (new), `[id]/page.tsx`
**Scope:** M

### Checkpoint B
- [x] All 27 questions can be answered in EN and БГ, and the map grows with the answers.
- [ ] Human review: question wording in both languages, interview length and map readability.

---

## Phase 3: Plan

- [x] ### Task 9: Impact and RICE rules
**Description:** One pure module with all the arithmetic, used by the API and the web app.
**Acceptance criteria:**
- [x] It covers hours per month, saving ranges, optional money, RICE and ranking as in the spec's "Impact rules". This includes the 80% cap, 50% confidence without figures, and unranked items after ranked ones.
- [x] Several improvements to one problem never save more than that problem's hours.
- [x] Each result includes the parts of its calculation, so the page and report can show how it was made.
**Verification:**
- [x] Unit tests for missing figures, zero, both caps, shared problems, ties, and per day, week and month.
**Dependencies:** 3
**Files:** `packages/contracts/src/bootcamp-impact.ts`, `packages/contracts/test/bootcamp-impact.test.ts` (new), `index.ts`
**Scope:** S

- [x] ### Task 10: Plan writer (riskiest task)
**Description:** The prompt, parsing and checks that turn answers and map into insights, improvements, a 30/60/90-day outline and a list of unknowns. A small script runs it on the made-up companies with the configured model.
**Acceptance criteria:**
- [x] The result has every part of AC8 in the bootcamp's language. Insights and improvements that refer to something that doesn't exist are dropped. First tests are at most 14 days.
- [x] Amounts of hours, money or percent that aren't in the answers are removed from model text, in EN and БГ.
- [x] The rules for a plan that is too small, and for no problems, work as described in the plan. Answers are passed as data in a delimited block, and instructions inside an answer don't change the output format.
**Verification:**
- [x] Unit tests with malformed, oversized, wrongly referenced and number-inventing model output.
- [ ] (Not done: no real model was available in this run; the script was only checked against a local stub.) Run the script on both companies with a real model. Save the output under `.harness/` (not committed) for Checkpoint C.
**Dependencies:** 5, 9
**Files:** `apps/api/src/bootcamp-plan.ts` (new, separate from `bootcamp-analysis.ts` to keep both readable), `scripts/bootcamp-quality.mjs` (new), `packages/contracts/src/bootcamp.ts`
**Scope:** M

- [x] ### Task 11: Start, store, retry and adjust the plan
**Description:** The background job, the automatic start after question 27, `POST /:id/plan` and `PATCH /:id/plan`.
**Acceptance criteria:**
- [x] Finishing or skipping question 27 starts the plan on the server with no further request. Two requests at once start only one plan (AC7).
- [x] A model that is down, slow, fake or returns something unusable gives a plain-language error and allows a retry. An interrupted job is detected. Answers are never lost (AC12).
- [x] Adjustments are saved without a model call. Changed answers or map edits mark the plan outdated. Writing again replaces the adjustments (AC10–11).
**Verification:**
- [x] API tests with a scripted model for each case, including deleting the bootcamp while its plan is being written.
**Dependencies:** 10
**Files:** `apps/api/src/bootcamp.service.ts`, `bootcamp.controller.ts`, `packages/database/src/repositories.ts`, `apps/api/src/deps.ts`
**Scope:** M

- [x] ### Task 12: Plan page
**Description:** Progress, the plan itself, editable estimates, and the outdated and error states.
**Acceptance criteria:**
- [x] After question 27 the page shows progress and then opens the plan, with every part of AC8 in order. Insights link to their answers or map items.
- [x] Every number shows how it was calculated, and assumptions are labelled. Missing figures show "Not enough data" with a link to the question (AC9).
- [x] Changing hours, reduction, confidence, effort or cost per hour updates the impact and order at once and saves. **Write again** warns that edits will be replaced.
**Verification:**
- [x] Playwright, with Bootcamp answers added to the scripted model in `e2e-server.ts`: the plan opens by itself, a changed estimate reorders the list, and reload keeps it. Also the outdated, failed and retry states.
**Dependencies:** 7, 11
**Files:** `apps/web/app/bootcamp/PlanView.tsx`, `ImprovementCard.tsx`, `PlanStatus.tsx` (new), `[id]/page.tsx`, `apps/api/test/e2e-server.ts`
**Scope:** M

### Checkpoint C
- [x] The path from "New bootcamp" to a finished plan works without instructions or an extra click.
- [ ] **Human review of one EN and one БГ plan from a real model.** Every insight is supported by its linked answers, and no number is unexplained. Adjust Task 10 before Phase 4 if not.

---

## Phase 4: Map editing

- [x] ### Task 13: Map edits in the API
**Description:** `PUT /:id/map` takes one edit: add, rename, merge, connect, disconnect, delete or confirm. `buildMap()` applies the stored edits.
**Acceptance criteria:**
- [x] Each edit works and is still there after the related answer changes.
- [x] Merging combines fields, stages, links and sources, and leaves no duplicate or self-link.
- [x] Edits to unknown items are refused, an old revision gets 409, and the size of the map is limited.
**Verification:**
- [x] Unit tests for each edit and for edit-then-change-answer. API tests for refusal and 409.
**Dependencies:** 5
**Files:** `apps/api/src/bootcamp-map.ts`, `bootcamp.service.ts`, `bootcamp.controller.ts`, `packages/contracts/src/bootcamp.ts`
**Scope:** M

- [x] ### Task 14: Map editing on screen
**Description:** Editing from the item details and the list, on the Map tab and beside the interview.
**Acceptance criteria:**
- [x] Items can be added, renamed, merged, connected and deleted, with the mouse or the keyboard alone (AC6).
- [x] Deleting an item that has connections says what else will disappear.
- [x] If there is already a plan, it becomes outdated after an edit.
**Verification:**
- [x] Playwright: keyboard-only test covering every edit, then reload.
**Dependencies:** 8, 12, 13
**Files:** `apps/web/app/bootcamp/ItemEditor.tsx` (new), `ItemDetails.tsx`, `MapList.tsx`, `useBootcamp.ts`
**Scope:** M

### Checkpoint D
- [x] The map can be edited with the keyboard alone, and edits survive changed answers.

---

## Phase 5: Follow-ups and suggestions

- [x] ### Task 15: Follow-up questions and suggestions in the API
**Description:** `POST /:id/stages/:stage/analysis` runs a background job that proposes up to 2 follow-up questions and the items found in free text.
**Acceptance criteria:**
- [x] Follow-ups can be answered or skipped like other questions and are used by the plan. Suggestions appear on the map as "Suggested", with the answer they came from. Wrong references are dropped, and so are items already on the map.
- [x] Two stages can be analysed at once without losing either result, and a finishing job never causes a 409.
- [x] After question 27 the plan waits for stage 6 follow-ups, then starts by itself. If the analysis fails, the plan starts anyway.
**Verification:**
- [x] Parser unit tests. API tests for overlapping stages, model failure and the stage 6 sequence.
**Dependencies:** 11, 13
**Files:** `apps/api/src/bootcamp-analysis.ts` (new), `bootcamp.service.ts`, `bootcamp.controller.ts`, `bootcamp-map.ts`, `packages/database/src/repositories.ts`
**Scope:** M

- [x] ### Task 16: End-of-stage screen
**Description:** A short step after each stage with its follow-ups and suggestions.
**Acceptance criteria:**
- [x] Follow-ups are marked "Follow-up" and don't change "Question N of 27". Each suggestion shows its source, with **Keep**, **Edit** and **Remove** (AC5).
- [x] **Continue** works while the model is still running or after it fails. Results that arrive later mark the stage, which can be reopened.
- [x] After stage 6 the page shows that answers are being checked, then goes to the plan by itself.
**Verification:**
- [x] Playwright: keep, edit and remove a suggestion, answer a follow-up, and finish an interview with a failing model.
**Dependencies:** 14, 15
**Files:** `apps/web/app/bootcamp/StageReview.tsx` (new), `Interview.tsx`, `StageBar.tsx`, `useBootcamp.ts`
**Scope:** M

### Checkpoint E
- [x] With the model off, the interview reaches the end and no answer is lost.

---

## Phase 6: Preparation and export

- [x] ### Task 17: Draft answers from notes in the API
**Description:** `POST /:id/preparation` takes notes as plain text and drafts answers for stages 1–4 in the background.
**Acceptance criteria:**
- [x] 50,000 Bulgarian characters are accepted. More are refused with a clear message.
- [x] Each draft has a quote that is in the notes, ignoring spacing. Others are dropped. No drafts are made for stages 5–6.
- [x] Drafts never replace an answer. Until confirmed they are "Suggested" on the map and "unconfirmed" in the plan (AC2).
**Verification:**
- [x] Unit tests for quotes, stages and size. API tests for preparing while the interview is in progress, preparing again, and model failure.
**Dependencies:** 11, 15
**Files:** `apps/api/src/bootcamp-analysis.ts`, `bootcamp.service.ts`, `bootcamp.controller.ts`, `bootcamp-map.ts`, `bootcamp-plan.ts`
**Scope:** M

- [x] ### Task 18: Preparation screen, and drafts in the interview
**Description:** The Preparation tab, and how a draft appears in its question.
**Acceptance criteria:**
- [x] Notes can be pasted, with a character count, and the step can be skipped. A new bootcamp opens here.
- [x] A drafted question shows "Draft: check with the client" and its quote, and can be confirmed, changed or cleared.
- [x] A failure explains what happened, keeps the notes and lets the interview start.
**Verification:**
- [x] Playwright: paste notes, confirm one draft, change one and clear one, then check the map.
**Dependencies:** 16, 17
**Files:** `apps/web/app/bootcamp/Preparation.tsx`, `DraftNote.tsx` (new), `Interview.tsx`, `apps/web/lib/api.ts` (sending plain text)
**Scope:** M

- [x] ### Task 19: Markdown report and `bootcamp-map@1` export
**Description:** `GET /:id/report.md`, `GET /:id/map.json` and their download buttons.
**Acceptance criteria:**
- [x] The report contains the map, problems and plan in the bootcamp's language, with the same numbers and order as the page. Text typed by users can't break its formatting.
- [x] The JSON validates against `bootcamp-map@1`. It contains every entity, field, stage and link on the map, with source questions and whether a person confirmed each item (AC14).
- [x] Without a plan, the map can still be exported, and the report says that the plan isn't written yet.
**Verification:**
- [x] Unit tests on both fixture companies. One API test for each download, checking file name and type.
**Dependencies:** 12, 13
**Files:** `apps/api/src/bootcamp-report.ts` (new), `bootcamp-map.ts`, `bootcamp.controller.ts`, `packages/contracts/src/bootcamp.ts`, `apps/web/app/bootcamp/[id]/page.tsx`
**Scope:** M

### Checkpoint F
- [x] The consultant's path works from start to end: notes, confirming drafts, interview, plan, report.

---

## Phase 7: Finish

- [x] ### Task 20: Full check, ADR and quality runs
**Description:** Close the gaps between the tasks and record the decisions.
**Acceptance criteria:**
- [x] One Playwright test goes from notes to report in EN, and one goes through every screen in БГ. An accessibility check covers labels, focus, contrast and 200% zoom.
- [x] A privacy test puts a marker in every free-text field and finds it in no log or audit record, including after model and database errors. Deleting removes the row.
- [x] ADR 0018 records the decisions and the export format. A table at the end of this file maps AC1–17 to a test or a manual check.
**Verification:**
- [ ] (All pass except `pnpm lint:changed main`: the new code has no findings, but older ones remain in shared files this branch touches, such as `config.ts` and `e2e-server.ts`.) `pnpm typecheck`, `pnpm lint:changed main`, `pnpm test`, `pnpm build` and `pnpm --filter @platform/web e2e` all pass.
- [ ] (Not done: no real model was available in this run. The script now covers preparation and follow-ups, and was only checked against a local stub.) Quality runs repeated on both made-up companies with a real model, now with preparation and follow-ups. Results recorded in the ADR.
**Dependencies:** 1–19
**Files:** `apps/web/e2e/10-bootcamp.spec.ts`, `apps/api/test/bootcamp.test.ts`, `docs/adr/0018-bootcamp.md` (new), and fixes where needed
**Scope:** M

### Complete
- [ ] (Open: the human reviews at Checkpoints B and C, and the quality runs with a real model.) Every success criterion in the spec is met. Ready for review.

## Acceptance criteria and their checks

E2E files are in `apps/web/e2e/`, API tests in `apps/api/test/`, rules in `packages/contracts/test/`. All tests use a scripted model.

| AC | Automated checks | Still to check by hand |
|---|---|---|
| 1 Start | `10-bootcamp` "the list": first link, name, where answers are processed; `15-bootcamp-whole`: language | |
| 2 Preparation | `14-bootcamp-preparation`; `bootcamp-drafts.test.ts` | Quality of drafts from a real model |
| 3 Interview | `10-bootcamp` "the interview" and "stages 2 to 5"; `bootcamp-answers.test.ts` | Wording and length with a real person |
| 4 Live map | `10-bootcamp` "the map"; `bootcamp-map.test.ts` | |
| 5 Suggestions | `13-bootcamp-review`; `bootcamp-analysis.test.ts` | Quality with a real model |
| 6 Edit the map | `12-bootcamp-map` (keyboard and mouse); `bootcamp-map-edits.test.ts` | |
| 7 Plan starts by itself | `11-bootcamp-plan`, `13-bootcamp-review` (last stage); `bootcamp-plan-job.test.ts` | |
| 8 Plan contents | `11-bootcamp-plan`; `bootcamp-plan.test.ts` | Review one EN and one БГ plan from a real model |
| 9 Honest impact | `bootcamp-impact.test.ts`, `bootcamp-amounts.test.ts`; `11-bootcamp-plan` | |
| 10 Adjustable | `11-bootcamp-plan`; `bootcamp-impact.test.ts`, `bootcamp-plan-job.test.ts` | |
| 11 Outdated | `11-bootcamp-plan`, `12-bootcamp-map`; `bootcamp-plan-job.test.ts` | |
| 12 Model failure | "(AC12)" tests in `11`, `13` and `14`; job errors in the plan, analysis and drafts tests | |
| 13 Report | `15-bootcamp-whole` (download, same order as the page); `bootcamp-report.test.ts` | |
| 14 Export | `15-bootcamp-whole` (download against the schema); `bootcamp-report.test.ts` | |
| 15 Privacy | `bootcamp-privacy.test.ts`; 404 for others in `bootcamp.test.ts` and each feature's tests | |
| 16 Languages | `15-bootcamp-whole`: no English left on any screen, nor in the report | БГ wording by a native reader |
| 17 Always included | `10-bootcamp` "turned off"; `bootcamp.test.ts` "turning Bootcamp off" | |

