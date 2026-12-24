import type { Db } from "@/lib/db/client";
import { lookupJournalByIssn, type JournalQuality } from "@/lib/jcr/lookup";
import type { FoundPaper } from "./types";

/** A paper with its journal quality from the user's JCR file (null = "not in JCR"). */
export type EnrichedPaper<P extends FoundPaper = FoundPaper> = P & { journal: JournalQuality | null };

/** Attach JCR journal quality by ISSN; each distinct ISSN set is looked up once. */
export async function enrichWithJournals<P extends FoundPaper>(db: Db, papers: P[]): Promise<EnrichedPaper<P>[]> {
  const cache = new Map<string, Promise<JournalQuality | null>>();
  return Promise.all(
    papers.map(async (p) => {
      const key = [...p.issns].sort().join(",");
      if (!cache.has(key)) cache.set(key, p.issns.length ? lookupJournalByIssn(db, p.issns) : Promise.resolve(null));
      return { ...p, journal: await cache.get(key)! };
    }),
  );
}
