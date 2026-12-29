import type { Lane, Pick, ResourceId, Size, Strategy, TaskView } from '../../shared/types.ts';

const PICKS_PER_STRATEGY = 3;
const IMPORTANT_IMPACT = 4;
const SIZE_RANK: Record<Size, number> = { S: 0, M: 1, L: 2 };
const SIZE_WORD: Record<Size, string> = { S: 'Small', M: 'Medium', L: 'Large' };
const LANE_WORD: Record<Lane, string> = { cloud: 'Claude in the cloud', mac: 'agent on the Mac', you: 'you' };

export interface PickContext {
  /** Open tasks that can be started: nothing blocks them and their text does not say "not yet". */
  ready: TaskView[];
  impactWaitingBehind: (task: TaskView) => number;
  resourcesNeeded: (task: TaskView) => ResourceId[];
}

type Order = (first: TaskView, second: TaskView) => number;

const sizeRank = (task: TaskView) => (task.size ? SIZE_RANK[task.size] : 3);
const bySize: Order = (first, second) => sizeRank(first) - sizeRank(second);
const byImpact: Order = (first, second) => (second.impact ?? 0) - (first.impact ?? 0);
const byFrees: Order = (first, second) => second.freesCount - first.freesCount;
const byNumber: Order = (first, second) => first.number - second.number;

function sorted(tasks: TaskView[], ...orders: Order[]): TaskView[] {
  return [...tasks].sort((first, second) => {
    for (const order of [...orders, byNumber]) {
      const result = order(first, second);
      if (result !== 0) return result;
    }
    return 0;
  });
}

export function buildPicks(context: PickContext): Record<Strategy, Pick[]> {
  const { ready, impactWaitingBehind } = context;
  const holding = ready.filter((task) => task.freesCount > 0);
  const byImportantWaiting: Order = (first, second) => impactWaitingBehind(second) - impactWaitingBehind(first);
  const top = (tasks: TaskView[], lead: (task: TaskView, place: number) => string): Pick[] =>
    tasks.slice(0, PICKS_PER_STRATEGY).map((task, place) => ({ number: task.number, lead: lead(task, place) }));

  return {
    easy: top(sorted(ready, bySize, byImpact, byFrees), easyLead),
    impact: top(sorted(ready, byImpact, bySize, byFrees), (task) =>
      (task.impact === null ? 'Not scored yet' : `Impact ${task.impact} of 5`)),
    parallel: top(parallelTasks(context), (task, place) => `Lane ${place + 1}: ${LANE_WORD[task.lane]}`),
    unblocks: top(sorted(holding, byFrees, byImpact), unblocksLead),
    blocker: top(sorted(holding, byImportantWaiting, byFrees), (task) => {
      const important = impactWaitingBehind(task);
      return important > 0 ? `Blocks ${count(important, 'important task')}` : `Holds back ${count(task.freesCount, 'task')}`;
    }),
  };
}

export function isImportant(impact: number): boolean {
  return impact >= IMPORTANT_IMPACT;
}

/** Ready tasks never wait on each other; they must also not need the same shared resource. One per lane comes first. */
function parallelTasks({ ready, resourcesNeeded }: PickContext): TaskView[] {
  const chosen: TaskView[] = [];
  const taken = new Set<ResourceId>();
  const candidates = sorted(ready, byImpact, byFrees, bySize);
  for (const onePerLane of [true, false]) {
    for (const task of candidates) {
      if (chosen.length === PICKS_PER_STRATEGY) break;
      if (chosen.includes(task) || (onePerLane && chosen.some((other) => other.lane === task.lane))) continue;
      const needed = resourcesNeeded(task);
      if (needed.some((resource) => taken.has(resource))) continue;
      chosen.push(task);
      for (const resource of needed) taken.add(resource);
    }
  }
  return chosen;
}

function count(amount: number, word: string): string {
  return `${amount} ${word}${amount === 1 ? '' : 's'}`;
}

function easyLead(task: TaskView): string {
  const size = task.size ? SIZE_WORD[task.size] : 'No size yet';
  const frees = task.freesCount > 0 ? `, frees ${task.freesCount}` : '';
  if (task.lane === 'you') return frees ? `${size}${frees}, needs you` : `${size}, but it needs you`;
  if (task.lane === 'cloud') return `${size}, and Claude can do it alone${frees}`;
  return `${size}, runs on the Mac${frees}`;
}

function unblocksLead(task: TaskView, place: number): string {
  const frees = count(task.freesCount, 'task');
  if (place === 0) return `Unblocks the most: ${frees}`;
  const where = { cloud: 'Claude in the cloud', mac: 'runs on the Mac', you: 'needs you' }[task.lane];
  return `${place === 1 ? 'Next' : 'Then'}: ${frees}, ${where}`;
}
