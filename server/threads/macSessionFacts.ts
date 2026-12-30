/**
 * What the Mac itself knows about a session and the hooks do not say: its title, its claude.ai id and whether
 * it was archived. These files are not documented, so anything unexpected in them is passed over.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { asRecord, asText } from './safeValues.ts';

export interface SessionFacts {
  title: string | null;
  bridgeSessionId: string | null;
  isArchived: boolean;
}

const READ_AGAIN_AFTER_MS = 30_000;
/** The title the desktop app gives a session it could not name. */
const GENERIC_TITLES = new Set(['Local session (from a project)']);

type Entry = { sessionId: string } & SessionFacts;

/** A reader of the facts by session id. Files that did not change are not opened again. */
export function macSessionFacts(home = homedir(), now: () => number = Date.now): () => Map<string, SessionFacts> {
  const opened = new Map<string, { changedAt: number; entry: Entry | null }>();
  let latest = new Map<string, SessionFacts>();
  let readAt: number | null = null;

  const readOnce = (filePath: string, toEntry: (row: Record<string, unknown>) => Entry | null): Entry | null => {
    try {
      const changedAt = statSync(filePath).mtimeMs;
      const before = opened.get(filePath);
      if (before?.changedAt === changedAt) return before.entry;
      const row = asRecord(JSON.parse(readFileSync(filePath, 'utf8')));
      const entry = row ? toEntry(row) : null;
      opened.set(filePath, { changedAt, entry });
      return entry;
    } catch {
      return null;
    }
  };

  return () => {
    if (readAt !== null && now() - readAt < READ_AGAIN_AFTER_MS) return latest;
    readAt = now();
    const facts = new Map<string, SessionFacts>();
    const add = (entry: Entry | null) => {
      if (!entry) return;
      const known = facts.get(entry.sessionId);
      // The first source to name a thing wins.
      facts.set(entry.sessionId, {
        title: known?.title ?? entry.title,
        bridgeSessionId: known?.bridgeSessionId ?? entry.bridgeSessionId,
        isArchived: (known?.isArchived ?? false) || entry.isArchived,
      });
    };
    const desktopFolder = path.join(home, 'Library/Application Support/Claude/claude-code-sessions');
    for (const filePath of filesIn(desktopFolder, 2, /^local_.*\.json$/)) add(readOnce(filePath, fromDesktop));
    // Only the .json files: the key files beside them are none of our business.
    for (const filePath of filesIn(path.join(home, '.claude/sessions'), 0, /^\d+\.json$/)) add(readOnce(filePath, fromRunning));
    latest = facts;
    return latest;
  };
}

function filesIn(folder: string, depth: number, wanted: RegExp): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
      const itemPath = path.join(folder, item.name);
      if (item.isDirectory()) return depth > 0 ? filesIn(itemPath, depth - 1, wanted) : [];
      return depth === 0 && wanted.test(item.name) ? [itemPath] : [];
    });
  } catch {
    return [];
  }
}

function fromDesktop(row: Record<string, unknown>): Entry | null {
  const sessionId = asText(row.cliSessionId);
  if (!sessionId) return null;
  const title = asText(row.title);
  const ids: unknown[] = Array.isArray(row.bridgeSessionIds) ? row.bridgeSessionIds : [];
  return {
    sessionId,
    title: title && !GENERIC_TITLES.has(title) ? title : null,
    bridgeSessionId: asText(ids.at(-1)),
    isArchived: row.isArchived === true,
  };
}

function fromRunning(row: Record<string, unknown>): Entry | null {
  const sessionId = asText(row.sessionId);
  if (!sessionId) return null;
  return {
    sessionId,
    // A "derived" name is only the folder's name again.
    title: row.nameSource === 'derived' ? null : asText(row.name),
    bridgeSessionId: asText(row.bridgeSessionId),
    isArchived: false,
  };
}
