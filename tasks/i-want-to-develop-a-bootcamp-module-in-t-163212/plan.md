## Summary
- **Approach:** build Bootcamp the way Meetings is built (one table, one service, background model jobs, polling pages). The interview comes first, then the map, then the plan. Editing, follow-ups, preparation and exports are added to that working core.
- **Tasks:** 20 tasks in 7 phases, with a checkpoint after each phase. Checkpoint C is a human review of real plans before the rest is built.
- **Touches:** `packages/contracts`, `packages/database` (migration `0013`), `packages/security`, `apps/api`, `apps/web/app/bootcamp/**`, `Header.tsx`, `i18n.tsx`, the Compose file and ADR 0018. No new dependencies.
- **Riskiest task:** Task 10, the plan writer. Its insights must be supported by the answers and it must not invent numbers. Only a run against a real model can show that.

# Implementation Plan: Bootcamp (V1)

Source spec: `specs/i-want-to-develop-a-bootcamp-module-in-t-163212.md`. "AC" means its acceptance criteria.

## What the code looks like today
- **Closest pattern: Meetings.** `meetings.service.ts` claims a job in one SQL statement, runs it in the background, marks it failed when it has been pending too long, and writes audit records without content. `useMeeting.ts` polls. Bootcamp copies these patterns and does not change Meetings.
- **Model:** `ModelGateway.generate()` returns plain text and has no JSON mode. `meeting-protocol.ts` shows how to extract and parse JSON from it.
- **Web tests:** the web package runs `node --test` on pure modules, and Playwright against `apps/api/test/e2e-server.ts` with a scripted model.

Four facts that affect the design:

| Fact | Consequence |
|---|---|
| JSON request bodies are limited to 64 KB (`app.ts`). 50,000 Bulgarian characters are about 100 KB. | Notes are sent as plain text, like meeting transcripts. Answers have size limits that keep them below 64 KB. Map edits are sent one at a time. |
| The error filter logs `err.message` for unexpected errors. Drizzle 0.45 is expected to put query parameters in that message, which would write answers to the log. | Bootcamp database errors are replaced with an error that has no parameters. Task 1 tests this with a forced failure. |
| The web app can't import from `apps/api`. | The question list goes in `packages/contracts`, not `apps/api/src` as the spec's file list says. |
| Compose passes only the variables it lists. | `BOOTCAMP_ENABLED` must be added to `infra/compose/compose.yaml`, or setting it to `false` would do nothing there. |

## Architecture decisions

**Stable ids in answers.** Every team, tool, thing, step and problem gets an id when it is typed. Later questions refer to the id, not the name. Correcting "Custmer" to "Customer" in question 10 therefore keeps its fields, links and map edits.

**The map is calculated, not stored.** `buildMap(answers, drafts, suggestions, edits)` is a pure function. The `map` column stores only the person's edits: add, rename, merge, connect, delete, confirm. Changing an answer updates the map without losing those edits. `PUT /:id/map` takes one edit at a time.

**Jobs never overwrite a person's work.**
- `revision` counts only what a person saves. A save based on an old revision gets 409.
- Jobs write to their own columns and don't change `revision`, so a finishing job can't cause a 409.
- Preparation drafts are stored beside the notes. A draft becomes an answer only when a person confirms it.
- A job counts as interrupted after twice `MODEL_TIMEOUT_MS` plus a minute. The fixed 10 minutes used by Meetings is shorter than the longest allowed timeout.

**The server starts the plan.** After question 27 the server runs the stage 6 follow-up check. It starts the plan when there are no follow-ups left, or when the check fails. Closing the browser doesn't stop this.

**An outdated plan is detected by comparison.** The plan stores a hash of the answers and map edits it was written from. If the current hash differs, the plan is outdated. Moving between questions or adjusting estimates doesn't count.

**Numbers in the plan.**
- The model returns text, references and the allowed assumptions (reduction range, Impact, Confidence, Effort, test length in days). Code calculates everything else.
- Model text is checked too. An amount of hours, money or percent that isn't in the answers is removed: an insight is dropped, and an improvement loses that sentence.
- "How often" can be entered per day, week or month. It is converted with 21 working days or 52 ÷ 12 weeks, and the conversion is shown in the calculation.

**A plan that comes out too small.** If fewer than 3 insights or 3 improvements survive the checks, the model is asked once more. After that, a plan with at least one improvement is shown with a note that there wasn't enough information. With none, the plan fails with **Try again**. If no problems were given at all, the model isn't called and the plan names the questions to answer.

**Follow-ups don't block the interview.** The end of each stage shows follow-ups and suggestions as they arrive, and **Continue** always works. If they arrive later, the stage gets a marker and can be reopened.

**Languages.** Core questions and buttons follow the interface language. Model-written text and the report use the language chosen at the start.

## Dependency graph
```
T1 API: create, list, delete ── T2 web: list and start
  └─ T3 questions + saving answers ── T4 interview screen
       ├─ T5 answers → map ── T6 inputs, stages 2–3 ── T7 inputs, stages 4–5
       │    ├─ T8 map drawing and list
       │    ├─ T9 impact rules ── T10 plan writer ── T11 plan job ── T12 plan page
       │    └─ T13 map edits (API) ── T14 map editing (web)
       ├─ T15 follow-ups and suggestions (API; needs T11, T13) ── T16 end-of-stage screen (needs T14)
       ├─ T17 preparation (API) ── T18 preparation (web)
       └─ T19 report and JSON export (needs T11, T13)
T20 full check, ADR, quality runs (needs all)
```

## Task list
Details, acceptance criteria and checks are in `todo.md`, next to this file.

### Phase 1: Start
- [x] Task 1: API to create, list, rename and delete bootcamps, with the on/off setting
- [x] Task 2: Bootcamp list, "New bootcamp" and the navigation link

**Checkpoint A:** a bootcamp can be created and deleted in the browser. Other users get 404. Existing tests pass.

### Phase 2: Interview and map
- [x] Task 3: The 27 questions, and saving answers
- [x] Task 4: Interview screen, with the text, choice and measure questions
- [x] Task 5: Build the map from answers
- [x] Task 6: Inputs for stages 2–3 (teams, tools, things, connections)
- [x] Task 7: Inputs for stages 4–5 (process steps, problems)
- [x] Task 8: Draw the map beside the interview, with a list view

**Checkpoint B:** all 27 questions can be answered in EN and БГ, and the map grows as they are. Human review of the interview and the map.

### Phase 3: Plan
- [x] Task 9: Impact and RICE rules
- [x] Task 10: Plan writer: prompt, parsing and checks
- [ ] Task 11: Start, store, retry and adjust the plan
- [ ] Task 12: Plan page

**Checkpoint C:** the plan starts by itself after question 27. **Human review of one EN and one БГ plan from a real model before Phase 4.**

### Phase 4: Map editing
- [ ] Task 13: Map edits in the API
- [ ] Task 14: Map editing on screen

**Checkpoint D:** the map can be edited with the keyboard alone, and edits survive changed answers.

### Phase 5: Follow-ups and suggestions
- [ ] Task 15: Follow-up questions and suggestions in the API
- [ ] Task 16: End-of-stage screen

**Checkpoint E:** with the model off, the interview still reaches the end without lost answers.

### Phase 6: Preparation and export
- [ ] Task 17: Draft answers from notes in the API
- [ ] Task 18: Preparation screen, and drafts in the interview
- [ ] Task 19: Markdown report and `bootcamp-map@1` export

**Checkpoint F:** the consultant's full path works: notes, confirming drafts, interview, plan, report.

### Phase 7: Finish
- [ ] Task 20: Full end-to-end run, БГ, accessibility, ADR 0018 and quality runs

**Complete:** AC1–17 each have a passing test or a recorded manual check. Typecheck, lint:changed, test and build pass.

## Risks and mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Plan is generic, or its insights aren't supported by the answers | High | Task 10 comes before the extras. References are checked in code. Checkpoint C is a human review with a real model. |
| An invented number appears in plan text | High | Code does the arithmetic and removes unsupported amounts from model text. Tests use bad model output in both languages. |
| Answers or notes reach the logs through an error message | High | Database errors lose their parameters. A test puts a marker in every field and searches logs and audit records for it. |
| A small local model returns broken JSON or is slow | Med | Tolerant parsing, one retry for the plan, and an interview that never waits for the model. |
| The map becomes unreadable with 40 or more items | Med | Fixed columns by kind, link labels only on the selected item, and the list view. Task 8 is tested with 60 items. |
| 27 questions feel long | Med | Skip and "I don't know" are on every question, and progress is saved. Reviewed at Checkpoint B. |
| A parallel run also creates migration `0013` | Med | Whichever branch merges second generates its migration again. Check `main` before merging. |
| Bulgarian question wording sounds translated | Low | Written as natural Bulgarian and read by a person at Checkpoint B. |

## Parallel work
- After Task 5, three tracks can run side by side: Tasks 6–8, Tasks 9–10 and Task 13.
- Tasks 17–18 need only Tasks 3–5, so they can move earlier.
- Run Tasks 11, 13, 15 and 17 one after another: they all change `bootcamp.service.ts`.
- Most web tasks add to `i18n.tsx`. Keep Bootcamp keys in one block per language.

## Open questions
1. Which real model should be used for Checkpoint C? `render.yaml` names `gemini-3.5-flash-lite`. The runs use made-up companies only, but an API key or a local model must be available. Tasks 1–9 can start without this.
