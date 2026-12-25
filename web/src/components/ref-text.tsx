import Link from "next/link";
import { refSegments, type RefLabels } from "@/lib/ideas/refs";

/**
 * An idea text with the agents' refs shown by name: a paper (P1) links to its analysed paper
 * page, a gap cluster (C1) to that gap on the Gaps tab of the idea's run; own gaps (G1) and
 * journals (J1) are plain names.
 */
export function RefText({ text, refs, runId }: { text: string; refs: RefLabels; runId: string }) {
  return (
    <>
      {refSegments(text, refs).map((s, i) =>
        s.paperId !== undefined ? (
          <Link key={i} href={`/papers/${s.paperId}`} className="font-medium text-accent hover:underline">
            {s.text}
          </Link>
        ) : s.gapId !== undefined ? (
          <Link key={i} href={`/gaps?run=${runId}#gap-${s.gapId}`} className="font-medium text-accent hover:underline">
            {s.text}
          </Link>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}
