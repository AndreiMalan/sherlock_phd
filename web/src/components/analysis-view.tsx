import type { Analysis } from "@/lib/reader/schema";
import { plural } from "@/lib/text";

const SEC = "mt-7 mb-2 text-xs font-semibold tracking-wider text-mute uppercase";
const BOX = "rounded-2xl bg-soft px-4 py-3";

/** "p. 4" in accent colour, or nothing for abstract-based claims. */
function Page({ page }: { page: number | null }) {
  return page !== null ? <span className="ml-1 text-xs font-semibold whitespace-nowrap text-accent">p. {page}</span> : null;
}

/** A verbatim quote from the paper. */
function Quote({ text }: { text: string | null }) {
  return text ? <blockquote className="mt-1.5 rounded-r-xl border-l-[3px] border-accent bg-soft px-3 py-2 text-sm">“{text}”</blockquote> : null;
}

/** What the analysis was based on, with the confidence label for abstract-only analyses. */
export function BasisLine({ a }: { a: Analysis }) {
  return (
    <p className={`text-xs ${a.basis === "abstract" ? "text-warn" : "text-mute"}`}>
      {a.basis === "fulltext"
        ? `Read from the full text${a.pagesRead ? ` (${plural(a.pagesRead, "page")})` : ""}. Quotes were checked against the PDF.`
        : "Abstract only · lower confidence. Add the PDF to Full_text_articles and it is re-read automatically."}
      {a.droppedClaims > 0 ? ` ${plural(a.droppedClaims, "claim")} dropped because the quote was not found in the text.` : ""}
    </p>
  );
}

/** The two-paragraph summary. */
export function SummaryParagraphs({ a, lead = false }: { a: Analysis; lead?: boolean }) {
  return (
    <>
      {a.summary.map((para, i) => (
        <p key={i} className={`mb-2.5 ${lead && i === 0 ? "text-[16.5px] leading-relaxed" : "text-sm"}`}>
          {para}
        </p>
      ))}
    </>
  );
}

/** The full Reader analysis (spec §6.2): summary, relevance, study, findings, limitations, citation. */
export function AnalysisView({ a }: { a: Analysis }) {
  const author = a.limitations.filter((l) => l.kind === "author");
  const sherlock = a.limitations.filter((l) => l.kind === "sherlock");
  const study = [
    ["Research question", a.study.researchQuestion],
    ["Data", a.study.data],
    ["Methods", a.study.methods],
    ["Evaluation", a.study.evaluation],
    ["Code & data", a.study.codeAndData],
  ] as const;
  return (
    <div>
      <BasisLine a={a} />
      <h2 className={SEC}>Summary</h2>
      <SummaryParagraphs a={a} lead />

      <h2 className={SEC}>Why it matters for you</h2>
      <div className={`${BOX} bg-accent/10 text-sm`}>
        <p>{a.whyItMatters}</p>
        {a.matchedGaps.length > 0 && (
          <p className="mt-2 text-xs text-mute">
            Your gaps it touches: <span className="font-semibold text-ink">{a.matchedGaps.join(" · ")}</span>
          </p>
        )}
      </div>

      <h2 className={SEC}>Study at a glance</h2>
      <table className="w-full border-collapse text-sm">
        <tbody>
          {study.map(([label, value]) => (
            <tr key={label} className="border-b border-line align-top">
              <th scope="row" className="w-40 py-2 pr-3 text-left font-normal text-mute">
                {label}
              </th>
              <td className="py-2">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={SEC}>Key findings</h2>
      {a.keyFindings.length ? (
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          {a.keyFindings.map((f, i) => (
            <li key={i}>
              {f.finding}
              <Page page={f.page} />
              <Quote text={f.quote} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-mute">No finding could be backed by a quote from the text.</p>
      )}

      <h2 className={SEC}>Limitations &amp; gaps</h2>
      {author.length + sherlock.length === 0 && <p className="text-sm text-mute">None reported.</p>}
      {author.length > 0 && (
        <ul className="space-y-3 text-sm">
          {author.map((l, i) => (
            <li key={i}>
              <span className="mr-1.5 rounded-md bg-soft px-1.5 py-0.5 text-xs font-semibold text-mute">Authors</span>
              {l.text}
              <Page page={l.page} />
              <Quote text={l.quote} />
            </li>
          ))}
        </ul>
      )}
      {sherlock.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {sherlock.map((l, i) => (
            <li key={i}>
              <span className="mr-1.5 rounded-md bg-soft px-1.5 py-0.5 text-xs font-semibold text-accent">Found by Sherlock</span>
              {l.text}
              <Page page={l.page} />
            </li>
          ))}
        </ul>
      )}

      <h2 className={SEC}>How you could cite it</h2>
      <p className={`${BOX} text-sm`}>{a.citeSentence}</p>
    </div>
  );
}
