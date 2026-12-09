import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  poweredByHeader: false,
  transpilePackages: ["@platform/ui", "@platform/contracts"],
  // Type checking runs separately via `pnpm typecheck` (TypeScript 7 native compiler).
  typescript: { ignoreBuildErrors: true },
  // /api is forwarded to the API by app/api/[...path]/route.ts (in Compose the TLS proxy routes it first).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
