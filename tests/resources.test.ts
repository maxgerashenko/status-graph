import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullRequest, Thread } from '../shared/types.ts';
import { readResources } from '../server/resources.ts';

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'resources-'));
  vi.stubEnv('HOME', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

const pullRequest = (more: Partial<PullRequest>) =>
  ({ number: 40, title: 'Add lamp', draft: false, saysWait: false, branch: 'lamp', headSha: 'abcdef1234', closesIssues: [4], ...more }) as PullRequest;
const read = (processList: string | null, pullRequests: PullRequest[] = [], threads: Thread[] = [], lockUsers = '') =>
  readResources({
    macCacheFolder: '/cache', pullRequests, threads,
    runCommand: async (command, args) => {
      if (command === 'ps' && processList !== null) return processList;
      if (command === 'lsof' && args.includes('/cache/e2e/run.lock') && lockUsers) return lockUsers;
      throw new Error('failed');
    },
  });

describe('readResources', () => {
  it('always returns the five in order, saying what it cannot know', async () => {
    const resources = await read(null);
    expect(resources.map((each) => [each.id, each.known])).toEqual([
      ['merge', true], ['lm-studio', false], ['mac-tests', false], ['database', false], ['deploy', false],
    ]);
  });

  it('lists pull requests that wait for the owner', async () => {
    const threads = [{ id: 'mac:a', branch: 'lamp', issueNumbers: [] } as unknown as Thread];
    const [merge] = await read('', [pullRequest({}), pullRequest({ number: 41, draft: true }), pullRequest({ number: 42, saysWait: true })], threads);
    expect(merge?.users).toEqual([{ label: 'PR #40: Add lamp', issueNumbers: [4], threadId: 'mac:a', state: 'waits-for-you' }]);
  });

  it('tells the running test run from the waiting ones', async () => {
    const processes = [
      ' 10 1 uv run python scripts/mac_e2e_status.py --pull-request 40',
      ' 11 10 /x/.venv/bin/python3 scripts/mac_e2e_status.py --pull-request 40',
      ' 12 11 npm run e2e',
      ' 20 1 /x/bin/python3 scripts/mac_e2e_status.py --commit 1234567890abcdef',
      ' 30 1 /x/bin/python3 scripts/mac_picker_wake.py',
      ' 40 1 vim scripts/mac_e2e_status.py',
    ].join('\n');
    const tests = (await read(processes, [pullRequest({})], [], '11\n30\n'))[2];
    expect(tests?.users.map((user) => [user.label, user.state, user.issueNumbers])).toEqual([
      ['Browser tests for PR #40', 'working', [4]],
      ['Browser tests for commit 1234567', 'waiting', []],
      ['Browser tests', 'waiting', []],
    ]);
  });

  it('sees local model calls that are still running', async () => {
    const calls = path.join(home, '.pixel-agents', 'office', 'Local_QWEN', '.calls');
    mkdirSync(calls, { recursive: true });
    writeFileSync(path.join(calls, String(process.pid)), '');
    writeFileSync(path.join(calls, '999999999'), '');
    const model = (await read(''))[1];
    expect(model).toMatchObject({ known: true, users: [{ label: 'QWEN is answering', state: 'working' }] });
  });
});
