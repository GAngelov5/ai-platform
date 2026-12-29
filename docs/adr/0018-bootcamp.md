# ADR 0018 — Bootcamp: from an interview to a business map and a plan

Status: accepted · Date: 2026-12-26

## Question

A consultant or an owner should get from "tell me about your business" to a
map of it and a ranked improvement plan in one sitting. How do we use a
model for that without it inventing facts or numbers, losing answers when
it is down, or leaking what a client said?

The full requirements are in
`specs/i-want-to-develop-a-bootcamp-module-in-t-163212.md`.

## Decisions

### 1. One row per bootcamp, private to its creator

- Everything is in one table, `bootcamps` (migration 0013): notes, drafts,
  answers, follow-ups, map edits and the plan are JSON columns. They are
  read through zod, never trusted as stored.
- Every query filters by tenant and creator. Anyone else, admins included,
  gets 404. Deleting the row deletes everything.
- Changes go through `repos.bootcamps.change(...)`, a read-modify-write
  that locks the row.
- `revision` counts what people save. A save with an old revision gets 409
  `bootcamp_conflict`. Background jobs don't raise it, so a finished job
  never causes a conflict for the person typing.
- A browser tab bases its saves on the revision it loaded or saved last.
  What it sees while a job runs changes neither that nor the question it
  shows, so another tab's save leads to a conflict message and is never
  overwritten.
- Estimates are saved with the plan's `writtenAt`. If the plan was written
  again since, they get the same 409, so they can't land on other
  improvements.
- Bootcamp content isn't added to the searchable knowledge base.

### 2. The map is calculated, not stored

- The map is built from the answers at every read
  (`apps/api/src/bootcamp-map.ts`). Only people's edits are stored, and
  they are applied on top in order. So a changed answer updates the map,
  and the edits stay.
- An item's id comes from the id of the answer's part
  (`team:<id>`), so renaming doesn't break its connections.
- The model's suggestions and drafts are on the map as "suggested" until a
  person keeps, edits or removes them.
- Limits: 300 items, 1,000 connections and 1,000 edits.

### 3. The model writes words; code calculates

- The model gives texts, references and a few allowed assumptions: the
  range of the reduction, impact, confidence, effort and the length of the
  first test. Hours, money, scores and the order are calculated
  (`packages/contracts/src/bootcamp-impact.ts`), by the same code for the
  page and the report.
- The model's text is checked as well:
  - an insight that refers to something that isn't there is dropped;
  - an amount of time, money or percent that nobody gave is removed, with
    the insight or sentence it is in;
  - a draft must quote the notes word for word, ignoring spacing, case and
    quotation marks. Numbers that aren't in the notes are dropped;
  - suggestions and follow-up questions with wrong references, or already
    known, are dropped.
- If too little is left of a plan, the model is asked once more. A plan
  with at least one improvement is then shown with a note that it is short.
- Notes and answers are sent to the model as marked data that can't close
  its own block, never as instructions.

**The rules for numbers**

| What | Rule |
|---|---|
| Times a month | per day × 21, per week × 52 ÷ 12, per month × 1 |
| Hours lost a month | times a month × minutes × people ÷ 60 |
| Saving | hours lost × reduction range. All improvements of one problem together never count for more than its hours |
| Score (RICE) | reach in a quarter (3 months) × impact × confidence ÷ effort in person-weeks |
| Caps | a reduction is at most 80%; confidence is at most 50% while figures are missing; effort is at least half a person-week |
| Missing figures | "Not enough data" and a link to question 21, which lists every problem the plan counts, also those added on the map. Never a zero |
| Typed numbers | a separator before exactly three digits means thousands (1,200 and 1.200 are 1200). The page says how it read such a number, and says so when the text is not a number |
| Money | €, only when the person enters the cost of an hour |

### 4. Background jobs that can't lose anything

- Drafts, the review of a stage and the plan are jobs in the API process,
  and their state is in the row. The page asks every 2 seconds while one
  is running.
- A job saves its result only if it is still the current one.
- A job cut off by a restart is reported as `interrupted` after twice the
  model timeout plus a minute. The person can then try again.
- Failures have six reasons: `fake_model`, `timeout`, `unavailable`,
  `unusable`, `interrupted` and `busy`. The development fake model is never
  asked.
- Each kind of job runs once at a time in a bootcamp; new notes are refused
  while the earlier ones are read. At most 8 jobs of one person ask the
  model at once, as many as one bootcamp has. A job over that fails as
  `busy`, and the person can try again. The count is per API process.
- The interview never waits for a job, except that the last stage is
  reviewed before the plan. The plan starts by itself when that review
  leaves nothing to answer, or fails.
- A plan that can't be rewritten leaves the old one in place. A plan is
  "outdated" when the hash of the answers and map edits has changed.

### 5. Nothing typed gets into logs or audit records

- Audit records hold the action, the id, the model's name, the duration
  and the kind of failure.
- PostgreSQL errors carry the refused row, so every Bootcamp query turns
  them into `BootcampStorageError`, without a cause and without values.
- Model errors are logged by kind, not by message.

### 6. On by default

`BOOTCAMP_ENABLED` is `true` unless set otherwise, and there is no licence
check. With `false` the link disappears and every route answers 404.

## The export: `bootcamp-map@1`

`GET /api/bootcamps/:id/map.json`, for the later ontology module. The
schema is `BootcampMapExportSchema`
(`packages/contracts/src/bootcamp-export.ts`), which also refuses links to
items that aren't in the file.

- **Top level:** the format, the bootcamp's name and language, the time of
  the export, then `entities`, `teams`, `systems`, `steps`, `problems` and
  `links`.
- **Every item:** `id`, `name`, `status`, `confirmed`, `sources` (the
  questions it came from) and `mergedFrom`. `confirmed` is false for what
  the model suggested and nobody checked.
- **Entities** also have their fields and stages, `recordSystemId` (where
  the record is kept), `responsibleTeamId` and `hasDuplicates`.
- **Links** have a kind, both ends, a verb, and one or many at each end.
- A change that breaks a reader gets a new version, `bootcamp-map@2`.

`GET /api/bootcamps/:id/report.md` is the report for people. Typed text is
escaped, so it can't add headings, lists or HTML.

## Assumptions made while building

- Money is in euro.
- Skip on a question that already has an answer goes on and keeps the
  answer. "I don't know" replaces it.
- The model may suggest items, but not connections.
- Drafts are made for stages 1 to 4 only. Problems and figures come from
  the client.
- Questions and buttons follow the interface language. What the model
  writes, and the report, use the language chosen at the start.

## Evidence

- `apps/api/test/bootcamp-privacy.test.ts` puts a marker in every free-text
  field and in the model's answers. It is in no log line or audit record,
  also when requests are refused, the model fails or the database refuses
  the row.
- `apps/api/test/bootcamp-*.test.ts` cover the map, its edits, amounts,
  drafts, reviews, plan, jobs, report and export, for a made-up bakery in
  English and a made-up furniture maker in Bulgarian.
- `apps/web/e2e/15-bootcamp-whole.spec.ts` goes from notes to the
  downloaded report in English, and through every screen in Bulgarian. On
  each screen it checks labels, contrast and 200% zoom, and on the main
  ones that the keyboard focus can be seen.
- The end of `tasks/i-want-to-develop-a-bootcamp-module-in-t-163212/todo.md`
  has a table from each acceptance criterion to its tests.

## Not verified yet

- **The quality of what a real model writes.** No real model was available
  while building, so the quality runs were not done. All tests use scripted
  answers. Before clients use it, run `scripts/bootcamp-quality.mjs` and
  read its output for both companies: drafts, follow-ups, insights and
  improvements.
- **The wording of the 27 questions**, in both languages, and the length
  of the interview, with a real person.
- **A screen reader.** Names and focus are checked automatically, but
  nobody has listened to the pages.

## Limits and follow-ups

- Jobs run in the API process. A restart cuts them off, and the person
  starts them again.
- One person answers each bootcamp; there is no sharing.
- Not built: importing the export into the ontology module.
