/**
 * Threads of a claude.ai project. The session list leaves them out, but each can be read by its id, and the
 * project chat's transcript names them.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RawThread, ThreadState } from '../../shared/types.ts';
import { openClaudeControl, type ClaudeControl, type ControlOptions } from './claudeControl.ts';
import { asRecord, asText, sessionUrl, shortLine } from './safeValues.ts';

const SESSION_ID = /\b(?:session|cse)_01[A-Za-z0-9]{22}\b/g;
/** A thread in the cloud, and one that a project runs on a computer of its owner. */
const THREAD_TAGS = ['hearth-thread', 'hearth-rc-child'];
const PAGE_SIZE = 1000;
const MOST_PAGES = 100;
const KEEP_QUIET_THREADS_MS = 14 * 24 * 60 * 60_000;
/** How the last turn ended, when it leaves something for the owner to do. */
const WAITS_FOR_OWNER = new Set(['need_input', 'blocked', 'review_ready']);

export interface ProjectThreadsOptions extends ControlOptions {
  /** Session id of the project chat. */
  hubSessionId: string;
  repository: string;
  /** Where the thread ids seen so far are kept: a long chat forgets its older ones. */
  filePath: string;
}

export async function readProjectThreads(options: ProjectThreadsOptions): Promise<RawThread[]> {
  const control = openClaudeControl(options);
  try {
    const hubId = asSessionId(options.hubSessionId);
    const projectTag = tagsOf(await readSession(control, hubId)).find((tag) => tag.startsWith('config:hearth-made-for-project:'));
    if (!projectTag) throw new Error('the given session is not the chat of a project');
    const known = loadIds(options.filePath);
    for (const id of await findIds(control, hubId)) known.add(id);
    known.delete(hubId);
    const threads: RawThread[] = [];
    // One at a time: a long list must not flood the service.
    for (const id of [...known]) {
      const session = await readSession(control, id).catch(() => null);
      if (!session) continue;
      const tags = tagsOf(session);
      // Other sessions that the chat happens to mention are forgotten.
      if (!THREAD_TAGS.some((tag) => tags.includes(tag)) || !tags.includes(projectTag)) known.delete(id);
      else if (session.lifecycle_status !== 'archived') threads.push(toRawThread(id, session, options.repository));
    }
    saveIds(options.filePath, known);
    const oldest = Date.now() - KEEP_QUIET_THREADS_MS;
    return threads.filter((thread) => thread.state === 'working' || Date.parse(thread.updatedAt) >= oldest);
  } finally {
    control.close();
  }
}

function asSessionId(id: string): string {
  return id.replace(/^cse_/, 'session_');
}

async function findIds(control: ClaudeControl, hubId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const body = await control.ask({ subtype: 'get_cloud_session_transcript', session_id: hubId, limit: PAGE_SIZE, ...(cursor && { cursor }) });
    for (const [id] of JSON.stringify(body).matchAll(SESSION_ID)) ids.add(asSessionId(id));
    const next = asText(body.next_cursor);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return ids;
}

/** The row sits in a named member of the answer; it is found by what it holds. */
async function readSession(control: ClaudeControl, id: string): Promise<Record<string, unknown>> {
  const body = await control.ask({ subtype: 'get_cloud_session', session_id: id });
  const row = [body, ...Object.values(body).map(asRecord)].find((value) => value && Array.isArray(value.tags));
  if (!row) throw new Error('the claude command gave no session');
  return row;
}

function tagsOf(session: Record<string, unknown>): string[] {
  return Array.isArray(session.tags) ? session.tags.filter((tag) => typeof tag === 'string') : [];
}

function stateOf(session: Record<string, unknown>, ending: string | null, needsAction: string | null): ThreadState {
  if (session.status === 'running' || session.status === 'pending') return 'working';
  if (session.status === 'requires_action' || needsAction || (ending && WAITS_FOR_OWNER.has(ending))) return 'needs-you';
  return session.status === 'failed' || ending === 'failed' ? 'stopped' : 'finished';
}

function toRawThread(id: string, session: Record<string, unknown>, repository: string): RawThread {
  const summary = asRecord(session.summary);
  const needsAction = asText(summary?.needs_action);
  const detail = needsAction ?? asText(summary?.status_detail);
  const updatedAt = Date.parse(asText(session.updated_at) ?? '');
  return {
    id: `claude-ai:${id}`,
    source: 'claude-ai',
    lane: 'cloud',
    title: shortLine(asText(session.title) ?? 'Project thread', 120),
    state: stateOf(session, asText(summary?.status_category), needsAction),
    branch: asText(session.branch),
    updatedAt: new Date(Number.isFinite(updatedAt) ? updatedAt : Date.now()).toISOString(),
    url: sessionUrl(id),
    lastText: detail ? shortLine(detail, 300) : null,
    statedIssueNumbers: [],
    repository,
    cwd: null,
  };
}

function loadIds(filePath: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveIds(filePath: string, ids: Set<string>): void {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const partialPath = `${filePath}.${process.pid}.partial`;
  writeFileSync(partialPath, JSON.stringify([...ids]), { mode: 0o600 });
  renameSync(partialPath, filePath);
}
