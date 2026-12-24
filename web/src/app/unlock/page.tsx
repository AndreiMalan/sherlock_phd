import { Suspense } from "react";
import { safeNext } from "@/lib/auth/session";
import { UnlockForm } from "./form";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Reads where to go back to after unlocking. */
async function Form({ searchParams }: { searchParams: SearchParams }) {
  const next = (await searchParams).next;
  return <UnlockForm next={safeNext(typeof next === "string" ? next : "/")} />;
}

/** The unlock page shown by the password lock (spec C6). */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-sm rounded-[22px] border border-line bg-card p-6">
      <h1 className="text-2xl font-bold tracking-tight">Sherlock is locked</h1>
      <p className="mt-1 text-sm text-mute">Enter the password you set for this Sherlock.</p>
      <Suspense fallback={null}>
        <Form searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
