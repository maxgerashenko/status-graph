import type { AppState, SourceStatus } from '../../shared/types.ts';

/** Only https links are ever rendered: the addresses come from outside. */
export function safeUrl(url: string | null | undefined): string | null {
  return url?.startsWith('https://') ? url : null;
}

export function age(isoTime: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(isoTime)) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

export function ago(isoTime: string): string {
  const span = age(isoTime);
  return span === 'now' ? 'just now' : `${span} ago`;
}

export function shortDate(isoTime: string): string {
  return new Date(isoTime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function percent(done: number, total: number): number {
  return total === 0 ? 0 : Math.round((100 * done) / total);
}

export function joinNumbers(numbers: number[]): string {
  const names = numbers.map((number) => `#${number}`);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function failedSources(state: AppState): SourceStatus[] {
  return state.checkedAt === null ? [] : state.sources.filter((source) => !source.ok);
}
