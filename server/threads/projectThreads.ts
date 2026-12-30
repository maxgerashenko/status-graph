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
/** How many threads are asked who sends to them, when the chat has been replaced. */
const THREADS_ASKED_FOR_NEW_CHAT = 5;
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
  const chatsPath = `${options.filePath}.chats`;
  try {
    const hubId = asSessionId(options.hubSessionId);
    const projectTag = tagsOf(await readSession(control, hubId)).find((tag) => tag.startsWith('config:hearth-made-for-project:'));
    if (!projectTag) throw new Error('the given session is not the chat of a project');
    // The configured chat and the ones that replaced it, oldest first, so that the newest listing wins.
    const chats = [...new Set([hubId, ...loadIds(chatsPath)])];
    const known = loadIds(options.filePath);
    const resolvedAt = new Map<string, number>();
    for (const chat of chats) for (const id of await readChat(control, chat, resolvedAt)) known.add(id);
    chats.forEach((chat) => known.delete(chat));
    const sessions = new Map<string, Record<string, unknown>>();
    // One at a time: a long list must not flood the service.
    for (const id of [...known]) {
      const session = await readSession(control, id).catch(() => null);
      if (!session) continue;
      const tags = tagsOf(session);
      // Other sessions that the chat happens to mention are forgotten.
      if (!THREAD_TAGS.some((tag) => tags.includes(tag)) || !tags.includes(projectTag)) known.delete(id);
      else sessions.set(id, session);
    }
    saveIds(options.filePath, known);
    const newer = await findNewerChat(control, chats.at(-1)!, sessions, projectTag);
    if (newer) saveIds(chatsPath, new Set([...chats.slice(1), newer]));
    const threads = [...sessions]
      .filter(([id, session]) => session.lifecycle_status !== 'archived' && !isResolved(session, resolvedAt.get(id)))
      .map(([id, session]) => toRawThread(id, session, options.repository));
    const oldest = Date.now() - KEEP_QUIET_THREADS_MS;
    return threads.filter((thread) => thread.state === 'working' || Date.parse(thread.updatedAt) >= oldest);
  } finally {
    control.close();
  }
}

/**
 * A project replaces its chat now and then and leaves no pointer in the old one. The new chat sends messages
 * to threads, so it is named in their transcripts.
 */
async function findNewerChat(
  control: ClaudeControl, latest: string, threads: Map<string, Record<string, unknown>>, projectTag: string,
): Promise<string | null> {
  if ((await readSession(control, latest)).lifecycle_status !== 'archived') return null;
  const recent = [...threads]
    .filter(([, session]) => tagsOf(session).includes('hearth-thread'))
    .sort((a, b) => String(b[1].updated_at).localeCompare(String(a[1].updated_at)))
    .slice(0, THREADS_ASKED_FOR_NEW_CHAT);
  const named = new Set<string>();
  for (const [threadId] of recent) {
    for (const id of await readChat(control, threadId, new Map()).catch(() => [])) named.add(id);
  }
  named.delete(latest);
  for (const id of named) {
    if (threads.has(id)) continue;
    const session = await readSession(control, id).catch(() => null);
    const tags = session ? tagsOf(session) : [];
    if (session && session.lifecycle_status !== 'archived' && tags.includes('hearth-overview') && tags.includes(projectTag)) return id;
  }
  return null;
}

function asSessionId(id: string): string {
  return id.replace(/^cse_/, 'session_');
}

/**
 * The thread ids that a transcript names. The thread listings in it also say when a thread was resolved, which
 * the session itself does not; the transcript runs from old to new, so the newest listing wins.
 */
async function readChat(control: ClaudeControl, sessionId: string, resolvedAt: Map<string, number>): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const body = await control.ask({ subtype: 'get_cloud_session_transcript', session_id: sessionId, limit: PAGE_SIZE, ...(cursor && { cursor }) });
    for (const [id] of JSON.stringify(body).matchAll(SESSION_ID)) ids.add(asSessionId(id));
    for (const text of textsIn(body)) noteListings(text, resolvedAt);
    const next = asText(body.next_cursor);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return ids;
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
