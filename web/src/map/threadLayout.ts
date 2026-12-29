/** Where everything of the thread map goes. All y values are the middle of a row. */
import type { AppState, MainThread, SubThread } from '../../../shared/types.ts';
import type { Selection } from '../props.ts';
import { curve, litOnTop, pipe, type Wire } from './lines.ts';

export const ROW_HEIGHT = 32;
const GROUP_GAP = 6;
const FIRST_ROW_Y = 18;
const CHIP_GAP = 8;
const SMALLEST_CHIP = 100;
/** The chevron that folds a group. */
const FOLD_WIDTH = 34;
const RIGHT_EDGE = 10;

export interface Columns {
  mainX: number;
  mainWidth: number;
  subX: number;
  subWidth: number;
  chipX: number;
  chipWidth: number;
  count: number;
}

export function columnsFor(width: number): Columns {
  const narrow = width < 700;
  const mainWidth = narrow ? 100 : 126;
  const subWidth = narrow ? 104 : 128;
  const mainX = FOLD_WIDTH;
  const subX = mainX + mainWidth + 16;
  const chipX = subX + subWidth + CHIP_GAP;
  const room = width - chipX - RIGHT_EDGE + CHIP_GAP;
  const count = Math.max(1, Math.floor(room / (SMALLEST_CHIP + CHIP_GAP)));
  return { mainX, mainWidth, subX, subWidth, chipX, chipWidth: Math.floor(room / count) - CHIP_GAP, count };
}

/** Groups with a decision or a waiting thread come first; the order is otherwise kept. */
export function sortGroups(state: AppState): MainThread[] {
  const decisions = new Set(state.tasks.filter((task) => task.reason === 'decision').map((task) => task.number));
  const asking = new Set(state.threads.filter((thread) => thread.state === 'needs-you').map((thread) => thread.id));
  const needsPerson = (main: MainThread) => main.rows.some((row) =>
    (row.threadId !== null && asking.has(row.threadId)) || row.issueNumbers.some((number) => decisions.has(number)));
  return [...state.mainThreads].sort((first, second) => Number(needsPerson(second)) - Number(needsPerson(first)));
}

export interface PlacedGroup {
  main: MainThread;
  y: number;
  closed: boolean;
  /** One per issue of a closed group: whether it is lit. */
  dots: boolean[];
}

export interface PlacedRow {
  row: SubThread;
  y: number;
}

export interface PlacedChip {
  key: string;
  number: number;
  x: number;
  y: number;
  width: number;
}

export interface ThreadLayout {
  columns: Columns;
  height: number;
  groups: PlacedGroup[];
  rows: PlacedRow[];
  chips: PlacedChip[];
  wires: Wire[];
}

interface Spot { x: number; y: number; width: number; groupId: string }

export function layoutThreadMap(
  state: AppState, closed: Set<string>, width: number, selection: Selection | null, lit: Set<number>,
): ThreadLayout {
  const columns = columnsFor(width);
  const known = new Set(state.tasks.map((task) => task.number));
  const layout: ThreadLayout = { columns, height: 0, groups: [], rows: [], chips: [], wires: [] };
  const spots = new Map<number, Spot>();
  let y = FIRST_ROW_Y;

  for (const main of sortGroups(state)) {
    const isClosed = closed.has(main.id);
    const group: PlacedGroup = { main, y, closed: isClosed, dots: [] };
    layout.groups.push(group);
    if (isClosed) {
      const numbers = main.rows.flatMap((row) => row.issueNumbers).filter((number) => known.has(number));
      group.dots = numbers.map((number) => lit.has(number));
      // A folded issue has no chip: lines from open groups end at its group line.
      for (const number of numbers) spots.set(number, { x: columns.chipX, y, width: 0, groupId: main.id });
      y += ROW_HEIGHT + GROUP_GAP;
      continue;
    }
    const mainChosen = selection?.kind === 'main' && selection.id === main.id;
    for (const row of main.rows) {
      const rowChosen = mainChosen || (selection?.kind === 'row' && selection.id === row.id);
      const numbers = row.issueNumbers.filter((number) => known.has(number));
      layout.rows.push({ row, y });
      layout.wires.push({ key: `main:${row.id}`, kind: 'join', lit: mainChosen,
        d: curve(columns.mainX + columns.mainWidth, group.y, columns.subX, y) });
      if (numbers.length > 0) {
        layout.wires.push({ key: `row:${row.id}`, kind: 'join', lit: rowChosen,
          d: curve(columns.subX + columns.subWidth, y, columns.chipX, y) });
      }
      numbers.forEach((number, index) => {
        const chip = {
          key: `${row.id}:${number}`, number, width: columns.chipWidth,
          x: columns.chipX + (index % columns.count) * (columns.chipWidth + CHIP_GAP),
          y: y + Math.floor(index / columns.count) * ROW_HEIGHT,
        };
        layout.chips.push(chip);
        spots.set(number, { x: chip.x, y: chip.y, width: chip.width, groupId: main.id });
      });
      y += Math.max(1, Math.ceil(numbers.length / columns.count)) * ROW_HEIGHT;
    }
    y += GROUP_GAP;
  }

  layout.wires.push(...blockerWires(state, spots, selection, lit));
  layout.wires = litOnTop(layout.wires);
  layout.height = y;
  return layout;
}

/** Lines between groups would clutter the picture, so they show only on a lit path. */
function blockerWires(state: AppState, spots: Map<number, Spot>, selection: Selection | null, lit: Set<number>): Wire[] {
  // A milestone or a reason lights a set of issues, not a path.
  const showsPath = selection?.kind !== 'milestone' && selection?.kind !== 'reason';
  return state.tasks.flatMap((task) => task.blockedBy.flatMap((blocker): Wire[] => {
    const from = spots.get(blocker);
    const to = spots.get(task.number);
    if (!from || !to || (from.width === 0 && to.width === 0)) return [];
    const onPath = showsPath && lit.has(blocker) && lit.has(task.number);
    if (!onPath && from.groupId !== to.groupId) return [];
    return [{ key: `${blocker}>${task.number}`, kind: 'blocks', lit: onPath, d: pipe(from.x + from.width, from.y, to.x, to.y) }];
  }));
}
