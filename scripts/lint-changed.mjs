#!/usr/bin/env node
// Lint only files changed against a base ref (default HEAD) plus untracked files.
// Used by implementer agents so legacy findings elsewhere don't block their work.
// Usage: pnpm lint:changed [base-ref]
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const base = process.argv[2] ?? "HEAD";
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
process.chdir(root);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
const changed = new Set([
  ...git("diff", "--name-only", "--diff-filter=ACMR", base),
  ...git("ls-files", "--others", "--exclude-standard"),
]);
const files = [...changed].filter((f) => /\.(c|m)?(t|j)sx?$/.test(f) && existsSync(f));

if (files.length === 0) {
  console.log("lint:changed: no changed TS/JS files");
  process.exit(0);
}
const oxlint = join(root, "node_modules", ".bin", "oxlint");
if (!existsSync(oxlint)) {
  console.error("lint:changed: oxlint not installed, run pnpm install");
  process.exit(1);
}
console.log(`lint:changed: ${files.length} file(s) vs ${base}`);
const result = spawnSync(oxlint, files, { stdio: "inherit" });
if (result.error) console.error(`lint:changed: ${result.error.message}`);
process.exit(result.status ?? 1);
