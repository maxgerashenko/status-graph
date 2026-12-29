import { describe, expect, it } from 'vitest';
import { curve, pipe } from '../web/src/map/lines.ts';
import { layoutLanes, gridColumns } from '../web/src/map/laneLayout.ts';
import { columnsFor, layoutThreadMap, sortGroups } from '../web/src/map/threadLayout.ts';
import { appState, chainTasks, group, task, thread } from './mapFixtures.ts';

const none = new Set<string>();

describe('lines', () => {
  it('joins neighbours straight and routes the rest through the row gap', () => {
    expect(pipe(10, 20, 18, 20)).toBe('M10 20 L18 20');
    expect(pipe(10, 20, 100, 20)).toBe('M10 20 H14 V36 H96 V20 H100');
    expect(pipe(10, 20, 100, 84)).toBe('M10 20 H14 V68 H96 V84 H100');
    expect(curve(0, 5, 16, 5)).toBe('M0 5 L16 5');
    expect(curve(0, 0, 16, 32)).toBe('M0 0 C14 0 2 32 16 32');
  });
});

describe('thread map layout', () => {
  it('fits more columns in a wider window and stays inside it', () => {
    for (const width of [520, 820, 880, 1180]) {
      const columns = columnsFor(width);
      expect(columns.chipX + columns.count * (columns.chipWidth + 8) - 8).toBeLessThanOrEqual(width);
      expect(columns.chipWidth).toBeGreaterThanOrEqual(90);
    }
    expect(columnsFor(880).count).toBe(5);
    expect(columnsFor(520).count).toBe(2);
  });

  it('puts groups that need the person first and keeps the order otherwise', () => {
    const state = appState({
      tasks: [task(1), task(2, { reason: 'decision' }), task(3)],
      threads: [thread('t', { state: 'needs-you' })],
      mainThreads: [group('a', [[1]]), group('b', [[2]]), group('c', [[3]]),
        group('d', [], { rows: [{ id: 'd/0', threadId: 't', title: 'x', issueNumbers: [] }] })],
    });
    expect(sortGroups(state).map((each) => each.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('wraps a long row and keeps every issue on screen', () => {
    const numbers = Array.from({ length: 12 }, (_, index) => index + 1);
    const state = appState({ tasks: numbers.map((number) => task(number)), mainThreads: [group('a', [numbers])] });
    const layout = layoutThreadMap(state, none, 520, null, new Set());
    expect(layout.chips).toHaveLength(12);
    expect(Math.max(...layout.chips.map((chip) => chip.x + chip.width))).toBeLessThanOrEqual(520);
    expect(new Set(layout.chips.map((chip) => chip.y)).size).toBe(6);
    expect(layout.height).toBeGreaterThan(6 * 32);
  });

  it('draws a blocker line inside a group, and across groups only when lit', () => {
    const state = appState({ tasks: chainTasks(), mainThreads: [group('a', [[1, 2]]), group('b', [[3]])] });
    const links = (lit: number[]) => layoutThreadMap(state, none, 880, { kind: 'task', number: 1 }, new Set(lit)).wires.filter((wire) => wire.kind === 'blocks');
    expect(links([])).toHaveLength(1);
    expect(links([1, 2, 3])).toHaveLength(2);
    expect(links([1, 2, 3]).every((wire) => wire.lit)).toBe(true);
  });

  it('folds a group into dots', () => {
    const state = appState({ tasks: chainTasks(), mainThreads: [group('a', [[1, 2], [3]])] });
    const layout = layoutThreadMap(state, new Set(['a']), 880, null, new Set([1]));
    expect(layout.chips).toHaveLength(0);
    expect(layout.rows).toHaveLength(0);
    expect(layout.groups[0]!.dots).toEqual([true, false, false]);
    expect(layout.wires).toHaveLength(0);
  });
});

describe('lane layout', () => {
  const allOpen = { cloud: true, mac: true, you: true };
  const allClosed = { cloud: false, mac: false, you: false };

  it('keeps a closed lane to one line with lit numbers and dots', () => {
    const layout = layoutLanes(chainTasks(), allClosed, new Set([2]), 880);
    expect(layout.chips).toHaveLength(0);
    expect(layout.height).toBe(120);
    const mac = layout.lanes.find((lane) => lane.lane === 'mac')!;
    expect(mac.count).toBe(3);
    expect(mac.litNumbers).toEqual([2]);
    expect(mac.dots).toEqual([{ number: 1, waits: false }, { number: 3, waits: true }]);
  });

  it('places an open lane as a grid, blockers to the left, no two chips on one cell', () => {
    const tasks = [...chainTasks(), ...Array.from({ length: 40 }, (_, index) => task(10 + index))];
    const layout = layoutLanes(tasks, allOpen, new Set(), 880);
    expect(layout.chips).toHaveLength(44);
    expect(new Set(layout.chips.map((chip) => `${chip.x},${chip.y}`)).size).toBe(44);
    const x = (number: number) => layout.chips.find((chip) => chip.number === number)!.x;
    expect(x(1)).toBeLessThan(x(2));
    expect(x(2)).toBeLessThan(x(3));
    expect(layout.wires).toHaveLength(2);
    expect(Math.max(...layout.chips.map((chip) => chip.x + chip.width))).toBeLessThanOrEqual(880);
    expect(gridColumns(880)).toBe(8);
  });
});

describe('lane links', () => {
  it('shows a link to another lane only on a lit path', () => {
    const tasks = [task(1, { blocks: [2], lane: 'cloud' }), task(2, { blockedBy: [1] })];
    const open = { cloud: true, mac: true, you: true };
    expect(layoutLanes(tasks, open, new Set(), 880).wires).toHaveLength(0);
    expect(layoutLanes(tasks, open, new Set([1, 2]), 880).wires).toHaveLength(1);
  });
});
