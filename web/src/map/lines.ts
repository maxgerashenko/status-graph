/** SVG paths of the joining lines. */

export interface Wire {
  d: string;
  lit: boolean;
  /** "join" ties threads to what they work on; "blocks" goes from an issue to one that waits for it. */
  kind: 'join' | 'blocks';
  key: string;
}

/** Runs through the gap between rows, so it never crosses another chip. */
export function pipe(x1: number, y1: number, x2: number, y2: number): string {
  if (y1 === y2 && x2 >= x1 && x2 - x1 < 12) return `M${x1} ${y1} L${x2} ${y2}`;
  const gap = y2 > y1 ? y2 - 16 : y2 + 16;
  return `M${x1} ${y1} H${x1 + 4} V${gap} H${x2 - 4} V${y2} H${x2}`;
}

export function curve(x1: number, y1: number, x2: number, y2: number): string {
  if (y1 === y2 && x2 >= x1) return `M${x1} ${y1} L${x2} ${y2}`;
  const bend = Math.max(14, (x2 - x1) / 2);
  return `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
}

/** Lit lines are drawn last so they stay on top. */
export function litOnTop(wires: Wire[]): Wire[] {
  return [...wires].sort((first, second) => Number(first.lit) - Number(second.lit));
}
