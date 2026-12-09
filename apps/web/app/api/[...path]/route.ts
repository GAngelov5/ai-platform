import type { NextRequest } from "next/server";

/**
 * Forwards /api to the API, for hosting without a reverse proxy in front (Render, `pnpm dev`).
 * Behind the Compose TLS proxy /api never reaches the web app. The API's address is read when a
 * request arrives: API_INTERNAL_URL, or API_HOSTPORT (host:port, as Render gives it).
 * Bodies stream both ways, so chat answers arrive as they are written.
 */
export const dynamic = "force-dynamic";

// Per-connection headers, and those fetch sets itself.
const SKIP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade", "host", "content-length", "accept-encoding", "expect"]);

function apiOrigin(): string {
  const env = process.env;
  const url = env.API_INTERNAL_URL ?? (env.API_HOSTPORT ? `http://${env.API_HOSTPORT}` : "http://localhost:4000");
  return url.replace(/\/+$/, "");
}

async function forward(req: NextRequest): Promise<Response> {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!SKIP.has(key)) headers.append(key, value);
  });
  if (!headers.has("x-forwarded-host")) headers.set("x-forwarded-host", req.headers.get("host") ?? req.nextUrl.host);
  if (!headers.has("x-forwarded-proto")) headers.set("x-forwarded-proto", req.nextUrl.protocol.replace(":", ""));
  // Uncompressed, so bodies and their lengths pass through unchanged.
  headers.set("accept-encoding", "identity");

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(`${apiOrigin()}${req.nextUrl.pathname}${req.nextUrl.search}`, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: req.signal,
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    return Response.json({ error: { code: "api_unavailable", message: "The API is not reachable." } }, { status: 502 });
  }

  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIP.has(key) || key === "content-length") out.append(key, value); // append keeps every Set-Cookie
  });
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE, forward as HEAD, forward as OPTIONS };
