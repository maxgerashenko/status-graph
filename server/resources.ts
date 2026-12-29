import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PullRequest, Resource, ResourceUser, Thread } from '../shared/types.ts';
import type { RunCommand } from './interfaces.ts';
import { isProcessAlive, shortLine } from './threads/safeValues.ts';

const TEST_SUITES = [
  { script: 'mac_e2e_status.py', lockFolder: 'e2e', name: 'Browser tests' },
  { script: 'mac_python_status.py', lockFolder: 'python', name: 'Python tests' },
];

/** Who uses each shared thing right now, as far as this Mac records it. */
export async function readResources(options: {
  macCacheFolder: string; pullRequests: PullRequest[]; threads: Thread[]; runCommand?: RunCommand;
}): Promise<Resource[]> {
  const [lmStudio, macTests] = await Promise.all([
    readLmStudio(path.join(os.homedir(), '.pixel-agents', 'office')),
    readMacTests(options.macCacheFolder, options.pullRequests, options.runCommand),
  ]);
  return [
    { id: 'merge', name: 'Your merge', known: true, users: findWaitingMerges(options.pullRequests, options.threads) },
    { id: 'lm-studio', name: 'LM Studio', ...lmStudio },
    { id: 'mac-tests', name: 'Mac tests', ...macTests },
    { id: 'database', name: 'Database', known: false, users: [] },
    { id: 'deploy', name: 'Deploy', known: false, users: [] },
  ];
}

function findWaitingMerges(pullRequests: PullRequest[], threads: Thread[]): ResourceUser[] {
  return pullRequests
    .filter((pullRequest) => !pullRequest.draft && !pullRequest.saysWait)
    .map((pullRequest) => {
      const thread = threads.find((candidate) => candidate.branch === pullRequest.branch)
        ?? threads.find((candidate) => candidate.issueNumbers.some((number) => pullRequest.closesIssues.includes(number)));
      return {
        label: shortLine(`PR #${pullRequest.number}: ${pullRequest.title}`, 100),
        issueNumbers: pullRequest.closesIssues,
        threadId: thread?.id ?? null,
        state: 'waits-for-you' as const,
      };
    });
}

/** Calls handed to a local model leave a file named after their process. Other use of LM Studio is not recorded. */
async function readLmStudio(officeFolder: string): Promise<Pick<Resource, 'known' | 'users'>> {
  let labels: string[];
  try {
    labels = (await readdir(officeFolder)).filter((label) => label.startsWith('Local_'));
  } catch {
    return { known: false, users: [] };
  }
  const users: ResourceUser[] = [];
  for (const label of labels.sort()) {
    const calls = await readdir(path.join(officeFolder, label, '.calls')).catch(() => []);
    for (const _call of calls.filter((name) => isProcessAlive(Number(name)))) {
      users.push({ label: `${label.slice('Local_'.length)} is answering`, issueNumbers: [], threadId: null, state: 'working' });
    }
  }
  return { known: true, users };
}

interface RunningProcess {
  id: number;
  parentId: number;
  command: string;
}

async function readMacTests(
  macCacheFolder: string, pullRequests: PullRequest[], givenRunCommand?: RunCommand,
): Promise<Pick<Resource, 'known' | 'users'>> {
  const runCommand = givenRunCommand ?? (await import('./runCommand.ts')).runCommand;
  let processes: RunningProcess[];
  try {
    processes = parseProcesses(await runCommand('ps', ['-axww', '-o', 'pid=,ppid=,command=']));
  } catch {
    return { known: false, users: [] };
  }
  const users: ResourceUser[] = [];
  for (const suite of TEST_SUITES) {
    const lockHolders = await readLockUsers(path.join(macCacheFolder, suite.lockFolder, 'run.lock'), runCommand);
    users.push(...findSuiteUsers(suite, processes, lockHolders, pullRequests));
  }
  return { known: true, users };
}

function parseProcesses(output: string): RunningProcess[] {
  return output.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
    return match ? [{ id: Number(match[1]), parentId: Number(match[2]), command: match[3] ?? '' }] : [];
  });
}

/** Also finds runs that the webhook listener does inside its own process. lsof fails when nobody has the file open. */
async function readLockUsers(lockPath: string, runCommand: RunCommand): Promise<number[]> {
  try {
    return (await runCommand('lsof', ['-t', '--', lockPath])).split('\n').map(Number).filter((id) => id > 0);
  } catch {
    return [];
  }
}

/** One run holds the suite's lock and the others wait. The holder is the one that has started its test commands. */
function findSuiteUsers(
  suite: (typeof TEST_SUITES)[number], processes: RunningProcess[], lockHolders: number[], pullRequests: PullRequest[],
): ResourceUser[] {
  const scriptRun = new RegExp(`python[\\d.]*\\s+(?:\\S*/)?(?:scripts/)?${suite.script.replace('.', '\\.')}(?:\\s|$)`, 'i');
  // `uv run` shows the same command as its Python child: keep only the child.
  const matching = processes.filter((candidate) => scriptRun.test(candidate.command));
  const scripts = matching.filter((candidate) => !matching.some((other) => other.parentId === candidate.id));
  const scriptIds = new Set(matching.map((candidate) => candidate.id));
  const others = processes.filter((candidate) => lockHolders.includes(candidate.id) && !scriptIds.has(candidate.id));
  const runs = [...scripts, ...others];
  const holder = runs.find((run) => processes.some((other) => other.parentId === run.id)) ?? runs[0];
  return runs.map((run) => ({
    ...describeRun(suite.name, run.command, pullRequests),
    threadId: null,
    state: run === holder ? 'working' as const : 'waiting' as const,
  }));
}

function describeRun(suiteName: string, command: string, pullRequests: PullRequest[]): { label: string; issueNumbers: number[] } {
  const number = Number(command.match(/--pull-request[= ](\d+)/)?.[1]);
  const commit = command.match(/--commit[= ]([0-9a-f]{7,40})/)?.[1];
  const pullRequest = pullRequests.find((candidate) => candidate.number === number || (commit && candidate.headSha.startsWith(commit)));
  let subject = '';
  if (number) subject = ` for PR #${number}`;
  else if (commit) subject = ` for commit ${commit.slice(0, 7)}`;
  return { label: `${suiteName}${subject}`, issueNumbers: pullRequest?.closesIssues ?? [] };
}
