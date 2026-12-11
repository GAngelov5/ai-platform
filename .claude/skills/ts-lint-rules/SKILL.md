---
name: ts-lint-rules
description: TypeScript code rules for ai-platform, based on Cloudflare's Oxlint config. Read before writing or changing any .ts/.tsx/.mjs file in this repo (implementing features, fixing bugs, refactoring, writing tests), and run `pnpm lint:changed` before reporting the work as done.
---

# TypeScript lint rules (Cloudflare Oxlint)

This repo uses `@cloudflare/oxlint-config` (see `oxlint.config.ts`) as the guide for
how new code is written. Style rules are off; what remains is about type safety and
correctness. Existing code has ~1,300 legacy findings, so the gate is **changed files
only**, never the whole repo.

## Workflow

1. Write code following the rules below — aim to pass on the first run.
2. Before you report done, run:
   ```bash
   pnpm lint:changed          # vs HEAD; or: pnpm lint:changed main
   ```
3. Fix every finding in the files you touched, including old ones in those files
   (leave each file cleaner than you found it). If a touched file has more than
   ~10 unrelated legacy findings, fix the ones in your lines and list the rest in
   your report instead of widening the change.
4. Never silence a rule with `oxlint-disable` / `eslint-disable` to get green.
   If a rule is truly wrong for a line, stop and say why in your report.
5. `pnpm typecheck` still matters: Oxlint does not report compiler errors.

## Rules

### No `any` leaking (most common finding here)
`no-unsafe-assignment`, `-member-access`, `-call`, `-argument`, `-return`,
`-type-assertion`, `no-explicit-any`, `no-chained-type-assertions`
- External data (`JSON.parse`, `fetch().json()`, request bodies, env, queue
  messages, LLM output) is `unknown` until parsed. Parse with **zod** at the boundary.
- Never `as SomeType` on an `any`/`unknown` value, and never `as unknown as T`.
```ts
// ❌ const cfg = JSON.parse(text) as Config;   cfg.cases.map(...)
// ✅
const cfg = ConfigSchema.parse(JSON.parse(text));
```

### No non-null assertions
`no-non-null-assertion`, `no-confusing-non-null-assertion`
```ts
// ❌ map.get(id)!.name        ❌ items[0]!.id
// ✅
const item = map.get(id);
if (item === undefined) throw new Error(`Unknown id ${id}`);
item.name;
```

### Promises are always handled
`no-floating-promises`, `no-misused-promises`, `no-promise-executor-return`,
`return-await`, `use-unknown-in-catch-callback-variable`, `await-thenable`
- `await` it, `return` it, or mark fire-and-forget with `void promise.catch(log)`.
- Don't pass an async function where a void callback is expected
  (`setInterval`, `emitter.on`, `array.forEach`, React `onClick` in plain DOM APIs) —
  wrap it: `() => { void handle().catch(log); }`.
- In `new Promise((resolve) => ...)` don't `return` a value; call `resolve`.
  ❌ `new Promise((r) => setTimeout(r, ms))` — ✅ `new Promise((r) => { setTimeout(r, ms); })`
- `.catch((error: unknown) => ...)`, and only `await` real promises.

### Errors
`only-throw-error`, `unicorn/catch-error-name`
- Throw `Error` (or a subclass), never strings or plain objects.
- Name the catch variable `error`: `catch (error) { ... }`. Keep the cause:
  `throw new Error("Load failed", { cause: error })`.

### Equality and switches
`eqeqeq`, `switch-exhaustiveness-check`
- Always `===`/`!==`, also for null: `value === null || value === undefined`.
- `switch` on a union handles every member (or has a `default` that throws).

### Types stay precise
`no-unsafe-dictionary-type`, `no-known-value-widening`, `no-unknown-returns`,
`no-unnecessary-type-assertion`, `consistent-type-imports`
- No `Record<string, unknown>` as a contract; use a named type or a zod-inferred type.
- Don't widen constants with an annotation; keep inference and use `satisfies`:
  `const MIME = { pdf: "application/pdf" } as const satisfies Record<string, string>;`
- Functions don't return `unknown`; parse and return a named domain type.
- Type-only imports use `import type { X } from "..."`.

### Objects and functions
`no-conditional-empty-object-spread`, `consistent-function-scoping`, `no-array-filter-map`
```ts
// ❌ { ...base, ...(tag ? { tag } : {}) }
// ✅
const out: Out = { ...base };
if (tag !== undefined) out.tag = tag;
```
- Helpers that capture nothing from the enclosing function move to module scope.
- Prefer one `flatMap` (or a loop) over `.filter(...).map(...)` chains.

### Small modern APIs
`prefer-string-replace-all`, `prefer-set-has`, `prefer-at`, `prefer-top-level-await`
- `s.replaceAll("a", "b")` instead of `replace(/a/g, "b")`; `Set#has` for lookups;
  `arr.at(-1)`; top-level `await` in ESM scripts.

### React (apps/web, packages/ui)
`react/set-state-in-effect`, `react/purity`, `react/refs`, `react-hooks/exhaustive-deps`
- Don't call `setState` synchronously in `useEffect`; derive values during render
  or initialise state directly.
- Render must be pure (no `Date.now()`, `Math.random()`, mutations in render).
- Don't read/write `ref.current` during render. Keep effect deps complete.

### Misc
`no-eval`, `no-console` (allowed only in `scripts/`, `services/`, worker CLI),
`@ts-ignore` banned (`@ts-expect-error` needs a reason).

## Using it from an orchestrator (Titan, factory, etc.)
Attach this skill to the implementer/builder persona and gate its step with:
```yaml
falsify:
  - script: pnpm lint:changed
  - script: pnpm typecheck
```
