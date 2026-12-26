import type { Request } from "express";

/** Reads a request body that isn't JSON, up to `max` bytes. */
export async function readBody(req: Request, max: number, tooLarge: () => Error): Promise<Buffer> {
  if (Number(req.headers["content-length"]) > max) throw tooLarge();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
