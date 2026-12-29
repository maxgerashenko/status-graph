/** Which issues light up for what the person has chosen. */
import type { AppState, ResourceId, TaskView } from '../../../shared/types.ts';
import type { Selection } from '../props.ts';

type Next = (task: TaskView) => number[];

/** The starting issues and everything reachable from them; safe with cycles. */
function reach(tasksByNumber: Map<number, TaskView>, start: number[], next: Next): Set<number> {
  const found = new Set<number>();
  const waiting = [...start];
  while (waiting.length > 0) {
    const task = tasksByNumber.get(waiting.pop()!);
    if (!task || found.has(task.number)) continue;
    found.add(task.number);
    waiting.push(...next(task));
  }
  return found;
}

function resourceNumbers(state: AppState, id: ResourceId): number[] {
  const users = state.resources.find((resource) => resource.id === id)?.users ?? [];
  const waiting = state.tasks.filter((task) => task.waitsForResource === id);
  return [...users.flatMap((user) => user.issueNumbers), ...waiting.map((task) => task.number)];
}

export function litTasks(state: AppState, selection: Selection | null): Set<number> {
  if (!selection) return new Set();
  const byNumber = new Map(state.tasks.map((task) => [task.number, task]));
  const behind = (start: number[]) => reach(byNumber, start, (task) => task.blocks);
  const only = (numbers: number[]) => new Set(numbers.filter((number) => byNumber.has(number)));
  const matching = (test: (task: TaskView) => boolean) => new Set(state.tasks.filter(test).map((task) => task.number));

  switch (selection.kind) {
    case 'task': {
      const ahead = reach(byNumber, [selection.number], (task) => task.blockedBy);
      return new Set([...behind([selection.number]), ...ahead]);
    }
    case 'row': {
      const row = state.mainThreads.flatMap((main) => main.rows).find((each) => each.id === selection.id);
      return behind(row?.issueNumbers ?? []);
    }
    case 'main': {
      const main = state.mainThreads.find((each) => each.id === selection.id);
      return only(main?.rows.flatMap((row) => row.issueNumbers) ?? []);
    }
    case 'milestone':
      return matching((task) => task.milestone === selection.title);
    case 'reason':
      return matching((task) => task.reason === selection.reason);
    case 'resource':
      return behind(resourceNumbers(state, selection.id));
    case 'tasks':
      return behind(selection.numbers);
  }
}
