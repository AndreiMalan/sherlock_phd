import fs from "node:fs";
import path from "node:path";
import { makePdf } from "../src/lib/seeds/test-pdf";

/** Folder the e2e server uses as SHERLOCK_ROOT: a tiny generated research folder, never the user's files. */
export const E2E_ROOT = ".data/e2e-root";

/** Create the sample research folder before the tests run. */
export default function globalSetup() {
  const dir = path.join(E2E_ROOT, "Literature_review");
  fs.rmSync(E2E_ROOT, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Street view imagery in urban analytics and gis- A review.pdf"), makePdf(["Sample paper body"]));
  // A downloaded PDF with no DOI or known title: the run's folder scan puts it in the Unmatched tray.
  const fulltext = path.join(E2E_ROOT, "Full_text_articles");
  fs.mkdirSync(fulltext, { recursive: true });
  const body = Array.from({ length: 40 }, (_, i) => `Line ${i} of a downloaded paper about neighbourhood imagery.`).join("\n");
  fs.writeFileSync(path.join(fulltext, "download (3).pdf"), makePdf([body, body]));
}
