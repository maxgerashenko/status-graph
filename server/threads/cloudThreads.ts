import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { RawThread, ThreadState } from '../../shared/types.ts';
import { asRecord, asText, sessionUrl, shortLine } from './safeValues.ts';

const ANSWER_TIMEOUT_MS = 25_000;
/** Older idle sessions are history, not threads. */
const KEEP_QUIET_SESSIONS_MS = 14 * 24 * 60 * 60_000;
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
const STATES: Record<string, ThreadState> = {
  running: 'working', pending: 'working', requires_action: 'needs-you', idle: 'finished', failed: 'stopped',
};

/** The owner's claude.ai sessions, asked from their own `claude` command line (no model call). */
export async function readCloudThreads(options: { claudeCommand: string; spawnProcess?: typeof spawn }): Promise<RawThread[]> {
  const sessions = await askForSessions(options.claudeCommand, options.spawnProcess ?? spawn);
  const oldest = Date.now() - KEEP_QUIET_SESSIONS_MS;
  return sessions
    .map((session) => {
      const thread = toRawThread(session);
      // Running, or stopped at a prompt: shown however old. A question left in text ages out like the rest.
      const status = asText(asRecord(session)?.status);
      return thread && { thread, isAsking: status === 'running' || status === 'pending' || status === 'requires_action' };
    })
    .filter((entry) => entry !== null)
    .filter(({ thread, isAsking }) => isAsking || Date.parse(thread.updatedAt) >= oldest)
    .map(({ thread }) => thread);
}

function childEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const name of SESSION_MARKERS) delete environment[name];
  // A login service starts without USER, and the CLI then cannot find its sign-in.
  environment.USER ??= os.userInfo().username;
  return environment;
}

function askForSessions(claudeCommand: string, spawnProcess: typeof spawn): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const requestId = `status-graph-${randomUUID()}`;
    const child = spawnProcess(claudeCommand, ARGUMENTS, {
      cwd: os.homedir(), env: childEnvironment(), stdio: ['pipe', 'pipe', 'ignore'],
    });
    let buffer = '';
    const finish = (sessions: unknown[] | null) => {
      clearTimeout(timer);
      child.kill();
      if (sessions) resolve(sessions);
      else reject(new Error('the claude command gave no list of sessions'));
    };
    const timer = setTimeout(() => finish(null), ANSWER_TIMEOUT_MS);
    child.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdin?.on('error', () => { /* it exited early; "close" settles */ });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const response = readResponse(line, requestId);
        if (!response) continue;
        const body = asRecord(response.response);
        const sessions = response.subtype === 'success' && body?.status === 'ok' && Array.isArray(body.sessions) ? body.sessions : null;
        finish(sessions);
        return;
      }
    });
    child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'list_cloud_sessions' } })}\n`);
  });
}

/** The answer to our request, or null for any other line. */
function readResponse(line: string, requestId: string): Record<string, unknown> | null {
  try {
    const message = asRecord(JSON.parse(line));
    const response = message?.type === 'control_response' ? asRecord(message.response) : null;
    return response?.request_id === requestId ? response : null;
  } catch {
    return null;
  }
}

/** The command line does not document the field's name, so it is found by what it holds. */
function turnEnding(row: Record<string, unknown>): Record<string, unknown> | null {
  if (row.status_category !== undefined) return row;
  return Object.values(row).map(asRecord).find((value) => value?.status_category !== undefined) ?? null;
}

function toRawThread(session: unknown): RawThread | null {
  const row = asRecord(session);
  const id = asText(row?.id);
  let state = STATES[asText(row?.status) ?? ''];
  if (!row || !id || !state) return null;
  const repository = asRecord(row.repository);
  const owner = asText(repository?.owner);
  const name = asText(repository?.name);
  const ending = turnEnding(row);
  // An idle session that asked for something in plain text is only told apart by how its last turn ended.
  if (state === 'finished' && ending?.status_category === 'blocked') state = 'needs-you';
  const summary = asText(ending?.needs_action) ?? asText(ending?.recent_action) ?? asText(row.summary);
  const updatedAt = Date.parse(asText(row.updated_at) ?? '');
  return {
    id: `claude-ai:${id}`,
    source: 'claude-ai',
    lane: 'cloud',
    title: shortLine(asText(row.title) ?? 'Cloud session', 120),
    state,
    branch: asText(row.branch),
    updatedAt: new Date(Number.isFinite(updatedAt) ? updatedAt : Date.now()).toISOString(),
    url: sessionUrl(id),
    lastText: summary ? shortLine(summary, 300) : null,
    statedIssueNumbers: [],
    repository: owner && name ? `${owner}/${name}` : null,
    cwd: null,
  };
}
