import { getDb } from "@/lib/db/client";
import { getRun, toSnapshot } from "@/lib/run/store";

/** Current state of a run, polled by the progress view. Never cached. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = await getRun(await getDb(), id);
  if (!run) return Response.json({ error: "Run not found" }, { status: 404 });
  return Response.json(toSnapshot(run), { headers: { "Cache-Control": "no-store" } });
}
