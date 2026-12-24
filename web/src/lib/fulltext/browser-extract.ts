/**
 * Browser side of "Add PDFs": read a picked file, hash it and extract its text, so only the text
 * is sent to Sherlock (the PDF stays on the user's computer). No Node APIs here.
 */
import { FULLTEXT_LIMITS, UPLOAD } from "@/lib/config/fulltext";

/** A picked PDF ready to send, or why it can't be used. */
export type PreparedPdf = { name: string; sha256: string; pages: string[] } | { name: string; problem: string };

/** Hex SHA-256 of the bytes: the same id the server computes for a PDF in the folder. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True if the bytes start like a PDF ("%PDF"). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

/** Keep pages until the page or character limit is reached. */
export function capPages(pages: string[], maxPages: number = UPLOAD.maxPages, maxChars: number = UPLOAD.maxChars): string[] {
  const out: string[] = [];
  let chars = 0;
  for (const p of pages.slice(0, maxPages)) {
    const clean = p.replace(/\u0000/g, "");
    if (chars + clean.length > maxChars) {
      out.push(clean.slice(0, maxChars - chars));
      break;
    }
    out.push(clean);
    chars += clean.length;
  }
  return out;
}

/** Read one picked file and extract its pages (unpdf is loaded on first use). */
export async function preparePdf(file: File): Promise<PreparedPdf> {
  const name = file.name.slice(0, UPLOAD.maxNameChars);
  if (file.size > FULLTEXT_LIMITS.maxBytes) return { name, problem: `larger than ${Math.round(FULLTEXT_LIMITS.maxBytes / 1024 / 1024)} MB` };
  const buffer = await file.arrayBuffer();
  if (!looksLikePdf(new Uint8Array(buffer))) return { name, problem: "not a PDF file" };
  const sha256 = await sha256Hex(buffer);
  try {
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: false });
    const pages = capPages(Array.isArray(text) ? text : [text]);
    const chars = pages.reduce((n, p) => n + p.length, 0);
    if (chars < FULLTEXT_LIMITS.minTextChars) return { name, problem: "no text layer (a scanned PDF?)" };
    return { name, sha256, pages };
  } catch {
    return { name, problem: "could not be read (damaged or encrypted?)" };
  }
}
