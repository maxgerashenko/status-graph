import type { AppState } from '../../shared/types.ts';
import { ago, failedSources } from './format.ts';

/** What could not be read, so old data is never taken for new. */
export function Notices({ state, unreachable }: { state: AppState; unreachable: boolean }) {
  const lines = failedSources(state).map((source) => {
    const worked = source.lastWorkedAt ? `Last worked ${ago(source.lastWorkedAt)}.` : 'It has not worked yet.';
    return `${source.problem ?? 'Something could not be read.'} ${worked}`;
  });
  if (unreachable) lines.unshift(`Your Mac does not answer. ${state.checkedAt ? `Showing what was read ${ago(state.checkedAt)}.` : ''}`);
  if (state.checkedAt === null) lines.unshift('Checking for the first time…');
  if (lines.length === 0) return null;
  return (
    <div className="notices" role="alert">
      {lines.map((line) => <div key={line}>{line}</div>)}
    </div>
  );
}
