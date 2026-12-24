"use client";
import { useState } from "react";
import { uploadPdfTextAction, type UploadResult } from "@/app/library/actions";
import { UPLOAD } from "@/lib/config/fulltext";
import { preparePdf } from "@/lib/fulltext/browser-extract";

const BTN = "rounded-full border border-line px-3 py-1 text-sm font-semibold disabled:opacity-50";

/** One picked file and what happened to it; `pages` is kept while the user still has to pick the paper. */
type Row = { name: string; result: UploadResult; sha256?: string; pages?: string[] };

/**
 * "Add PDFs": pick PDFs; the browser extracts their text and sends only that. Each file is
 * matched to its paper by DOI or title; for the rest the user picks the paper and it is sent again.
 */
export function UploadPdfs({ choices }: { choices: { paperId: number; label: string }[] }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  /** Prepare and send every picked file, one at a time. */
  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const picked = Array.from(files).slice(0, UPLOAD.maxFiles);
    const next: Row[] = [];
    for (const f of picked) {
      const prepared = await preparePdf(f);
      if ("problem" in prepared) {
        next.push({ name: prepared.name, result: { ok: false, outcome: "problem", message: `This PDF can't be used: ${prepared.problem}.` } });
      } else {
        const result = await uploadPdfTextAction(prepared);
        next.push({ name: prepared.name, result, ...(result.outcome === "unmatched" ? { sha256: prepared.sha256, pages: prepared.pages } : {}) });
      }
      setRows([...next]);
    }
    if (files.length > picked.length) {
      next.push({ name: `${files.length - picked.length} more`, result: { ok: false, outcome: "problem", message: `Add at most ${UPLOAD.maxFiles} PDFs at once.` } });
      setRows([...next]);
    }
    setBusy(false);
  }

  /** Send an unmatched file again for the paper the user picked. */
  async function matchRow(i: number, paperId: number) {
    const row = rows[i];
    if (!row.pages || !row.sha256) return;
    setBusy(true);
    const result = await uploadPdfTextAction({ name: row.name, sha256: row.sha256, pages: row.pages, paperId });
    setRows((rs) => rs.map((r, k) => (k === i ? { name: r.name, result, ...(result.ok ? {} : { sha256: r.sha256, pages: r.pages }) } : r)));
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <label className={`${BTN} inline-block cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}>
        {busy ? "Reading PDFs…" : "Add PDFs"}
        <input
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            void onPick(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
      </label>
      {rows.length > 0 && (
        <ul aria-label="Added PDFs" className="space-y-2">
          {rows.map((r, i) => (
            <li key={`${r.name}-${i}`} className="rounded-xl bg-soft px-3 py-2 text-sm">
              <p className="font-medium break-all">{r.name}</p>
              <p role="status" className={`text-xs ${r.result.ok ? "text-ok" : r.result.outcome === "unmatched" ? "text-warn" : "text-bad"}`}>
                {r.result.message}
              </p>
              {r.pages && choices.length > 0 && (
                <form
                  className="mt-2 flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const id = Number(new FormData(e.currentTarget).get("paperId"));
                    if (id) void matchRow(i, id);
                  }}
                >
                  <select
                    name="paperId"
                    aria-label="Paper for this PDF"
                    defaultValue=""
                    className="max-w-full min-w-0 flex-1 rounded-lg border border-line bg-card px-2 py-1 text-sm text-ink"
                  >
                    <option value="" disabled>
                      Choose the paper…
                    </option>
                    {choices.map((c) => (
                      <option key={c.paperId} value={c.paperId}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button className={BTN} disabled={busy}>
                    Match
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
