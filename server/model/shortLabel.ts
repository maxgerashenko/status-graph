const LONGEST_LABEL = 18;
const WEAK_ENDINGS = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'on', 'for', 'with', 'in', 'is', 'be', 'can', 'from', 'by', 'at', 'so', 'that', 'its', 'when', 'after', 'one', 'per', 'as', 'not']);

/** The first few words of a title, for a small pill on the map. */
export function shortLabel(title: string): string {
  // An area prefix such as "Billing: " says less than what follows it, and many titles share it.
  const words = title.replace(/^[^:]{1,20}:\s+(?=\S)/, '').replace(/[`*_"[\]()]/g, '').split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  for (const word of words) {
    if ([...kept, word].join(' ').length > LONGEST_LABEL) break;
    kept.push(word);
    if (/[.;]$/.test(word)) break;
  }
  while (kept.length > 1 && WEAK_ENDINGS.has(kept.at(-1)!.toLowerCase())) kept.pop();
  const label = kept.join(' ').replace(/[:.,;+-]+$/, '').trim();
  return label || title.slice(0, LONGEST_LABEL);
}
