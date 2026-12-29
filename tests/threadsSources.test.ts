import type { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ProjectConfig, PullRequest, RawThread, Task } from '../shared/types.ts';
import { readCloudThreads } from '../server/threads/cloudThreads.ts';
import { matchThreads } from '../server/threads/matchThreads.ts';
import { readPickerRuns } from '../server/threads/pickerRuns.ts';

describe('readPickerRuns', () => {
  it('lists live runs only', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'picker-'));
    const write = (name: string, content: unknown) => writeFileSync(path.join(folder, name), JSON.stringify(content));
    write('mac-4.json', { kind: 'mac', numbers: [4], pid: process.pid, started_at: '2030-01-01T00:00:00Z' });
    write('plan.json', { kind: 'plan', numbers: [], pid: process.pid });
    write('dead.json', { kind: 'build', numbers: [5], pid: 999_999_999 });
    writeFileSync(path.join(folder, 'broken.json'), '{');
    const runs = await readPickerRuns(folder, 'acme/widgets');
    rmSync(folder, { recursive: true });
    expect(runs.map((run) => [run.id, run.lane, run.statedIssueNumbers])).toEqual([
      ['picker:mac-4', 'mac', [4]],
      ['picker:plan', 'cloud', []],
    ]);
    expect(await readPickerRuns(folder, 'acme/widgets')).toEqual([]);
  });
});

function fakeClaude(answer: (requestId: string) => object) {
  const seen: { args?: string[]; env?: NodeJS.ProcessEnv } = {};
  const spawnProcess = ((_command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
    Object.assign(seen, { args, env: options.env });
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => true });
    child.stdin.once('data', (line) => {
      const { request_id: requestId } = JSON.parse(String(line));
      child.stdout.write('noise\n');
      child.stdout.write(`${JSON.stringify({ type: 'control_response', response: answer(requestId) })}\n`);
    });
    return child;
  }) as unknown as typeof spawn;
  return { spawnProcess, seen };
}

describe('readCloudThreads', () => {
  it('counts an idle session that is blocked on the owner as needing them', async () => {
    const now = new Date().toISOString();
    const ended = (category: string) => ({ status_category: category, needs_action: `do the ${category} thing`, recent_action: 'did it' });
    const { spawnProcess } = fakeClaude((requestId) => ({
      subtype: 'success',
      request_id: requestId,
      response: {
        status: 'ok',
        sessions: [
          { id: 'session_1', status: 'idle', updated_at: now, any_name: ended('blocked') },
          { id: 'session_2', status: 'idle', updated_at: now, any_name: ended('completed') },
          { id: 'session_3', status: 'idle', updated_at: now, status_category: 'blocked' },
          { id: 'session_4', status: 'running', updated_at: now, any_name: ended('blocked') },
          { id: 'session_5', status: 'idle', updated_at: '2000-01-01T00:00:00Z', any_name: ended('blocked') },
        ],
      },
    }));
    const threads = await readCloudThreads({ claudeCommand: 'claude', spawnProcess });
    expect(threads.map((thread) => [thread.id, thread.state])).toEqual([
      ['claude-ai:session_1', 'needs-you'],
      ['claude-ai:session_2', 'finished'],
      ['claude-ai:session_3', 'needs-you'],
      ['claude-ai:session_4', 'working'],
    ]);
    expect(threads[0]?.lastText).toBe('do the blocked thing');
  });

  it('maps sessions and keeps hooks and connectors off', async () => {
    const now = new Date().toISOString();
    const { spawnProcess, seen } = fakeClaude((requestId) => ({
      subtype: 'success',
      request_id: requestId,
      response: {
        status: 'ok',
        sessions: [
          { id: 'cse_1', title: 'Lamp', status: 'requires_action', updated_at: now, repository: { owner: 'acme', name: 'widgets' }, branch: 'b' },
          { id: 'session_2', status: 'idle', updated_at: '2000-01-01T00:00:00Z' },
          { id: 'session_3', status: 'archived', updated_at: now },
        ],
      },
    }));
    const threads = await readCloudThreads({ claudeCommand: 'claude', spawnProcess });
    expect(threads).toMatchObject([
      { id: 'claude-ai:cse_1', state: 'needs-you', url: 'https://claude.ai/code/session_1', repository: 'acme/widgets', branch: 'b' },
    ]);
    expect(threads).toHaveLength(1);
    expect(seen.args).toContain('--strict-mcp-config');
    expect(seen.args).toContain('{"disableAllHooks":true}');
    expect(seen.env?.USER).toBeTruthy();
  });

  it('rejects when the command answers with an error', async () => {
    const { spawnProcess } = fakeClaude((requestId) => ({ subtype: 'error', request_id: requestId }));
    await expect(readCloudThreads({ claudeCommand: 'claude', spawnProcess })).rejects.toThrow('no list');
  });
});

describe('matchThreads', () => {
  const project = { repository: 'acme/widgets', folderNames: ['widgets'] } as ProjectConfig;
  const tasks = [3, 4, 5].map((number) => ({ number }) as Task);
  const pullRequests = [{ number: 40, branch: 'lamp', closesIssues: [4] } as PullRequest];
  const thread = (more: Partial<RawThread>): RawThread => ({
    id: 'x', source: 'mac', lane: 'mac', title: 'Paint the door', state: 'working', branch: null, updatedAt: '', url: null,
    lastText: null, statedIssueNumbers: [], repository: 'Acme/Widgets', cwd: null, ...more,
  });
  const numbersFor = (more: Partial<RawThread>) => matchThreads([thread(more)], tasks, pullRequests, project)[0]?.issueNumbers;

  it('uses stated numbers, then branch, then title', () => {
    expect(numbersFor({ statedIssueNumbers: [3], branch: 'lamp', title: '#5' })).toEqual([3]);
    expect(numbersFor({ branch: 'lamp', title: '#5' })).toEqual([4]);
    expect(numbersFor({ branch: 'feature/5-door' })).toEqual([5]);
    expect(numbersFor({ title: 'Look at PR 40 and issue 3' })).toEqual([4, 3]);
    expect(numbersFor({ title: 'Paint 3 doors #99', branch: 'main' })).toEqual([]);
  });

  it('drops other repositories, unknown folders and picker hook reports', () => {
    const kept = matchThreads([
      thread({ id: 'other', repository: 'acme/else' }),
      thread({ id: 'folder', repository: null, cwd: '/home/u/widgets/.claude/worktrees/a' }),
      thread({ id: 'unknown', repository: null, cwd: '/home/u/notes' }),
      thread({ id: 'picker-hook', cwd: '/home/u/.cache/mac-picker/main' }),
    ], tasks, pullRequests, project);
    expect(kept.map((each) => each.id)).toEqual(['folder']);
    expect(kept[0]).not.toHaveProperty('cwd');
  });

  it('shows a Remote Control session once', () => {
    const url = 'https://claude.ai/code/session_1';
    const merged = matchThreads(
      [thread({ id: 'mac:a', url }), thread({ id: 'claude-ai:b', source: 'claude-ai', url, title: 'Named #3' })],
      tasks, pullRequests, project,
    );
    expect(merged).toMatchObject([{ id: 'mac:a', title: 'Named #3', issueNumbers: [3] }]);
  });
});
