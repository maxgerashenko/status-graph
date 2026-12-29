/** The questions that wait for the owner, and writing one answer back to GitHub. */
import { createHash } from 'node:crypto';
import type { ActionResult, AnswerRequest, ProjectConfig, PullRequest, Question, Task } from '../../shared/types.ts';
import { createGitHubApi, type ApiIssue, type ApiPull, type GitHubApi, type GitHubOptions } from './api.ts';
import { tickBox, unansweredBlocks } from './openQuestions.ts';
import { toPullRequest } from './pulls.ts';
import { toTask } from './tasks.ts';

const MERGE_OPTION = 'Merge it';
const NOT_YET_OPTION = 'Not yet';
const CHANGED: ActionResult = { ok: false, problem: 'This question has changed. Update the page and try again.' };
const NOT_CONFIRMED: ActionResult = { ok: false, problem: 'GitHub did not confirm the answer. Check it on GitHub.' };
const PLAN_BRANCH = /^plan\/issues-\d+(-\d+)*$/;

function fingerprintOf(...parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

function toOption(text: string): Question['options'][number] {
  const recommended = /\brecommended\b/i.test(text) && !/\bnot recommended\b/i.test(text);
  return { label: text.replace(/\s*\(recommended\)/i, '').trim(), recommended };
}

function issueQuestions(task: Task): Question[] {
  return task.openQuestions.map(({ question, options }, index) => ({
    id: `issue:${task.number}:${index}`,
    kind: 'issue',
    number: task.number,
    issueNumbers: [task.number],
    question,
    options: options.map(toOption).sort((first, second) => Number(second.recommended) - Number(first.recommended)),
    fingerprint: fingerprintOf(task.number, question, options),
    url: task.url,
  }));
}

/**
 * Careful on purpose: only a pull request that nothing else will merge and that has nothing left to check.
 * The project's rules let `auto-review` and plan pull requests merge by themselves.
 */
function waitsForMergeAnswer(pull: PullRequest, tasks: Task[]): boolean {
  if (pull.draft || pull.saysWait || pull.userSteps.length > 0) return false;
  if (pull.labels.includes('auto-review') || pull.labels.includes('conflict-stuck')) return false;
  if (pull.labels.includes('auto') && PLAN_BRANCH.test(pull.branch)) return false;
  // An open question on its issue comes first, and may itself be the merge question.
  return !tasks.some((task) => pull.closesIssues.includes(task.number) && task.openQuestions.length > 0);
}

function mergeQuestion(pull: PullRequest): Question {
  const question = `Pull request #${pull.number} is ready: ${pull.title}. Merge it?`;
  return {
    id: `merge:${pull.number}`,
    kind: 'merge',
    number: pull.number,
    issueNumbers: pull.closesIssues,
    question,
    options: [MERGE_OPTION, NOT_YET_OPTION].map((label) => ({ label, recommended: false })),
    fingerprint: fingerprintOf(pull.number, pull.headSha, question),
    url: pull.url,
  };
}

export function buildQuestions(tasks: Task[], pullRequests: PullRequest[]): Question[] {
  return [
    ...tasks.flatMap(issueQuestions),
    ...pullRequests.filter((pull) => waitsForMergeAnswer(pull, tasks)).map(mergeQuestion),
  ];
}

async function answerIssue(api: GitHubApi, project: ProjectConfig, number: number, request: AnswerRequest): Promise<ActionResult> {
  const path = `repos/${project.repository}/issues/${number}`;
  const issue = await api.get<ApiIssue>(path);
  if (issue.state !== 'open' || issue.pull_request) return CHANGED;
  const matching = issueQuestions(toTask(issue, project))
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => question.fingerprint === request.fingerprint);
  // Matched by fingerprint: the position moves when an earlier question gets answered.
  const found = matching.find(({ question }) => question.id === request.questionId) ?? matching[0];
  if (!found) return CHANGED;
  const body = issue.body ?? '';
  const chosen = unansweredBlocks(body)[found.index]!.options.filter(
    (option) => toOption(option.text).label === request.optionLabel,
  );
  if (chosen.length !== 1) return CHANGED;
  const newBody = tickBox(body, chosen[0]!.lineIndex);
  const saved = await api.send<{ body?: string }>('PATCH', path, { body: newBody });
  return saved.body === newBody ? { ok: true } : NOT_CONFIRMED;
}

async function answerMerge(api: GitHubApi, project: ProjectConfig, number: number, request: AnswerRequest): Promise<ActionResult> {
  const repositoryPath = `repos/${project.repository}`;
  const apiPull = await api.get<ApiPull>(`${repositoryPath}/pulls/${number}`);
  if (apiPull.state !== 'open') return CHANGED;
  const pull = toPullRequest(apiPull, project.repository);
  const closedIssues = await Promise.all(
    pull.closesIssues.map((issueNumber) => api.get<ApiIssue>(`${repositoryPath}/issues/${issueNumber}`)),
  );
  const openTasks = closedIssues.filter((issue) => issue.state === 'open').map((issue) => toTask(issue, project));
  const question = buildQuestions(openTasks, [pull]).find((candidate) => candidate.id === request.questionId);
  if (question?.fingerprint !== request.fingerprint) return CHANGED;
  if (request.optionLabel === NOT_YET_OPTION) return { ok: true };
  if (request.optionLabel !== MERGE_OPTION) return CHANGED;
  const comment = `merge #${number}`;
  const saved = await api.send<{ id?: number; body?: string }>('POST', `${repositoryPath}/issues/${number}/comments`, {
    body: comment,
  });
  return saved.id && saved.body === comment ? { ok: true } : NOT_CONFIRMED;
}

export async function sendAnswer(project: ProjectConfig, request: AnswerRequest, options: GitHubOptions): Promise<ActionResult> {
  const id = /^(?:issue:(\d+):\d+|merge:(\d+))$/.exec(request.questionId);
  if (!id) return CHANGED;
  const api = createGitHubApi(options);
  try {
    return id[1]
      ? await answerIssue(api, project, Number(id[1]), request)
      : await answerMerge(api, project, Number(id[2]), request);
  } catch (error) {
    return { ok: false, problem: `GitHub could not be reached. ${(error as Error).message}` };
  }
}
