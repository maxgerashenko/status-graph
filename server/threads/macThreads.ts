import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RawThread, SourceStatus, ThreadState } from '../../shared/types.ts';
import type { MacThreadStore } from '../interfaces.ts';
import { readGitFacts } from './gitFolder.ts';
import type { SessionFacts } from './macSessionFacts.ts';
import { asRecord, asText, meaningfulTitle, sessionUrl, shortLine } from './safeValues.ts';

const HOUR_MS = 60 * 60_000;
/** A session that died without a word must not stay "working" for ever. Long tool runs stay under this. */
const SILENT_WORKING_IS_STOPPED_AFTER_MS = 3 * HOUR_MS;
const DROP_STOPPED_AFTER_MS = 24 * HOUR_MS;
const DROP_ANY_AFTER_MS = 7 * 24 * HOUR_MS;
/** Tools that stop the run until the owner answers. */
const ASKING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

interface StoredThread {
  sessionId: string;
  bridgeSessionId: string | null;
  cwd: string | null;
  repository: string | null;
  branch: string | null;
  title: string | null;
  state: ThreadState;
  /** Which agent waits for the owner ("" is the main one), so that other agents' work does not hide it. */
  waitingAgent: string | null;
  lastText: string | null;
  updatedAt: string;
}

/** The threads of Claude Code on this Mac, as its hooks report them. */
export class MacThreads implements MacThreadStore {
  private readonly filePath: string;
  private readonly now: () => Date;
  private readonly readSessionFacts: () => Map<string, SessionFacts>;
  private readonly threads = new Map<string, StoredThread>();
  private lastReportAt: string | null = null;
  private saveFailed = false;

  constructor(options: { filePath: string; now?: () => Date; readSessionFacts?: () => Map<string, SessionFacts> }) {
    this.filePath = options.filePath;
    this.now = options.now ?? (() => new Date());
    this.readSessionFacts = options.readSessionFacts ?? (() => new Map());
    this.load();
  }

  receiveHook(payload: unknown): void {
    const report = asRecord(payload);
    const sessionId = asText(report?.session_id);
    const eventName = asText(report?.hook_event_name);
    if (!report || !sessionId || !eventName) return;
    const known = this.threads.get(sessionId);
    const thread = known ?? newThread(sessionId);
    if (!applyEvent(thread, eventName, report)) return;
    rememberFacts(thread, eventName, report);
    thread.updatedAt = this.now().toISOString();
    this.lastReportAt = thread.updatedAt;
    // A session that was opened and closed without a prompt is not a thread.
    if (eventName === 'SessionEnd' && !thread.title) this.threads.delete(sessionId);
    else this.threads.set(sessionId, thread);
    this.save();
  }

  list(): RawThread[] {
    this.dropOld();
    const facts = this.readSessionFacts();
    return [...this.threads.values()]
      .filter((thread) => !facts.get(thread.sessionId)?.isArchived)
      .map((thread) => this.toRawThread(thread, facts.get(thread.sessionId)));
  }

  status(): SourceStatus {
    let problem: string | null = null;
    if (this.saveFailed) problem = 'Mac threads could not be saved.';
    else if (this.lastReportAt === null) problem = 'No report from Claude Code on this Mac yet.';
    return { name: 'mac-threads', ok: problem === null, lastWorkedAt: this.lastReportAt, problem };
  }

  private toRawThread(thread: StoredThread, facts?: SessionFacts): RawThread {
    const silentFor = this.now().getTime() - Date.parse(thread.updatedAt);
    const isDead = thread.state === 'working' && silentFor > SILENT_WORKING_IS_STOPPED_AFTER_MS;
    return {
      id: `mac:${thread.sessionId}`,
      source: 'mac',
      lane: 'mac',
      title: titleOf(thread, facts),
      state: isDead ? 'stopped' : thread.state,
      branch: thread.branch,
      updatedAt: thread.updatedAt,
      url: sessionUrl(thread.bridgeSessionId ?? facts?.bridgeSessionId ?? null),
      lastText: thread.lastText,
      statedIssueNumbers: [],
      repository: thread.repository,
      cwd: thread.cwd,
    };
  }

  private dropOld(): void {
    const now = this.now().getTime();
    for (const [sessionId, thread] of this.threads) {
      const age = now - Date.parse(thread.updatedAt);
      const limit = thread.state === 'stopped' ? DROP_STOPPED_AFTER_MS : DROP_ANY_AFTER_MS;
      if (age > limit) this.threads.delete(sessionId);
    }
  }

  private load(): void {
    try {
      const saved = asRecord(JSON.parse(readFileSync(this.filePath, 'utf8')));
      this.lastReportAt = asText(saved?.lastReportAt);
      for (const entry of Array.isArray(saved?.threads) ? saved.threads : []) {
        const thread = asRecord(entry) as StoredThread | null;
        if (thread && asText(thread.sessionId) && asText(thread.updatedAt)) this.threads.set(thread.sessionId, thread);
      }
    } catch {
      // No file yet, or a damaged one: the next reports fill it again.
    }
  }

  private save(): void {
    this.dropOld();
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
      const partialPath = `${this.filePath}.${process.pid}.partial`;
      const content = { lastReportAt: this.lastReportAt, threads: [...this.threads.values()] };
      writeFileSync(partialPath, JSON.stringify(content), { mode: 0o600 });
      renameSync(partialPath, this.filePath);
      this.saveFailed = false;
    } catch {
      this.saveFailed = true;
    }
  }
}

/** The best name there is; the folder's name is the last resort, because the desktop app makes those up. */
function titleOf(thread: StoredThread, facts?: SessionFacts): string {
  const folder = thread.cwd ? path.basename(thread.cwd) : null;
  const named = facts?.title ?? meaningfulTitle(thread.title);
  return shortLine(named ?? branchWords(thread.branch, folder) ?? folder ?? 'Mac thread', 80);
}

/** "fix/lamp-stays-on" reads as "lamp stays on"; a main branch or one named after the folder says nothing. */
function branchWords(branch: string | null, folder: string | null): string | null {
  const last = branch?.split('/').at(-1);
  if (!last || last === folder || last === 'main' || last === 'master') return null;
  return last.replaceAll('-', ' ');
}

function newThread(sessionId: string): StoredThread {
  return {
    sessionId, bridgeSessionId: null, cwd: null, repository: null, branch: null, title: null,
    state: 'finished', waitingAgent: null, lastText: null, updatedAt: '',
  };
}

/** Changes state and last text for one event; false for events that say nothing about the thread. */
function applyEvent(thread: StoredThread, eventName: string, report: Record<string, unknown>): boolean {
  const agent = asText(report.agent_id) ?? '';
  switch (eventName) {
    case 'SessionStart':
      // Compacting happens in the middle of the work.
      if (report.source !== 'compact') setState(thread, 'finished');
      return true;
    case 'UserPromptSubmit':
      setState(thread, 'working');
      thread.lastText = null;
      return true;
    case 'PreToolUse':
      if (ASKING_TOOLS.has(asText(report.tool_name) ?? '')) askOwner(thread, agent, describeQuestion(report));
      else continueWork(thread, agent);
      return true;
    case 'PostToolUse':
    case 'PostToolUseFailure':
      continueWork(thread, agent);
      return true;
    case 'PermissionRequest': {
      const tool = asText(report.tool_name) ?? 'a tool';
      // The question itself is already known from PreToolUse.
      if (!ASKING_TOOLS.has(tool)) askOwner(thread, agent, `Asks to use ${shortLine(tool, 60)}.`);
      return true;
    }
    case 'Stop': {
      setState(thread, 'finished');
      const answer = asText(report.last_assistant_message);
      if (answer) thread.lastText = shortLine(answer, 300);
      return true;
    }
    case 'StopFailure':
    case 'SessionEnd':
      setState(thread, 'stopped');
      return true;
    default:
      return false;
  }
}

function setState(thread: StoredThread, state: ThreadState): void {
  thread.state = state;
  thread.waitingAgent = null;
}

function askOwner(thread: StoredThread, agent: string, question: string): void {
  thread.state = 'needs-you';
  thread.waitingAgent = agent;
  thread.lastText = question;
}

function continueWork(thread: StoredThread, agent: string): void {
  if (thread.state === 'needs-you' && thread.waitingAgent !== agent) return;
  if (thread.state === 'needs-you') thread.lastText = null;
  setState(thread, 'working');
}

function describeQuestion(report: Record<string, unknown>): string {
  if (report.tool_name === 'ExitPlanMode') return 'Waits for you to approve a plan.';
  const questions = asRecord(report.tool_input)?.questions;
  const question = asText(asRecord(Array.isArray(questions) ? questions[0] : null)?.question);
  return question ? shortLine(question, 300) : 'Asks you a question.';
}

/** Folder, link, branch and title, from whichever event carries them. */
function rememberFacts(thread: StoredThread, eventName: string, report: Record<string, unknown>): void {
  thread.bridgeSessionId = asText(report.bridge_session_id) ?? thread.bridgeSessionId;
  const cwd = asText(report.cwd);
  // Git files are read only on the rarer events, not on every tool call.
  if (cwd && (cwd !== thread.cwd || ['SessionStart', 'UserPromptSubmit', 'Stop'].includes(eventName))) {
    const facts = readGitFacts(cwd);
    thread.cwd = cwd;
    thread.branch = facts.branch;
    thread.repository = facts.repository;
  }
  const sessionTitle = asText(report.session_title);
  const prompt = asText(report.prompt);
  const ownWords = prompt && !prompt.trimStart().startsWith('<') ? meaningfulTitle(prompt) : null;
  if (meaningfulTitle(sessionTitle)) thread.title = shortLine(sessionTitle!, 80);
  // Prompts that start with "<" are notes from the program, not the owner's words.
  else if (!thread.title && ownWords) thread.title = shortLine(ownWords.split('\n')[0] ?? ownWords, 80);
}
