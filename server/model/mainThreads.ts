import type { MainThread, SubThread, Thread, ThreadState } from '../../shared/types.ts';
import { depths, reachFrom, type TaskGraph } from './graph.ts';
import { shortLabel } from './shortLabel.ts';

const LONGEST_ROW = 5;
const NO_MILESTONE = 'No milestone';
const NO_ISSUE_ID = 'no-issue';
const THREAD_ORDER: Record<ThreadState, number> = { 'needs-you': 0, working: 1, finished: 2, stopped: 3 };

/**
 * The thread map. Every open task is in exactly one row, every thread in at least one:
 * linked tasks go under the far end of their chain, the others under their milestone.
 */
export function buildMainThreads(graph: TaskGraph, threads: Thread[], threadLinks: Record<string, number>): MainThread[] {
  const groupOf = assignGroups(graph);
  const depth = depths(graph);
  const doableOrder = (numbers: number[]) => [...numbers].sort((a, b) => depth.get(a)! - depth.get(b)! || a - b);

  const groups = new Map<string, MainThread>();
  const groupNamed = (id: string): MainThread => {
    const group = groups.get(id) ?? emptyGroup(id, graph);
    groups.set(id, group);
    return group;
  };
  const addRow = (groupId: string, threadId: string | null, title: string, issueNumbers: number[]) => {
    const rows = groupNamed(groupId).rows;
    const owner = threadId ?? `issues:${issueNumbers[0]}`;
    rows.push({ id: `${groupId}/${owner}/${rows.length}`, threadId, title, issueNumbers });
  };

  const placed = new Set<number>();
  const sortedThreads = [...threads].sort((a, b) =>
    THREAD_ORDER[a.state] - THREAD_ORDER[b.state] || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  for (const thread of sortedThreads) {
    const known = thread.issueNumbers.filter((number) => graph.byNumber.has(number));
    const fresh = doableOrder([...new Set(known)].filter((number) => !placed.has(number)));
    fresh.forEach((number) => placed.add(number));
    for (const [groupId, numbers] of groupBy(fresh, (number) => groupOf.get(number)!)) {
      for (const part of chunks(numbers, LONGEST_ROW)) addRow(groupId, thread.id, thread.title, part);
    }
    if (fresh.length === 0) {
      const home = known[0] ?? (thread.issueNumbers.length === 0 ? threadLinks[thread.id] : undefined);
      addRow((home !== undefined && groupOf.get(home)) || NO_ISSUE_ID, thread.id, thread.title, []);
    }
  }

  const rest = doableOrder([...graph.byNumber.keys()].filter((number) => !placed.has(number)));
  for (const [groupId, numbers] of groupBy(rest, (number) => groupOf.get(number)!)) {
    for (const row of packChains(splitIntoChains(graph, numbers))) {
      const ordered = doableOrder(row);
      addRow(groupId, null, shortLabel(graph.byNumber.get(ordered.at(-1)!)!.title), ordered);
    }
  }
  return [...groups.values()].sort(compareGroups);
}

/** Issue number to group id. A task that leads to several ends joins the one with the most tasks in front of it. */
function assignGroups(graph: TaskGraph): Map<number, string> {
  const reach = new Map([...graph.byNumber.keys()].map((number) => [number, reachFrom(graph, number)]));
  // An end has nothing further: all it reaches leads back to it (a loop counts once, by its lowest number).
  const isEnd = (number: number) =>
    [...reach.get(number)!].every((next) => next >= number && reach.get(next)!.has(number));
  const ends = [...graph.byNumber.keys()].filter(isEnd);
  const inFront = new Map(ends.map((end) => [end, [...reach.values()].filter((found) => found.has(end)).length]));

  const groups = new Map([...graph.byNumber.values()].map((task) => {
    const linked = graph.blockedBy.get(task.number)!.length > 0 || graph.blocks.get(task.number)!.length > 0;
    if (!linked) return [task.number, `milestone:${task.milestone ?? NO_MILESTONE}`];
    const [main] = ends.filter((end) => reach.get(task.number)!.has(end))
      .sort((a, b) => inFront.get(b)! - inFront.get(a)! || a - b);
    return [task.number, `main:${main ?? task.number}`];
  }));
  joinLoneEnds(graph, groups);
  return groups;
}

/** An end whose blockers all went to bigger groups would stand alone; it is shown as a side branch there instead. */
function joinLoneEnds(graph: TaskGraph, groups: Map<number, string>): void {
  const sizes = new Map<string, number>();
  for (const id of groups.values()) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  for (const [number, id] of groups) {
    const [home] = graph.blockedBy.get(number)!.map((blocker) => groups.get(blocker)!)
      .sort((a, b) => sizes.get(b)! - sizes.get(a)!);
    if (sizes.get(id) === 1 && home) groups.set(number, home);
  }
}

function emptyGroup(id: string, graph: TaskGraph): MainThread {
  const rows: SubThread[] = [];
  if (id === NO_ISSUE_ID) return { id, issueNumber: null, title: 'No issue yet', rows };
  if (id.startsWith('milestone:')) return { id, issueNumber: null, title: id.slice('milestone:'.length), rows };
  const issueNumber = Number(id.slice('main:'.length));
  return { id, issueNumber, title: shortLabel(graph.byNumber.get(issueNumber)!.title), rows };
}

/** Cuts the tasks of one group into chains, longest first: each task follows one that it waited on. */
function splitIntoChains(graph: TaskGraph, numbers: number[]): number[][] {
  const free = new Set(numbers);
  const longestFrom = (start: number, seen: Set<number>): number[] => {
    let tail: number[] = [];
    for (const next of graph.blocks.get(start)!) {
      if (!free.has(next) || seen.has(next)) continue;
      const found = longestFrom(next, new Set([...seen, next]));
      if (found.length > tail.length) tail = found;
    }
    return [start, ...tail];
  };
  const chains: number[][] = [];
  // `numbers` comes in doable order, so the first free one has no free blocker.
  for (const number of numbers) {
    if (!free.has(number)) continue;
    const chain = longestFrom(number, new Set([number]));
    chain.forEach((member) => free.delete(member));
    chains.push(chain);
  }
  return chains;
}

/** Splits long chains and lets short ones share a row, so the map stays small. */
function packChains(chains: number[][]): number[][] {
  const parts = chains.flatMap((chain) => chunks(chain, LONGEST_ROW));
  const rows: number[][] = [];
  for (const part of [...parts].sort((a, b) => b.length - a.length)) {
    const row = rows.find((candidate) => candidate.length + part.length <= LONGEST_ROW);
    if (row) row.push(...part);
    else rows.push([...part]);
  }
  return rows;
}

function chunks<Item>(items: Item[], size: number): Item[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

function groupBy<Item>(items: Item[], keyOf: (item: Item) => string): Map<string, Item[]> {
  const result = new Map<string, Item[]>();
  for (const item of items) result.set(keyOf(item), [...(result.get(keyOf(item)) ?? []), item]);
  return result;
}

/** Chains first, biggest first; then milestones; threads without an issue last. */
function compareGroups(first: MainThread, second: MainThread): number {
  const kind = (group: MainThread) => (group.issueNumber !== null ? 0 : group.id === NO_ISSUE_ID ? 2 : 1);
  const size = (group: MainThread) => group.rows.reduce((sum, row) => sum + row.issueNumbers.length, 0);
  return kind(first) - kind(second) || size(second) - size(first) || first.id.localeCompare(second.id);
}
