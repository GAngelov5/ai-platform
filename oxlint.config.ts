import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

// Cloudflare's type-safety rules guide implementers (see .claude/skills/ts-lint-rules).
// Pure style rules are off: they would only churn existing code without catching bugs.
export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    "**/dist/**",
    "**/.next/**",
    "**/.turbo/**",
    "**/coverage/**",
    "**/next-env.d.ts",
    ".claude/**",
    ".local/**",
    "infra/**",
    "evidence/**",
    "docs/**",
  ],
  rules: {
    curly: "off",
    "import/consistent-type-specifier-style": "off",
    "typescript/array-type": "off",
    "unicorn/numeric-separators-style": "off",
  },
  overrides: [
    {
      files: ["scripts/**", "services/**", "apps/worker/src/cli/**"],
      rules: { "no-console": "off" },
    },
  ],
});
