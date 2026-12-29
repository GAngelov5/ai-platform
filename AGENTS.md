<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

## Phone layouts

- When you add or change a page in `apps/web`, including a link in the shared header, check it at 320, 360, 375 and 390 px in English and Bulgarian, because Bulgarian labels are often longer and overflow first.
- Check that text stays readable as well as that nothing scrolls sideways: a title or name must not be cut to a few letters or squeezed into a very narrow column by what shares its row. Include one long name without spaces.
<!-- learned from ai-platform-20261226-163212, 2026-12-29 -->

## Typed numbers

- Read numbers that people type with `readNumber` in `apps/web/app/bootcamp/inputs/typedNumber.ts` (move it to a shared place if another module needs it) instead of replacing commas with dots, because `1,200` and `1 200` are thousands while `2,5` is a decimal. Never drop or reinterpret a typed number without telling the person.
<!-- learned from ai-platform-20261226-163212, 2026-12-29 -->

## Browser tests

- If port 4731 or 3731 is in use, run the browser tests on free ports, for example `E2E_API_PORT=4877 E2E_WEB_PORT=3877 pnpm --filter @platform/web e2e`, instead of skipping them, waiting or stopping the other server, because parallel worktrees use the same defaults.
<!-- learned from ai-platform-20261226-163212, 2026-12-29 -->
