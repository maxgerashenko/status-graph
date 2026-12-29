/** Turns "what is chosen" into the words and links shown about it. */
import type { AppState, Question, Resource, TaskView, Thread } from '../../shared/types.ts';
import { joinNumbers, percent, plural, safeUrl } from './format.ts';
import type { Selection } from './props.ts';

export interface Subject {
  title: string;
  why: string;
  task: TaskView | null;
  thread: Thread | null;
  question: Question | null;
  progress: { percent: number; text: string } | null;
  /** The coloured line: what the thread says, or what to start with. */
  note: { text: string; tone: 'warn' | 'accent' | 'muted' };
  link: { url: string; label: 'Open issue' | 'Open milestone' } | null;
  /** What to do next, in one sentence. */
  next: string;
}

export const REASON_NAMES: Record<TaskView['reason'], string> = {
  decision: 'Your decision', resource: 'Shared resource', blocked: 'Another issue', idle: 'Not started', working: 'Working',
};

export function findTask(state: AppState, number: number | null | undefined): TaskView | null {
  return state.tasks.find((task) => task.number === number) ?? null;
}

export function threadsOfTask(state: AppState, task: TaskView): Thread[] {
  const threads = state.threads.filter((thread) => task.threadIds.includes(thread.id));
  return [...threads].sort((a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you'));
}

export function questionFor(state: AppState, numbers: number[]): Question | null {
  return state.questions.find((question) => question.issueNumbers.some((number) => numbers.includes(number))) ?? null;
}

export function resourceName(state: AppState, id: TaskView['waitsForResource']): string {
  return state.resources.find((resource) => resource.id === id)?.name ?? 'a shared resource';
}

export function reasonSentence(state: AppState, task: TaskView): string {
  const question = questionFor(state, [task.number]);
  switch (task.reason) {
    case 'decision': return question?.kind === 'merge' ? 'Needs you: merge it.' : 'Needs your decision.';
    case 'resource': return `Waits for ${resourceName(state, task.waitsForResource)}.`;
    case 'working': return 'Working now.';
    case 'blocked': return `Waits for ${joinNumbers(task.blockedBy)}.`;
    case 'idle': return 'Not started yet. Nothing blocks it.';
  }
}

export function stepsProgress(task: TaskView): Subject['progress'] {
  if (task.steps.length === 0) return null;
  const done = task.steps.filter((step) => step.done).length;
  const share = percent(done, task.steps.length);
  return { percent: share, text: `${done} of ${task.steps.length} steps, ${share}%` };
}

function threadNote(thread: Thread | null, question: Question | null): Subject['note'] {
  if (question) return { text: question.question, tone: 'warn' };
  if (!thread) return { text: 'No Claude thread yet', tone: 'muted' };
  const fallback = {
    'needs-you': 'It asks you something.', finished: 'Finished. Your turn.', working: 'Working.', stopped: 'Stopped.',
  }[thread.state];
  const asks = thread.state === 'needs-you' || thread.state === 'finished';
  return { text: thread.lastText ?? fallback, tone: asks ? 'warn' : 'accent' };
}

function nextStep(state: AppState, task: TaskView | null, thread: Thread | null, question: Question | null): string {
  if (question) return question.question;
  if (thread?.state === 'needs-you') return 'Answer in the thread.';
  if (!task) return thread ? threadNote(thread, null).text : 'Nothing to do here.';
  switch (task.reason) {
    case 'decision': return 'Open the issue and decide.';
    case 'resource': return `Nothing for you. It goes on when ${resourceName(state, task.waitsForResource)} is free.`;
    case 'working': return 'Nothing for you. It is working.';
    case 'blocked': return 'Finish the issues it waits for.';
    case 'idle': return 'Start it. Nothing blocks it.';
  }
}

const EMPTY: Subject = {
  title: 'Nothing chosen', why: 'Tap a task or a thread.', task: null, thread: null, question: null, progress: null,
  note: { text: '', tone: 'muted' }, link: null, next: 'Tap a task or a thread.',
};

function issueLink(task: TaskView | null): Subject['link'] {
  const url = safeUrl(task?.url);
  return url ? { url, label: 'Open issue' } : null;
}

/** A task, a thread, or a thread together with the task it leads to. */
function describeWork(state: AppState, task: TaskView | null, thread: Thread | null, title: string, numbers: number[]): Subject {
  const question = questionFor(state, numbers);
  const frees = !task ? '' : task.freesCount ? ` Frees ${plural(task.freesCount, 'later task')}.` : ' No task waits on it.';
  return {
    title: task ? `#${task.number} ${task.title}` : title,
    why: task ? reasonSentence(state, task) + frees : 'No issue yet.',
    task,
    thread,
    question,
    progress: task ? stepsProgress(task) : null,
    note: threadNote(thread, question),
    link: issueLink(task),
    next: nextStep(state, task, thread, question),
  };
}

function describeTask(state: AppState, number: number): Subject {
  const task = findTask(state, number);
  if (!task) return EMPTY;
  return describeWork(state, task, threadsOfTask(state, task)[0] ?? null, task.title, [task.number]);
}

function describeRow(state: AppState, id: string): Subject {
  const row = state.mainThreads.flatMap((main) => main.rows).find((candidate) => candidate.id === id);
  if (!row) return EMPTY;
  const thread = state.threads.find((candidate) => candidate.id === row.threadId) ?? null;
  const question = questionFor(state, row.issueNumbers);
  const number = question?.issueNumbers.find((candidate) => row.issueNumbers.includes(candidate)) ?? row.issueNumbers[0];
  return describeWork(state, findTask(state, number), thread, row.title, row.issueNumbers);
}

function describeMain(state: AppState, id: string): Subject {
  const main = state.mainThreads.find((candidate) => candidate.id === id);
  if (!main) return EMPTY;
  if (main.issueNumber !== null) return describeTask(state, main.issueNumber);
  return { ...EMPTY, title: main.title, why: plural(main.rows.length, 'thread') + ' here.', next: 'Tap one of its threads.' };
}

function describeMilestone(state: AppState, title: string): Subject {
  const milestone = state.milestones.find((candidate) => candidate.title === title);
  if (!milestone) return EMPTY;
  const tasks = state.tasks.filter((task) => task.milestone === title);
  const lanes = [['you', 'you'], ['cloud', 'cloud'], ['mac', 'Mac']] as const;
  const split = lanes.map(([lane, word]) => `${tasks.filter((task) => task.lane === lane).length} ${word}`).join(', ');
  const waiting = tasks.filter((task) => task.blockedBy.length > 0).length;
  const first = tasks.filter((task) => task.blockedBy.length === 0).sort((a, b) => b.freesCount - a.freesCount)[0];
  const total = milestone.openCount + milestone.closedCount;
  const note = first ? `Start with: #${first.number} ${first.title}` : '';
  const url = safeUrl(milestone.url);
  return {
    ...EMPTY,
    title,
    why: `${plural(milestone.openCount, 'issue')} left: ${split}. ${waiting} of them wait on another task.`,
    progress: { percent: percent(milestone.closedCount, total), text: `${milestone.closedCount} of ${total} closed` },
    note: { text: note, tone: 'accent' },
    link: url ? { url, label: 'Open milestone' } : null,
    next: note || 'Nothing is ready to start.',
  };
}

export const USER_STATES = { working: 'Working', waiting: 'Waiting', 'waits-for-you': 'Waits for you' } as const;

function describeResource(resource: Resource): Subject {
  const why = !resource.known ? 'Not known who uses it.'
    : resource.users.length === 0 ? 'Nothing uses it now.'
      : resource.users.map((user) => `${user.label}: ${USER_STATES[user.state].toLowerCase()}`).join('. ') + '.';
  const waitsForYou = resource.users.some((user) => user.state === 'waits-for-you');
  return { ...EMPTY, title: resource.name, why, next: waitsForYou ? 'It waits for you.' : 'Nothing for you here.' };
}

export function describeSelection(state: AppState, selection: Selection | null): Subject {
  if (!selection) return EMPTY;
  switch (selection.kind) {
    case 'task': return describeTask(state, selection.number);
    case 'row': return describeRow(state, selection.id);
    case 'main': return describeMain(state, selection.id);
    case 'milestone': return describeMilestone(state, selection.title);
    case 'resource': {
      const resource = state.resources.find((candidate) => candidate.id === selection.id);
      return resource ? describeResource(resource) : EMPTY;
    }
    case 'reason': {
      const count = state.tasks.filter((task) => task.reason === selection.reason).length;
      return { ...EMPTY, title: REASON_NAMES[selection.reason], why: `${plural(count, 'task')} light up.`, next: 'Tap one of them.' };
    }
    case 'tasks': {
      const names = joinNumbers(selection.numbers);
      return { ...EMPTY, title: `${plural(selection.numbers.length, 'task')} side by side`, why: `${names} can run at the same time.`, next: 'Tap one of them.' };
    }
  }
}
