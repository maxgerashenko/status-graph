/** Calls to GitHub's REST interface through the `gh` program. */
import type { RunCommand } from '../interfaces.ts';
import { runCommand as runRealCommand } from '../runCommand.ts';

const PAGE_SIZE = 100;
const MAXIMUM_PAGES = 50;

export interface GitHubOptions {
  ghCommand: string;
  runCommand?: RunCommand;
}

export interface GitHubApi {
  get<Answer>(path: string): Promise<Answer>;
  /** Every page of a list. */
  getAll<Item>(path: string): Promise<Item[]>;
  send<Answer>(method: 'PATCH' | 'POST', path: string, payload: object): Promise<Answer>;
}

/** The parts of GitHub's answers that are read here. */
export interface ApiLabelled {
  number: number;
  title: string;
  html_url: string;
  state?: string;
  body: string | null;
  labels: { name: string }[];
  updated_at: string;
}

export interface ApiIssue extends ApiLabelled {
  created_at: string;
  milestone: { title: string } | null;
  assignees: { login: string }[] | null;
  pull_request?: unknown;
}

export interface ApiPull extends ApiLabelled {
  draft?: boolean;
  head: { ref: string; sha: string };
  merged_at?: string | null;
  closed_at?: string | null;
}

function parseAnswer<Answer>(text: string): Answer {
  try {
    return JSON.parse(text) as Answer;
  } catch {
    // The parser's own message quotes the answer.
    throw new Error('The answer was not readable.');
  }
}

export function createGitHubApi({ ghCommand, runCommand = runRealCommand }: GitHubOptions): GitHubApi {
  const get = async <Answer>(path: string) => parseAnswer<Answer>(await runCommand(ghCommand, ['api', path]));
  return {
    get,
    async getAll<Item>(path: string) {
      const items: Item[] = [];
      const separator = path.includes('?') ? '&' : '?';
      for (let page = 1; page <= MAXIMUM_PAGES; page += 1) {
        const pageItems = await get<Item[]>(`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`);
        if (!Array.isArray(pageItems)) throw new Error('The answer was not a list.');
        items.push(...pageItems);
        if (pageItems.length < PAGE_SIZE) break;
      }
      return items;
    },
    async send<Answer>(method: 'PATCH' | 'POST', path: string, payload: object) {
      const args = ['api', '-X', method, path, '--input', '-'];
      return parseAnswer<Answer>(await runCommand(ghCommand, args, { stdin: JSON.stringify(payload) }));
    },
  };
}
