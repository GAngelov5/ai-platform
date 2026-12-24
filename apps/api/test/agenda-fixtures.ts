/** Synthetic agenda files for tests (made-up names only). */
import { Document, Packer, Paragraph } from "docx";

/** A legacy Word file as far as the reader cares: the OLE header, binary noise and UTF-16LE text. */
export function syntheticDoc(lines: string[]): Buffer {
  const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const noise = Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 37) % 7));
  const text = Buffer.from(`${lines.join("\r")}\r`, "utf16le");
  return Buffer.concat([header, noise, text, noise]);
}

/** A synthetic 15-topic agenda as a model answers it (numbered titles, an owner group, two owners). */
export const FIFTEEN_TOPICS = Array.from({ length: 15 }, (_, i) => ({
  title: `${i + 1}. Тема номер ${i + 1}`,
  owners: i === 2 ? "Ръководители филиали" : i === 4 ? ["Иван Тестов", "Мария Примерна"] : ["Иван Тестов"],
  attendees: "Всички",
  goal: `Цел ${i + 1}`,
  duration: "15 мин.",
  until: `${10 + Math.floor(i / 4)}:${String((i % 4) * 15).padStart(2, "0")}`,
}));

export async function syntheticDocx(lines: string[]): Promise<Buffer> {
  const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
  return Packer.toBuffer(doc);
}
