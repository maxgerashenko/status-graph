/** The latest updates of one issue: its comments and what its pull requests did. */
import type { ProjectConfig, TaskDetails, Update } from '../../shared/types.ts';
import { createGitHubApi, type ApiPull, type GitHubApi, type GitHubOptions } from './api.ts';
import { plainText } from './markdown.ts';
import { closedIssueNumbers } from './pulls.ts';

const MAXIMUM_UPDATES = 6;
const MAXIMUM_TEXT_CHARACTERS = 200;
const MAXIMUM_LINKED_PULLS = 3;

interface ApiComment {
  body: string | null;
  created_at: string;
}

function shortText(markdown: string): string {
  const withoutMarks = markdown.replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/^\s*(#{1,6}|[-*+>]|\[[ xX]\])\s+/gm, '');
  const characters = Array.from(plainText(withoutMarks));
  if (characters.length <= MAXIMUM_TEXT_CHARACTERS) return characters.join('');
  return `${characters.slice(0, MAXIMUM_TEXT_CHARACTERS - 1).join('').trimEnd()}…`;
}

async function commentUpdates(api: GitHubApi, path: string, from: Update['from']): Promise<Update[]> {
  const comments = await api.getAll<ApiComment>(path);
  return comments
    .map((comment) => ({ from, at: comment.created_at, text: shortText(comment.body ?? '') }))
    .filter((update) => update.text);
}

function pullStateUpdate(pull: ApiPull): Update {
  const [word, at] = pull.merged_at
    ? ['Merged', pull.merged_at]
    : pull.state === 'closed'
      ? ['Closed', pull.closed_at ?? pull.updated_at]
      : [pull.draft ? 'Draft' : 'Open', pull.updated_at];
  return { from: 'Pull request', at, text: shortText(`${word} #${pull.number}: ${pull.title}`) };
}

export async function readDetails(project: ProjectConfig, number: number, options: GitHubOptions): Promise<TaskDetails> {
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('That is not an issue number.');
  const api = createGitHubApi(options);
  const repositoryPath = `repos/${project.repository}`;
  try {
    const recentPulls = await api.get<ApiPull[]>(`${repositoryPath}/pulls?state=all&sort=updated&direction=desc&per_page=100`);
    const linkedPulls = recentPulls
      .filter((pull) => closedIssueNumbers(pull.body ?? '', project.repository).includes(number))
      .slice(0, MAXIMUM_LINKED_PULLS);
    const updateLists = await Promise.all([
      commentUpdates(api, `${repositoryPath}/issues/${number}/comments`, 'Issue'),
      ...linkedPulls.map((pull) => commentUpdates(api, `${repositoryPath}/issues/${pull.number}/comments`, 'Pull request')),
    ]);
    const updates = [...updateLists.flat(), ...linkedPulls.map(pullStateUpdate)]
      .sort((first, second) => second.at.localeCompare(first.at))
      .slice(0, MAXIMUM_UPDATES);
    return { number, updates };
  } catch (error) {
    throw new Error(`GitHub could not be read. ${(error as Error).message}`);
  }
}
