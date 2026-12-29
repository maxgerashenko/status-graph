/**
 * Read requests to the owner's own `claude` command line over its stdin (no model call, no credentials read here).
 * These requests are not documented; only ever send ones that read.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { asRecord } from './safeValues.ts';

const ANSWER_TIMEOUT_MS = 25_000;
/** With any of these set the CLI thinks it runs inside a session and does not answer. */
const SESSION_MARKERS = [
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_REMOTE_SESSION_ID',
  'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_BRIDGE_SESSION_ID',
];
/** No hooks (ours would report this call as a thread), no connectors, nothing saved. */
const ARGUMENTS = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}',
];

export type ReadRequest =
  | { subtype: 'list_cloud_sessions' }
  | { subtype: 'get_cloud_session'; session_id: string }
  | { subtype: 'get_cloud_session_transcript'; session_id: string; limit: number; cursor?: string };

export interface ClaudeControl {
  /** The answer's body; rejects when the command line refuses, fails or stays silent. */
  ask: (request: ReadRequest) => Promise<Record<string, unknown>>;
  close: () => void;
}

export interface ControlOptions {
  claudeCommand: string;
  spawnProcess?: typeof spawn;
}

function childEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const name of SESSION_MARKERS) delete environment[name];
  // A login service starts without USER, and the CLI then cannot find its sign-in.
  environment.USER ??= os.userInfo().username;
  return environment;
}

interface Waiting {
  done: (body: Record<string, unknown> | null) => void;
  timer: NodeJS.Timeout;
}

export function openClaudeControl(options: ControlOptions): ClaudeControl {
  const child = (options.spawnProcess ?? spawn)(options.claudeCommand, ARGUMENTS, {
    cwd: os.homedir(), env: childEnvironment(), stdio: ['pipe', 'pipe', 'ignore'],
  });
  const waiting = new Map<string, Waiting>();
  let buffer = '';
  let isGone = false;
  const settle = (requestId: string, body: Record<string, unknown> | null) => {
    const entry = waiting.get(requestId);
    if (!entry) return;
    waiting.delete(requestId);
    clearTimeout(entry.timer);
    entry.done(body);
  };
  const giveUp = () => {
    isGone = true;
    for (const requestId of [...waiting.keys()]) settle(requestId, null);
  };
  child.on('error', giveUp);
  child.on('close', giveUp);
  child.stdin?.on('error', () => { /* it exited early; "close" settles */ });
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) readAnswer(line, settle);
  });
  return {
    ask(request) {
      const requestId = `status-graph-${randomUUID()}`;
      return new Promise((resolve, reject) => {
        const fail = () => reject(new Error(`the claude command did not answer ${request.subtype}`));
        if (isGone) return fail();
        const timer = setTimeout(() => settle(requestId, null), ANSWER_TIMEOUT_MS);
        waiting.set(requestId, { timer, done: (body) => (body ? resolve(body) : fail()) });
        child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`);
      });
    },
    close() {
      giveUp();
      child.kill();
    },
  };
}

function readAnswer(line: string, settle: (requestId: string, body: Record<string, unknown> | null) => void): void {
  try {
    const message = asRecord(JSON.parse(line));
    const response = message?.type === 'control_response' ? asRecord(message.response) : null;
    if (typeof response?.request_id !== 'string') return;
    const body = asRecord(response.response);
    const isOk = response.subtype === 'success' && (body?.status === undefined || body.status === 'ok');
    settle(response.request_id, isOk ? body : null);
  } catch {
    // Not JSON: the command line also prints other lines.
  }
}
