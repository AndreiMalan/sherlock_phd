/** Placeholder for sections delivered in later phases. */
export function ComingSoon({ title, phase, description }: { title: string; phase: number; description: string }) {
  return (
    <section className="rounded-[22px] border border-line bg-card p-8">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-mute">{description}</p>
      <p className="mt-4 inline-block rounded-full bg-soft px-3 py-1 text-xs font-semibold text-mute">
        Arrives in phase {phase}
      </p>
    </section>
  );
}
