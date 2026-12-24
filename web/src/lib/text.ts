/** "1 paper", "2 papers": a count with the singular or plural form of a word. */
export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}
