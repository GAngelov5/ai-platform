/**
 * Reads a Word file in tests without a dependency: the ZIP's central directory, then one entry
 * inflated with node:zlib. Enough for asserting on word/document.xml.
 */
import { inflateRawSync } from "node:zlib";

/** One file from a ZIP archive, or undefined when it isn't there. */
export function zipEntry(zip: Buffer, name: string): Buffer | undefined {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a ZIP file.");
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("Broken ZIP directory.");
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (entry === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
}

/** word/document.xml of a Word file. */
export function documentXml(docx: Buffer): string {
  const xml = zipEntry(docx, "word/document.xml");
  if (!xml) throw new Error("No word/document.xml in the file.");
  return xml.toString("utf8");
}

/** The Word file's text, one paragraph per line (table cells become their own lines). */
export function docxText(docx: Buffer): string {
  return documentXml(docx)
    .replaceAll("<w:br/>", "\n")
    .replaceAll("</w:p>", "\n")
    .replaceAll(/<[^>]+>/gu, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}
