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
/** A resolved thread still writes for a moment; activity later than this has reopened it. */
const REOPENED_AFTER_MS = 2 * 60 * 60_000;
/** One thread of a thread listing: an object with no object inside. */
const LISTED_THREAD = /\{[^{}]*"session_id"[^{}]*\}/g;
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
    const chat = await readChat(control, hubId);
    for (const id of chat.ids) known.add(id);
    known.delete(hubId);
    const threads: RawThread[] = [];
    // One at a time: a long list must not flood the service.
    for (const id of [...known]) {
      const session = await readSession(control, id).catch(() => null);
      if (!session) continue;
      const tags = tagsOf(session);
      // Other sessions that the chat happens to mention are forgotten.
      if (!THREAD_TAGS.some((tag) => tags.includes(tag)) || !tags.includes(projectTag)) known.delete(id);
      else if (session.lifecycle_status !== 'archived' && !isResolved(session, chat.resolvedAt.get(id))) {
        threads.push(toRawThread(id, session, options.repository));
      }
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

/**
 * The thread ids that the chat names, and when each was resolved according to the thread listings in it.
 * The session itself does not say that. The transcript runs from old to new, so the newest listing wins.
 */
async function readChat(control: ClaudeControl, hubId: string): Promise<{ ids: Set<string>; resolvedAt: Map<string, number> }> {
  const ids = new Set<string>();
  const resolvedAt = new Map<string, number>();
  let cursor: string | undefined;
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const body = await control.ask({ subtype: 'get_cloud_session_transcript', session_id: hubId, limit: PAGE_SIZE, ...(cursor && { cursor }) });
    for (const [id] of JSON.stringify(body).matchAll(SESSION_ID)) ids.add(asSessionId(id));
    for (const text of textsIn(body)) noteListings(text, resolvedAt);
    const next = asText(body.next_cursor);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return { ids, resolvedAt };
}

function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [];
}

function noteListings(text: string, resolvedAt: Map<string, number>): void {
  for (const [found] of text.matchAll(LISTED_THREAD)) {
    let listed: Record<string, unknown> | null;
    try {
      listed = asRecord(JSON.parse(found));
    } catch {
      continue;
    }
    const id = asText(listed?.session_id);
    // Only a listing says how a thread stands; it always names the thread's title or state.
    if (!id || !(asText(listed?.title) ?? asText(listed?.state))) continue;
    const at = Date.parse(asText(listed?.resolved_at) ?? '');
    if (listed?.resolved === true && Number.isFinite(at)) resolvedAt.set(asSessionId(id), at);
    else resolvedAt.delete(asSessionId(id));
  }
}

function isResolved(session: Record<string, unknown>, resolvedAt: number | undefined): boolean {
  if (resolvedAt === undefined || session.status === 'running' || session.status === 'pending') return false;
  // `updated_at` also moves when nothing happens in the thread, so the last event counts where there is one.
  const lastActive = Date.parse(asText(session.last_event_at) ?? asText(session.updated_at) ?? '');
  return !(lastActive > resolvedAt + REOPENED_AFTER_MS);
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
