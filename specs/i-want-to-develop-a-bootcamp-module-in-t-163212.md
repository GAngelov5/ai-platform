## Summary
- **Goal:** **Bootcamp**, the entry feature for understanding a client's business: a guided interview that draws a live map of its entities and problems, then writes a ranked improvement plan as soon as the last question is answered.
- **Questions:** each comes from an established business-analysis method (Business Model Canvas, domain modelling, SIPOC, SPIN). The user sees plain questions first; the method is in a small note.
- **In scope:** optional preparation from notes, 27 core questions in 6 stages, model follow-ups, an editable map, the plan with impact ranges, Markdown report, JSON export for the later ontology module, EN and БГ.
- **Out of scope:** the ontology module itself, several people answering one bootcamp, reading documents or connected systems, carrying out the plan.
- **Riskiest part:** impact numbers that look precise but are invented. Code does all the arithmetic from the user's own figures; the model may only propose labelled, editable assumptions.

# Spec: Bootcamp — V1

Status: proposed

## Objective

The platform answers questions from a company's documents, but it has no picture of the company itself: what it works with, how work moves, and what goes wrong. Bootcamp collects that picture by asking, and turns it into a plan.

**User:** one person per bootcamp. Usually a consultant who prepares beforehand and then runs the interview with the client, or the client's owner or manager alone. Neither needs to know product methods or ontologies, so the screens say "things you work with", never "ontology entity".

**How it fits the way the work is done:** the analyst writes down what is already known (preparation), the client confirms it and shares the pain points (interview), and the app writes the plan.

**Result of one bootcamp:**

1. **Business map**: entities, teams, systems, process steps and problems, and how they are connected.
2. **Problems and insights**: the common problems, what each costs in hours, and patterns across them.
3. **Plan**: ranked improvements, each with its expected impact, effort and a first test.

### Where the questions come from

| Method | What it is for | Used in |
|---|---|---|
| Business Model Canvas (Osterwalder) | How a company creates value and earns money | Stages 1–2 |
| Domain modelling (as in Domain-Driven Design) | Finding the business entities: their data, stages and relationships | Stage 3 |
| SIPOC and value stream mapping (Six Sigma, Lean) | Describing a process from start to customer; finding delays and repeated work | Stage 4 |
| SPIN (Rackham): Situation, Problem, Implication, Need-payoff | Getting from "what goes wrong" to what it costs and what solving it is worth | Stages 5–6 |
| Opportunity Solution Tree (Torres) and RICE | Linking goal → problems → solutions → tests, and ranking them | The plan |

Each question has a small "Why we ask" note that explains its purpose and names the method.

### The questions

The core questions are fixed in code, in both languages. Each can be skipped or answered "I don't know".

| Stage | Core questions | Answer type | Method |
|---|---|---|---|
| **1. Business and goal** | 1. What do you sell, and to whom? | text | Canvas |
| | 2. How do customers find you and buy from you? | chips + text | Canvas |
| | 3. What brings in the most money, and what costs the most? | text | Canvas |
| | 4. Which one result do you most want to improve in the next 12 months? | single choice + text | Solution Tree |
| | 5. How do you measure it: where is it now, and where should it be? | measure, now, target | Solution Tree |
| **2. People and tools** | 6. Which teams do you have, and how many people are in each? | list with numbers | Canvas |
| | 7. Which tools do you work in? (ERP, CRM, spreadsheets, email, paper …) | chips + own | Canvas |
| | 8. Which team uses which tool? | grid | Canvas |
| | 9. Who decides when something goes wrong? | text | SPIN: situation |
| **3. Things you work with** | 10. What do you keep records of? (customers, orders, products, invoices …) | chips + own | Domain modelling |
| | 11. For the most important ones (up to 8): where is the record kept, and who keeps it correct? | grid | Domain modelling |
| | 12. What do you write down about each one? (for an order: number, date, amount …) | chips + own, per thing | Domain modelling |
| | 13. Which stages does each one go through? (order: new → confirmed → delivered) | ordered chips, per thing | Domain modelling |
| | 14. How are they connected? ("One Customer *places* many Orders") | sentence builder | Domain modelling |
| | 15. Which of them have duplicates, or different names in different places? | multi-select + text | Domain modelling |
| **4. How work flows** | 16. Take your most important process. What starts it, what are its steps, and who receives the result? | ordered cards: step, team, thing | SIPOC |
| | 17. Where does the work wait longest? | pick a step | Value stream |
| | 18. Where is the same information typed in twice? | pick steps | Value stream |
| | 19. Which steps need someone's approval? | pick steps + who | Value stream |
| **5. Problems** | 20. Think of the last few times something went wrong or took too long. What happened? | up to 7 problem cards | SPIN: problem |
| | 21. For each: how often, how much time is lost each time, for how many people? | numbers per card | SPIN: implication |
| | 22. What does it lead to? (lost orders, unhappy customers, overtime …) | chips + text per card | SPIN: implication |
| | 23. Why does it happen, and what have you already tried? | text per card | SPIN: problem |
| | 24. Which three hurt the most? | ranking | SPIN: implication |
| **6. Room for change** | 25. What can't change? (budget, rules, systems) | chips + text | SPIN: situation |
| | 26. Who would lead improvements, and how many hours a week do they have? | text + number | SPIN: situation |
| | 27. If your biggest problem were solved in 90 days, what would be different? | text | SPIN: need-payoff |

**Follow-ups:** after each stage the model may add up to 2 questions where an answer was vague or contradicts another. They are marked "Follow-up" and can be skipped.

**Preparation (optional):** before the interview, the analyst can paste what is already known, such as website text or notes from a call. The model drafts answers for stages 1–4 only. Problems and figures always come from the client.

### Screens

```
/bootcamp        list: name, stage reached or "Plan ready", date, [＋ New bootcamp]
/bootcamp/[id]   Preparation | Interview | Map | Plan

┌ 1 Business ─ 2 People ─ ●3 Things ─ 4 Work ─ 5 Problems ─ 6 Change ┐
│ Question 14 of 27                 │  Your business so far          │
│ How are they connected?           │     (Customer)──places──(Order)│
│ [One ▾ Customer] [places]         │         │                 │    │
│ [many ▾ Orders]  ＋ Add another   │      (CRM)             (ERP)   │
│ Why we ask ▸                      │                                │
│ [Back] [Skip]          [Continue] │  9 things · 7 links            │
└───────────────────────────────────┴────────────────────────────────┘
```

On narrow screens the map sits behind a "Show map" button.

### Acceptance criteria

1. **Start.** Signed-in users see "Bootcamp" as the first navigation link. Starting one asks for a name and language, and says where answers are processed: on the local model, or by an external model (`MODEL_MODE=hybrid`).
2. **Preparation.** Pasted notes (up to 50,000 characters) become draft answers for stages 1–4. Each is marked "Draft: check with the client" and quotes the part of the notes it came from. In the interview a draft is confirmed, changed or cleared. Unconfirmed drafts are never shown as facts: the map marks them "Suggested" and the plan lists them as unconfirmed. The step can be skipped.
3. **Interview.** One question at a time, with progress, Back, Skip and Continue. Continue saves. Reloading or returning later opens the same question with every earlier answer intact.
4. **Live map from answers.** Structured answers (questions 6–8, 10–14, 16, 20) appear on the map immediately, without a model call.
5. **Suggestions from text.** At the end of a stage, the model proposes items it found in free text. Each shows the answer it came from, with **Keep**, **Edit** and **Remove**. Unreviewed ones stay on the map marked "Suggested".
6. **Edit the map.** Selecting an item shows its details, connections and source answers. The user can add, rename, merge, connect and delete items. The same content is available as a list that works fully by keyboard.
7. **Plan starts by itself.** Finishing or skipping question 27 and its follow-ups starts writing the plan with no further click. The page shows progress and then opens the plan.
8. **Plan contents.** In this order:
   - the goal, now and target
   - 3–7 insights, each linked to the answers or map items behind it
   - problems ranked by hours lost per month
   - 3–10 improvements in RICE order, each with the problem it solves, what changes, impact, effort, main risk and a first test of at most two weeks
   - a 30/60/90-day outline
   - what is still unknown because of skipped questions or unconfirmed drafts
9. **Honest impact.** Every number shows how it was calculated (rules below). Where the figures are missing, the plan says "Not enough data" and names the question to answer.
10. **Adjustable.** Changing hours, expected reduction, confidence or effort recalculates impact and order at once, without the model, and is saved.
11. **Outdated plan.** Changing an answer or the map after the plan exists marks it "Outdated" and offers **Write again**, with a warning that this replaces edits to the plan.
12. **Model failure.** If the model is down, slow or returns something unusable, no answer is lost and the interview continues without drafts or follow-ups. The plan shows a plain-language error with **Try again**. With the development fake model, the page says that drafts, suggestions and the plan need a real one.
13. **Report.** The map, problems and plan download as one Markdown file in the bootcamp's language.
14. **Export for the ontology module.** The map downloads as JSON in a documented, versioned format, `bootcamp-map@1`:
    - entities with their fields, stages, record system and responsible team
    - links with a verb and one/many at each end
    - teams, systems, steps and problems
    - for every item, its source questions and whether a person confirmed it
15. **Privacy.** Only the person who created a bootcamp can see it; anyone else, including admins, gets 404. Deleting it removes notes, answers, map and plan. Notes and answers never appear in logs or audit records.
16. **Languages.** All interface text and core questions exist in EN and БГ. Drafts, follow-ups, suggestions and the plan use the language chosen at the start.
17. **Always included.** Bootcamp is on by default in every deployment, with no licence check. With `BOOTCAMP_ENABLED=false` there is no navigation link and every route answers 404.

### Impact rules

All arithmetic is in one pure module, used by both API and web.

- **Hours lost per month** = times per month × minutes each time × people affected ÷ 60. All three come from question 21.
- **Expected saving** = hours lost × a reduction range, for example 20–40%. The model proposes the range and gives a reason. It is labelled "Assumption", is editable, and is capped at 80%.
- **Money** appears only if the user enters an average cost per hour.
- **RICE** = Reach × Impact × Confidence ÷ Effort:
  - Reach: times per quarter × people affected
  - Impact: 0.25, 0.5, 1, 2 or 3
  - Confidence: 50, 80 or 100%, and at most 50% if the figures behind it are missing
  - Effort: person-weeks, at least 0.5
- The model proposes Impact, Confidence and Effort as labelled, editable assumptions. Code calculates the score.
- Improvements without a Reach figure are listed after the ranked ones, not given a made-up score.
- Savings from improvements to the same problem are never added up beyond that problem's total hours.
- Benefits that are not time (fewer errors, happier customers) are described in words, without a number.

## Tech Stack

Unchanged: Next.js 16, React 19, Tailwind CSS 4, NestJS 12, Drizzle with PostgreSQL, zod, and the existing `ModelGateway`. The map is drawn as SVG by our own component. **No new dependencies.**

## Design

**Map model.** Items have a kind: `entity`, `team`, `system`, `step` or `problem`. Entities also have fields, stages, a record system and a responsible team. Links have a verb, one/many at each end, and connect two items. Items and links record `sources` (question ids) and `status` (`answered`, `suggested`, `confirmed`).

**Storage.** One new table, `bootcamps`, in migration `0013`: owner, name, language, current question, status, a `revision` number, and JSON columns for preparation notes, answers, follow-ups, map and plan. A save based on an old revision gets 409, so two open tabs can't overwrite each other.

**API**, all under `/api/bootcamps`:

| Route | Purpose |
|---|---|
| `GET /`, `POST /` | list own; create |
| `GET /:id`, `PATCH /:id`, `DELETE /:id` | read; rename or move to a question; delete |
| `POST /:id/preparation` | draft answers from pasted notes (202, then polled) |
| `PUT /:id/answers/:questionId` | save, confirm or skip one answer |
| `POST /:id/stages/:stage/analysis` | follow-ups and suggestions (202, then polled) |
| `PUT /:id/map` | save map edits |
| `POST /:id/plan`, `PATCH /:id/plan` | write or write again (202, then polled); save adjustments |
| `GET /:id/report.md`, `GET /:id/map.json` | download the report; export the map |

**Model output is untrusted.** Parse it with zod, limit sizes, and drop any draft whose quote is not in the notes, and any insight, suggestion or improvement that refers to an answer or item that doesn't exist. Notes and answers are passed to the model as data, in a delimited block. The model gets no tools.

## Commands

```
Install:    pnpm install
Migrate:    pnpm db:migrate
Dev:        pnpm dev                              # web on http://localhost:3000
Typecheck:  pnpm typecheck
Lint:       pnpm lint:changed
Test:       pnpm test
API tests:  pnpm --filter @platform/api test
E2E:        pnpm --filter @platform/web e2e
Build:      pnpm build
```

## Project Structure

```
packages/contracts/src/bootcamp.ts             → zod schemas, including bootcamp-map@1 (exported from index.ts)
packages/contracts/src/bootcamp-impact.ts      → impact and RICE arithmetic (pure)
packages/database/src/schema.ts, repositories.ts, drizzle/0013_bootcamps.sql
packages/security/src/config.ts                → BOOTCAMP_ENABLED (default true)
apps/api/src/bootcamp-questions.ts             → the 27 questions, stages, methods, "Why we ask" notes
apps/api/src/bootcamp-map.ts                   → answers → map items, and the JSON export (pure)
apps/api/src/bootcamp-analysis.ts              → prompts and parsing: drafts, follow-ups, suggestions, plan
apps/api/src/bootcamp.service.ts, controllers/bootcamp.controller.ts
apps/api/test/bootcamp*.test.ts                → API and unit tests
apps/web/app/bootcamp/**                       → pages and components
apps/web/app/Header.tsx                        → navigation link
apps/web/e2e/10-bootcamp.spec.ts               → end-to-end test
packages/ui/src/i18n.tsx                       → EN and БГ strings
docs/adr/0018-bootcamp.md                      → the decisions above and the export format
```

## Code Style

Follow the `ts-lint-rules` skill and the meetings code: short comments that say *why*, zod at every boundary, theme tokens instead of raw colours, every visible string through `t()`.

```ts
/** Hours a problem costs per month, or null when the person didn't give all three figures. */
export function hoursLostPerMonth(problem: ProblemFigures): number | null {
  const { timesPerMonth, minutesEach, people } = problem;
  if (timesPerMonth === null || minutesEach === null || people === null) return null;
  return (timesPerMonth * minutesEach * people) / 60;
}
```

## Testing Strategy

- **Unit (Vitest):** impact and RICE arithmetic including missing figures, caps and shared problems; answers → map; the export against its schema; parsing of malformed, oversized and wrongly referenced model output.
- **API (Vitest on PGlite, scripted model):** the full flow with and without preparation, resume, 409 on an old revision, 404 for other users and admins, feature off, model failure and retry, deletion, no note or answer text in logs or audit.
- **End to end (Playwright):** a complete bootcamp in EN up to the plan, an estimate change that reorders it, reload mid-interview, keyboard-only map editing, and a БГ pass.
- **Plan quality (manual):** two made-up companies, one EN and one БГ, run against the configured real model. Check that each insight is supported by its linked answers, and each draft by its quote. The scripted model can't prove this.

## Boundaries

- **Always:** keep made-up data in fixtures and tests; check ownership on every route; label model-written content; add both languages; run typecheck, lint:changed, test and build before reporting done.
- **Ask first:** any new dependency; database changes beyond the `bootcamps` table; sharing bootcamps between users; sending answers anywhere except the configured model; changing the export format once the ontology module uses it.
- **Never:** use real client data in the repository; let the model produce a calculated number; log note or answer text; add bootcamp content to the searchable knowledge base; push or deploy; edit `SPEC.md`, `tasks/plan.md` or `tasks/todo.md`.

## Success Criteria

- Acceptance criteria 1–17 pass, each covered by an automated test or a recorded manual check.
- Someone can go from "New bootcamp" to a finished plan without instructions, and the plan starts without an extra click.
- Every number in a plan can be traced to an answer, a labelled assumption or an edit by the user.
- The JSON export of a finished bootcamp validates against `bootcamp-map@1` and contains every entity, field, stage and link on the map.
- In the two manual quality runs, every insight is supported by the answers it links to.
- Existing tests stay green, and nothing else in the app changes apart from the new navigation link.

## Out of Scope (Deferred)

- **The ontology module:** built later. V1 only guarantees the export it can start from.
- **Researching the client on the web automatically:** the app has no general internet access; the analyst pastes notes instead.
- **Several people answering one bootcamp:** needs sharing and conflict rules the app doesn't have.
- **Pre-filling answers from documents, ERP or CRM:** useful next step, once the question set has proved itself.
- **Assistants using the business map as context:** needs an access decision first.
- **Turning improvements into tracked tasks or automations:** V1 ends at the plan.
- **Word or PDF report, voice answers, industry-specific question sets, dragging items around the map.**

## Open Questions

None.

### Decisions (2026-12-26, after review of the first draft)

1. **One person** answers each bootcamp, and it is private to them.
2. **"Framework" means the questions follow well-established methods.** Every question now names its method. Preparation was added because the analysis is usually done before going to the client, who then shares the pain points.
3. **The ontology is a later module.** Bootcamp collects what it needs (questions 10–15) and exports it as `bootcamp-map@1`, independent of the existing ontology playground.
4. **Entry feature.** Read as: part of every deployment, on by default, first in the navigation, no licence check.
