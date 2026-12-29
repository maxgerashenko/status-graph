import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MacThreads } from '../server/threads/macThreads.ts';

let folder: string;
let time: Date;
const HOUR = 60 * 60_000;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'mac-threads-'));
  time = new Date('2030-01-01T10:00:00Z');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const store = () => new MacThreads({ filePath: path.join(folder, 'threads.json'), now: () => time });
const hook = (threads: MacThreads, name: string, more: object = {}) =>
  threads.receiveHook({ session_id: 's1', hook_event_name: name, ...more });

describe('MacThreads', () => {
  it('follows a thread from prompt to finish and keeps it across restarts', () => {
    const threads = store();
    expect(threads.status().ok).toBe(false);
    hook(threads, 'SessionStart', { source: 'startup' });
    hook(threads, 'UserPromptSubmit', { prompt: 'Fix the lamp #12\nmore', bridge_session_id: 'session_ab1' });
    expect(threads.list()[0]).toMatchObject({
      id: 'mac:s1', state: 'working', title: 'Fix the lamp #12', url: 'https://claude.ai/code/session_ab1', lane: 'mac',
    });
    hook(threads, 'Stop', { last_assistant_message: 'Which lamp?' });
    expect(store().list()[0]).toMatchObject({ state: 'finished', lastText: 'Which lamp?' });
    expect(threads.status()).toMatchObject({ ok: true, lastWorkedAt: time.toISOString() });
  });

  it('shows needs-you for questions and permissions until that agent goes on', () => {
    const threads = store();
    hook(threads, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Red or blue?' }] } });
    hook(threads, 'PermissionRequest', { tool_name: 'AskUserQuestion' });
    hook(threads, 'PostToolUse', { agent_id: 'helper', tool_name: 'Read' });
    expect(threads.list()[0]).toMatchObject({ state: 'needs-you', lastText: 'Red or blue?', url: null });
    hook(threads, 'PostToolUse', { tool_name: 'AskUserQuestion' });
    expect(threads.list()[0]).toMatchObject({ state: 'working', lastText: null });
    hook(threads, 'PermissionRequest', { tool_name: 'Bash' });
    expect(threads.list()[0]?.state).toBe('needs-you');
    hook(threads, 'PreToolUse', { tool_name: 'ExitPlanMode' });
    expect(threads.list()[0]?.lastText).toBe('Waits for you to approve a plan.');
  });

  it('ignores malformed and unknown reports', () => {
    const threads = store();
    for (const payload of [null, 'x', [], {}, { session_id: 's1' }, { session_id: 's1', hook_event_name: 'Other' }]) {
      threads.receiveHook(payload);
    }
    expect(threads.list()).toEqual([]);
  });

  it('drops empty sessions, stops silent ones and forgets old ones', () => {
    const threads = store();
    hook(threads, 'SessionStart');
    hook(threads, 'SessionEnd');
    expect(threads.list()).toEqual([]);
    hook(threads, 'UserPromptSubmit', { prompt: 'Paint' });
    time = new Date(time.getTime() + 4 * HOUR);
    expect(threads.list()[0]?.state).toBe('stopped');
    hook(threads, 'SessionEnd');
    time = new Date(time.getTime() + 25 * HOUR);
    expect(threads.list()).toEqual([]);
  });

  it('reads branch and repository from the folder', () => {
    mkdirSync(path.join(folder, '.git'));
    writeFileSync(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/feature/7-lamp\n');
    writeFileSync(path.join(folder, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:acme/widgets.git\n');
    const threads = store();
    hook(threads, 'UserPromptSubmit', { prompt: '<note>', cwd: folder });
    expect(threads.list()[0]).toMatchObject({ branch: 'feature/7-lamp', repository: 'acme/widgets', title: path.basename(folder) });
  });
});

describe('hook script', () => {
  const script = path.resolve(__dirname, '../hooks/status-graph-hook.mjs');
  const run = (input: string) => new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, [script], { env: { HOME: folder, CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_z' } });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => resolve({ code, output }));
    child.stdin.end(input);
  });
  const settings = (port: number) => {
    mkdirSync(path.join(folder, '.status-graph'), { recursive: true });
    writeFileSync(path.join(folder, '.status-graph', 'config.json'), JSON.stringify({ port }));
    writeFileSync(path.join(folder, '.status-graph', 'secrets.json'), JSON.stringify({ hookKey: 'k1' }));
  };

  it('posts the trimmed event with the key and bridge id', async () => {
    let received: { headers: IncomingHttpHeaders; url?: string; body: string } | null = null;
    const server = createServer((incoming, answer) => {
      let body = '';
      incoming.on('data', (chunk) => { body += chunk; });
      incoming.on('end', () => {
        received = { headers: incoming.headers, url: incoming.url, body };
        answer.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    settings((server.address() as { port: number }).port);
    const result = await run(JSON.stringify({ session_id: 's', hook_event_name: 'Stop', tool_input: { content: 'big' } }));
    server.close();
    expect(result).toEqual({ code: 0, output: '' });
    expect(received!.url).toBe('/api/hook');
    expect(received!.headers['x-status-graph-key']).toBe('k1');
    expect(JSON.parse(received!.body)).toEqual({ session_id: 's', hook_event_name: 'Stop', bridge_session_id: 'session_z' });
  });

  it('stays silent and succeeds without settings, server or valid input', async () => {
    expect(await run('{}')).toEqual({ code: 0, output: '' });
    settings(1);
    expect(await run('{}')).toEqual({ code: 0, output: '' });
    expect(await run('not json')).toEqual({ code: 0, output: '' });
  });
});
