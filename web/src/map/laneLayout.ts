/** Where everything of the lane strip goes: three lanes, closed to one line or open as a grid. */
import type { Lane, TaskView } from '../../../shared/types.ts';
import { litOnTop, pipe, type Wire } from './lines.ts';
import { ROW_HEIGHT, type PlacedChip } from './threadLayout.ts';

export const LANES: { lane: Lane; name: string; word: string }[] = [
  { lane: 'cloud', name: 'Cloud lane', word: 'cloud' },
  { lane: 'mac', name: 'Mac lane', word: 'Mac' },
  { lane: 'you', name: 'You', word: 'you' },
];
export const LANE_HEADER_HEIGHT = 40;
const CHIP_GAP = 8;
const SIDE = 10;

export function gridColumns(width: number): number {
  return Math.max(1, Math.floor((width - 2 * SIDE + CHIP_GAP) / (100 + CHIP_GAP)));
}

export interface PlacedLane {
  lane: Lane;
  name: string;
  y: number;
  open: boolean;
  count: number;
  litNumbers: number[];
  /** The issues of a closed lane that are not lit. */
  dots: { number: number; waits: boolean }[];
}

export interface LaneLayout {
  height: number;
  lanes: PlacedLane[];
  chips: PlacedChip[];
  wires: Wire[];
}

/** How long the longest chain of blockers before each issue is; safe with cycles. */
function depths(tasks: TaskView[]): Map<number, number> {
  const byNumber = new Map(tasks.map((task) => [task.number, task]));
  const depth = new Map<number, number>();
  const measure = (task: TaskView): number => {
    const known = depth.get(task.number);
    if (known !== undefined) return known;
    depth.set(task.number, 0);
    const before = task.blockedBy.flatMap((number) => byNumber.get(number) ?? []);
    const result = before.length === 0 ? 0 : 1 + Math.max(...before.map(measure));
    depth.set(task.number, result);
    return result;
  };
  tasks.forEach(measure);
  return depth;
}

/** Issues linked within the lane go right of their blockers; the others fill the holes. */
function placeGrid(tasks: TaskView[], depth: Map<number, number>, columns: number) {
  const taken = new Set<string>();
  const cells: { number: number; column: number; line: number }[] = [];
  const put = (number: number, column: number, line: number) => {
    taken.add(`${column},${line}`);
    cells.push({ number, column, line });
  };
  // Links to another lane do not set a column, or one lane would grow into two tall columns.
  const inLane = new Set(tasks.map((task) => task.number));
  const isLinked = (task: TaskView) => [...task.blockedBy, ...task.blocks].some((number) => inLane.has(number));
  const linked = tasks.filter(isLinked).sort((first, second) =>
    depth.get(first.number)! - depth.get(second.number)! || second.blocks.length - first.blocks.length);
  for (const task of linked) {
    const column = Math.min(depth.get(task.number)!, columns - 1);
    let line = 0;
    while (taken.has(`${column},${line}`)) line += 1;
    put(task.number, column, line);
  }
  let cell = 0;
  for (const task of tasks.filter((each) => !isLinked(each))) {
    while (taken.has(`${cell % columns},${Math.floor(cell / columns)}`)) cell += 1;
    put(task.number, cell % columns, Math.floor(cell / columns));
  }
  return { cells, lines: 1 + Math.max(-1, ...cells.map((each) => each.line)) };
}

export function layoutLanes(tasks: TaskView[], open: Record<Lane, boolean>, lit: Set<number>, width: number): LaneLayout {
  const columns = gridColumns(width);
  const chipWidth = Math.floor((width - 2 * SIDE - (columns - 1) * CHIP_GAP) / columns);
  const layout: LaneLayout = { height: 0, lanes: [], chips: [], wires: [] };
  const spots = new Map<number, PlacedChip>();
  let y = 0;

  for (const { lane, name } of LANES) {
    const mine = tasks.filter((task) => task.lane === lane);
    const isOpen = open[lane];
    layout.lanes.push({
      lane, name, y, open: isOpen, count: mine.length,
      litNumbers: isOpen ? [] : mine.filter((task) => lit.has(task.number)).map((task) => task.number),
      dots: isOpen ? [] : mine.filter((task) => !lit.has(task.number))
        .map((task) => ({ number: task.number, waits: task.blockedBy.length > 0 })),
    });
    y += LANE_HEADER_HEIGHT;
    if (!isOpen) continue;
    const grid = placeGrid(mine, depths(mine), columns);
    for (const { number, column, line } of grid.cells) {
      const chip = { key: String(number), number, x: SIDE + column * (chipWidth + CHIP_GAP), y: y + 16 + line * ROW_HEIGHT, width: chipWidth };
      layout.chips.push(chip);
      spots.set(number, chip);
    }
    y += grid.lines * ROW_HEIGHT + CHIP_GAP;
  }

  const laneOf = new Map(tasks.map((task) => [task.number, task.lane]));
  layout.wires = litOnTop(tasks.flatMap((task) => task.blockedBy.flatMap((blocker): Wire[] => {
    const from = spots.get(blocker);
    const to = spots.get(task.number);
    if (!from || !to) return [];
    const onPath = lit.has(blocker) && lit.has(task.number);
    // As between groups in the thread map: a link to another lane shows only on a lit path.
    if (!onPath && laneOf.get(blocker) !== task.lane) return [];
    return [{ key: `${blocker}>${task.number}`, kind: 'blocks', lit: onPath,
      d: pipe(from.x + from.width, from.y, to.x, to.y) }];
  })));
  layout.height = y;
  return layout;
}
