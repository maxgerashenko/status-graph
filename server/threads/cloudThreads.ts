import type { RawThread, ThreadState } from '../../shared/types.ts';
import { openClaudeControl, type ControlOptions } from './claudeControl.ts';
import { asRecord, asText, sessionUrl, shortLine } from './safeValues.ts';

/** Older idle sessions are history, not threads. */
const KEEP_QUIET_SESSIONS_MS = 14 * 24 * 60 * 60_000;
const STATES: Record<string, ThreadState> = {
  running: 'working', pending: 'working', requires_action: 'needs-you', idle: 'finished', failed: 'stopped',
};

/** The owner's claude.ai sessions, asked from their own `claude` command line (no model call). */
export async function readCloudThreads(options: ControlOptions): Promise<RawThread[]> {
  const sessions = await askForSessions(options);
  const oldest = Date.now() - KEEP_QUIET_SESSIONS_MS;
  return sessions
    .map(toRawThread)
    .filter((thread) => thread !== null)
    .filter((thread) => thread.state === 'working' || thread.state === 'needs-you' || Date.parse(thread.updatedAt) >= oldest);
}

async function askForSessions(options: ControlOptions): Promise<unknown[]> {
  const control = openClaudeControl(options);
  try {
    const { sessions } = await control.ask({ subtype: 'list_cloud_sessions' });
    if (!Array.isArray(sessions)) throw new Error('the claude command gave no list of sessions');
    return sessions;
  } finally {
    control.close();
  }
}

function toRawThread(session: unknown): RawThread | null {
  const row = asRecord(session);
  const id = asText(row?.id);
  const state = STATES[asText(row?.status) ?? ''];
  if (!row || !id || !state) return null;
  const repository = asRecord(row.repository);
  const owner = asText(repository?.owner);
  const name = asText(repository?.name);
  const summary = asText(row.summary);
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
