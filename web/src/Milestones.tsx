/** Which milestones are included: the list in the side menu and the line above the map. */
import { useState } from 'react';
import { NO_MILESTONE_KEY, type AppState } from '../../shared/types.ts';
import { percent, plural } from './format.ts';
import { Icon, PATHS } from './icons.tsx';

interface Row {
  key: string;
  name: string;
  open: number;
  /** Share of its issues that are closed. */
  done: number;
}

function rowsOf(state: AppState): Row[] {
  const rows = state.milestones.map((milestone) => ({
    key: milestone.title,
    name: milestone.title,
    open: milestone.openCount,
    done: percent(milestone.closedCount, milestone.openCount + milestone.closedCount),
  }));
  const without = state.filter.withoutMilestone;
  return without > 0 ? [...rows, { key: NO_MILESTONE_KEY, name: 'No milestone', open: without, done: 0 }] : rows;
}

function counts(state: AppState, leftOut: string[]) {
  const withIssues = rowsOf(state).filter((row) => row.open > 0);
  return { included: withIssues.filter((row) => !leftOut.includes(row.key)).length, total: withIssues.length };
}

/** "12" when nothing is left out, "2/12" otherwise. */
export function includedCount(state: AppState, leftOut: string[]): string {
  const { included, total } = counts(state, leftOut);
  return included === total ? `${total}` : `${included}/${total}`;
}

interface MilestonesProps {
  state: AppState;
  leftOut: string[];
  onLeftOut: (leftOut: string[]) => void;
}

export function Milestones({ state, leftOut, onLeftOut }: MilestonesProps) {
  const [showEmpty, setShowEmpty] = useState(false);
  const rows = rowsOf(state);
  const toggle = (key: string) => onLeftOut(leftOut.includes(key) ? leftOut.filter((each) => each !== key) : [...leftOut, key]);
  return (
    <>
      <div className="milestone-tools">
        <div className="switch" role="group" aria-label="Which milestones to include">
          <button aria-pressed={!rows.some((row) => leftOut.includes(row.key))} onClick={() => onLeftOut([])}><span>All</span></button>
          <button aria-pressed={rows.length > 0 && rows.every((row) => leftOut.includes(row.key))}
            onClick={() => onLeftOut(rows.map((row) => row.key))}><span>None</span></button>
        </div>
        <button className="empty-switch" role="switch" aria-checked={showEmpty} aria-label="Show empty milestones"
          onClick={() => setShowEmpty(!showEmpty)}>
          Show empty<span aria-hidden="true" className="track"><span /></span>
        </button>
      </div>
      <div className="milestones">
        {rows.filter((row) => showEmpty || row.open > 0).map((row) => {
          const included = !leftOut.includes(row.key);
          return (
            <button key={row.key} role="checkbox" aria-checked={included} className="milestone" onClick={() => toggle(row.key)}>
              <span className="tick">{included && <Icon path={PATHS.tick} size={14} width={3} />}</span>
              <Icon path={PATHS.milestone} size={14} />
              <span className="clip">{row.name}</span>
              <span className="pill">{row.open}</span>
              <span className="done" aria-hidden="true" style={{ width: `${row.done}%` }} />
            </button>
          );
        })}
      </div>
      {rows.length === 0 && <div className="small">No milestones.</div>}
    </>
  );
}

interface LeftOutProps {
  state: AppState;
  leftOut: string[];
  onShowAll: () => void;
  onOpen: () => void;
}

export function LeftOutLine({ state, leftOut, onShowAll, onOpen }: LeftOutProps) {
  const hidden = state.filter.leftOut.length;
  if (hidden === 0) return null;
  const { included, total } = counts(state, leftOut);
  const needing = state.filter.needingYou;
  return (
    <>
      <div className="left-out" data-testid="left-out">
        <button className="left-out-count" onClick={onOpen}>{included} of {total} milestones</button>
        <span>{plural(hidden, 'issue')} left out{needing > 0 && `, ${needing} ${needing === 1 ? 'needs' : 'need'} you`}</span>
        <button className="text-button" onClick={onShowAll}>Show all</button>
      </div>
      {state.tasks.length === 0 && <div className="nothing-included">No open issues to show. Tick a milestone that has some, or press All.</div>}
    </>
  );
}
