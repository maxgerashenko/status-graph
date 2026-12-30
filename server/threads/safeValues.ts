/** Small readers for untrusted JSON and process facts, shared by the thread sources. */

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function shortLine(text: string, maximumLength: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > maximumLength ? `${line.slice(0, maximumLength - 3)}...` : line;
}

/** The title the desktop app gives a session it could not name. */
const GENERIC_TITLES = new Set(['Local session (from a project)']);
/** A file attached to a prompt, written as @"path"; the closing quote may be cut off. */
const ATTACHED_FILE = /@"[^"]*("|$)/g;

/** The title without attached file paths; null when nothing that names the thread is left. */
export function meaningfulTitle(title: string | null): string | null {
  const words = asText(title?.replace(ATTACHED_FILE, '').trim());
  return words && !GENERIC_TITLES.has(words) ? words : null;
}

/** A claude.ai link for a bridge or cloud session id; null when the id could not be part of a safe link. */
export function sessionUrl(sessionId: string | null): string | null {
  if (sessionId === null || !/^[A-Za-z0-9_-]+$/.test(sessionId)) return null;
  // The same session is "cse_x" inside its container and "session_x" in the web address.
  return `https://claude.ai/code/${sessionId.replace(/^cse_/, 'session_')}`;
}

export function isProcessAlive(processId: number): boolean {
  if (!Number.isInteger(processId) || processId <= 0) return false;
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
