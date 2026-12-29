import type { Task } from '../../shared/types.ts';

/** The "Blocked by" links between open tasks, both ways. */
export interface TaskGraph {
  byNumber: Map<number, Task>;
  blockedBy: Map<number, number[]>;
  blocks: Map<number, number[]>;
}

export function buildGraph(tasks: Task[]): TaskGraph {
  const byNumber = new Map(tasks.map((task) => [task.number, task]));
  const blockedBy = new Map<number, number[]>();
  const blocks = new Map<number, number[]>(tasks.map((task) => [task.number, []]));
  for (const task of tasks) {
    const blockers = [...new Set(task.openBlockers)].filter((number) => number !== task.number && byNumber.has(number));
    blockedBy.set(task.number, blockers);
    for (const blocker of blockers) blocks.get(blocker)!.push(task.number);
  }
  return { byNumber, blockedBy, blocks };
}

/** The task itself and everything that waits on it, directly or through others. */
export function reachFrom(graph: TaskGraph, start: number): Set<number> {
  const found = new Set([start]);
  for (const number of found) for (const next of graph.blocks.get(number) ?? []) found.add(next);
  return found;
}

/** Length of the longest blocker chain in front of each task; a loop is cut where it closes. */
export function depths(graph: TaskGraph): Map<number, number> {
  const known = new Map<number, number>();
  const visiting = new Set<number>();
  const depthOf = (number: number): number => {
    const done = known.get(number);
    if (done !== undefined) return done;
    if (visiting.has(number)) return 0;
    visiting.add(number);
    const depth = Math.max(0, ...(graph.blockedBy.get(number) ?? []).map((blocker) => depthOf(blocker) + 1));
    visiting.delete(number);
    known.set(number, depth);
    return depth;
  };
  for (const number of graph.byNumber.keys()) depthOf(number);
  return known;
}
