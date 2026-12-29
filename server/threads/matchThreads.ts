import type { ProjectConfig, PullRequest, RawThread, Task, Thread } from '../../shared/types.ts';

/** Keeps the project's threads and says which open issues each surely belongs to. Never guesses from wording. */
export function matchThreads(threads: RawThread[], tasks: Task[], pullRequests: PullRequest[], project: ProjectConfig): Thread[] {
  const openNumbers = new Set(tasks.map((task) => task.number));
  return mergeSameSession(threads)
    .filter((thread) => belongsToProject(thread, project))
    .map((thread) => {
      const { statedIssueNumbers: _stated, repository: _repository, cwd: _cwd, ...shared } = thread;
      return { ...shared, issueNumbers: findIssueNumbers(thread, openNumbers, pullRequests) };
    });
}

/** A Mac thread with Remote Control on is also listed by claude.ai: keep the Mac one, which knows more. */
function mergeSameSession(threads: RawThread[]): RawThread[] {
  const macThreads = threads.filter((thread) => thread.source === 'mac');
  const cloudByUrl = new Map(threads.filter((thread) => thread.source === 'claude-ai' && thread.url).map((thread) => [thread.url, thread]));
  const merged = new Set<RawThread>();
  const completed = macThreads.map((thread) => {
    const twin = thread.url ? cloudByUrl.get(thread.url) : undefined;
    if (!twin) return thread;
    merged.add(twin);
    // The hooks cannot tell a question asked in text from a finished turn; claude.ai can.
    const asked = thread.state === 'finished' && twin.state === 'needs-you' ? { state: twin.state, lastText: twin.lastText } : {};
    return { ...thread, ...asked, title: twin.title, repository: thread.repository ?? twin.repository };
  });
  return [...completed, ...threads.filter((thread) => thread.source !== 'mac' && !merged.has(thread))];
}

function belongsToProject(thread: RawThread, project: ProjectConfig): boolean {
  const folders = thread.cwd?.split('/') ?? [];
  // The picker's own runs report through hooks too; they are already listed as picker runs.
  if (thread.source === 'mac' && thread.cwd?.includes('/.cache/mac-picker/')) return false;
  if (thread.repository) return thread.repository.toLowerCase() === project.repository.toLowerCase();
  return project.folderNames.some((name) => folders.includes(name));
}

/** The first source of numbers that names an open issue wins: stated, then branch or pull request, then title. */
function findIssueNumbers(thread: RawThread, openNumbers: Set<number>, pullRequests: PullRequest[]): number[] {
  const sources = [
    () => thread.statedIssueNumbers,
    () => numbersFromBranch(thread.branch, pullRequests),
    () => numbersFromTitle(thread.title, pullRequests),
  ];
  for (const read of sources) {
    const numbers = [...new Set(read())].filter((number) => openNumbers.has(number));
    if (numbers.length > 0) return numbers;
  }
  return [];
}

function numbersFromBranch(branch: string | null, pullRequests: PullRequest[]): number[] {
  if (!branch || branch === 'main' || branch === 'master') return [];
  const closed = pullRequests.filter((pullRequest) => pullRequest.branch === branch).flatMap((pullRequest) => pullRequest.closesIssues);
  if (closed.length > 0) return closed;
  // "issue-12-name" or "feature/12-name"; a date such as "2026-01-05" is not an issue number.
  const named = branch.match(/(?:^|\/|issue-)(\d{1,6})-(?!\d)/);
  return named ? [Number(named[1])] : [];
}

/** "#12" or "issue 12"; the number of a pull request stands for the issues it closes. */
function numbersFromTitle(title: string, pullRequests: PullRequest[]): number[] {
  const mentioned = [...title.matchAll(/(?:#|\bissue\s+#?|\bPR\s+#?)(\d{1,6})\b/gi)].map((match) => Number(match[1]));
  return mentioned.flatMap((number) => pullRequests.find((pullRequest) => pullRequest.number === number)?.closesIssues ?? [number]);
}
