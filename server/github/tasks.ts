/** Turns one open issue into a task. */
import type { ProjectConfig, Step, Task } from '../../shared/types.ts';
import type { ApiIssue } from './api.ts';
import { CHECKBOX_LINE, plainText, withoutCommentsAndCode, withoutCommentsAndCodeBlocks } from './markdown.ts';
import { parseOpenQuestions } from './openQuestions.ts';

const BODY_START_CHARACTERS = 4000;

export function parseBlockedBy(body: string): number[] {
  const section = /^##[ \t]+Blocked by[ \t]*$([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/im.exec(withoutCommentsAndCode(body));
  const text = section?.[1]?.trim() ?? '';
  // "none (the script merged in PR #5)" names a number but no blocker.
  if (/^[-*\s]*none\b/i.test(text)) return [];
  const numbers = [...text.matchAll(/(?<![\w/.-])#(\d+)\b/g)].map((match) => Number(match[1]));
  return [...new Set(numbers)];
}

function readSteps(body: string): Step[] {
  // Inline code stays: it is often the point of a step.
  const outsideQuestions = withoutCommentsAndCodeBlocks(body).replace(
    /^## Open questions[ \t]*$[\s\S]*?(?=^## |(?![\s\S]))/im,
    '',
  );
  return outsideQuestions.split('\n').flatMap((line) => {
    const box = CHECKBOX_LINE.exec(line);
    return box ? [{ text: plainText(box[2]!), done: box[1] !== ' ' }] : [];
  });
}

function mappedLabel<Value>(labels: string[], mapping: Record<string, Value>): Value | null {
  const found = labels.find((label) => Object.hasOwn(mapping, label));
  return found === undefined ? null : mapping[found]!;
}

/** `openBlockers` still lists every named number; `linkTasks` keeps the open ones. */
export function toTask(issue: ApiIssue, project: ProjectConfig): Task {
  const body = (issue.body ?? '').replace(/\r\n/g, '\n');
  const labels = issue.labels.map((label) => label.name);
  return {
    number: issue.number,
    title: issue.title,
    url: issue.html_url,
    labels,
    lane: mappedLabel(labels, project.laneLabels),
    size: mappedLabel(labels, project.sizeLabels),
    milestone: issue.milestone?.title ?? null,
    assignees: (issue.assignees ?? []).map((assignee) => assignee.login),
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    bodyStart: Array.from(body).slice(0, BODY_START_CHARACTERS).join(''),
    openBlockers: parseBlockedBy(body),
    waitingBehind: [],
    steps: readSteps(body),
    openQuestions: parseOpenQuestions(body),
  };
}

function everythingBehind(start: number, directlyWaiting: Map<number, number[]>): number[] {
  const found = new Set<number>();
  const toVisit = [start];
  while (toVisit.length > 0) {
    for (const waiting of directlyWaiting.get(toVisit.pop()!) ?? []) {
      if (!found.has(waiting)) {
        found.add(waiting);
        toVisit.push(waiting);
      }
    }
  }
  found.delete(start);
  return [...found].sort((first, second) => first - second);
}

export function linkTasks(tasks: Task[]): Task[] {
  const openNumbers = new Set(tasks.map((task) => task.number));
  const directlyWaiting = new Map<number, number[]>();
  const linked = tasks.map((task) => ({
    ...task,
    openBlockers: task.openBlockers.filter((number) => number !== task.number && openNumbers.has(number)),
  }));
  for (const task of linked) {
    for (const blocker of task.openBlockers) {
      directlyWaiting.set(blocker, [...(directlyWaiting.get(blocker) ?? []), task.number]);
    }
  }
  return linked.map((task) => ({ ...task, waitingBehind: everythingBehind(task.number, directlyWaiting) }));
}
