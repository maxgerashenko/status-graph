/** The graph: main threads, their sub threads and the issues they lead to. */
import { useState } from 'react';
import type { MainThread, Resource, ResourceId, SubThread } from '../../../shared/types.ts';
import type { GraphProps } from '../props.ts';
import { IssueChip } from './IssueChip.tsx';
import { Bubble, Chevron, Icon, REASONS, RESOURCE_ICONS, ResourceMark } from './marks.tsx';
import { layoutThreadMap, type PlacedGroup, type PlacedRow, type ThreadLayout } from './threadLayout.ts';
import { Wires } from './Wires.tsx';
import './map.css';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function ThreadMap(props: GraphProps) {
  const { selection, lit, width } = props;
  const state = { ...props.state, mainThreads: withThreadRowsOnly(props.state.mainThreads) };
  const [shown, setShown] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const layout = layoutThreadMap(state, closed, width, selection, lit);
  const allOpen = !state.mainThreads.some((main) => closed.has(main.id));
  const tasks = new Map(state.tasks.map((task) => [task.number, task]));

  const toggleGroup = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    setClosed(next);
  };
  const toggleAll = () => {
    setShown(true);
    setClosed(new Set(allOpen ? state.mainThreads.map((main) => main.id) : []));
  };

  return (
    <section className={`threadMap${shown ? '' : ' isFolded'}`} aria-label="Threads" style={{ width }}>
      <div className="mapBar">
        <button type="button" className="mapTitle" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <Chevron open={shown} />{plural(state.threads.length, 'thread')}
        </button>
        <button type="button" className="mapLink" onClick={toggleAll}>{allOpen ? 'Close all' : 'Open all'}</button>
        {state.hiddenThreads > 0 && (
          <button type="button" className="mapLink" onClick={props.onShowHidden}>Show {state.hiddenThreads} hidden</button>
        )}
        <ResourceFilters {...props} />
      </div>
      <ReasonFilters {...props} />
      {shown && (
        <div className="mapScroll">
          {state.mainThreads.length === 0 && <p className="mapEmpty">No open threads.</p>}
          <div className="mapCanvas" style={{ height: layout.height, width }}>
            <Wires wires={layout.wires} width={width} height={layout.height} />
            {layout.groups.map((group) => (
              <Group key={group.main.id} group={group} layout={layout} onFold={() => toggleGroup(group.main.id)} {...props} />
            ))}
            {layout.rows.map((placed) => <ThreadButton key={placed.row.id} placed={placed} layout={layout} {...props} />)}
            {layout.chips.map((chip) => <IssueChip key={chip.key} chip={chip} task={tasks.get(chip.number)!} {...props} />)}
          </div>
        </div>
      )}
    </section>
  );
}

function ResourceFilters({ state, selection, onSelect }: GraphProps) {
  return (
    <div className="mapResources" role="group" aria-label="What threads wait for">
      <span className="mapHint">Waiting for</span>
      {state.resources.map((resource) => {
        const pressed = selection?.kind === 'resource' && selection.id === resource.id;
        const count = resource.known ? String(resource.users.length) : '?';
        return (
          <button type="button" key={resource.id} className="mapFilter" aria-pressed={pressed}
            aria-label={`${resource.name} ${resource.known ? count : 'not known'}`}
            onClick={() => onSelect({ kind: 'resource', id: resource.id })}>
            <span className={`mapPill ${resourceTone(resource)}`}>
              <Icon path={RESOURCE_ICONS[resource.id]} size={12} />{resource.name} <b>{count}</b>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function resourceTone(resource: Resource): string {
  if (resource.users.some((user) => user.state === 'waits-for-you')) return 'isWarn';
  return resource.users.length > 0 ? '' : 'isQuiet';
}

function ReasonFilters({ state, selection, onSelect }: GraphProps) {
  return (
    <div className="mapReasons" role="group" aria-label="Why it is stopped">
      <span className="mapHint">Why it is stopped</span>
      {REASONS.map(({ reason, name, mark, tint }) => {
        const pressed = selection?.kind === 'reason' && selection.reason === reason;
        // A thread without an open issue waits or works all the same.
        const loose = state.threads.filter((thread) => thread.issueNumbers.length === 0
          && thread.state === (reason === 'decision' ? 'needs-you' : reason === 'working' ? 'working' : null));
        const count = state.tasks.filter((task) => task.reason === reason).length + loose.length;
        return (
          <button type="button" key={reason} className="mapFilter" aria-pressed={pressed}
            onClick={() => onSelect({ kind: 'reason', reason })}>
            <span className="mapPill">
              <Icon path={mark} size={11} weight={3.4} stroke={pressed ? 'var(--page)' : tint} />{name} <b>{count}</b>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The map shows open threads only: issues that no thread works on stay in the lanes. */
function withThreadRowsOnly(mainThreads: MainThread[]): MainThread[] {
  return mainThreads
    .map((main) => ({ ...main, rows: main.rows.filter((row) => row.threadId !== null) }))
    .filter((main) => main.rows.length > 0);
}

/** The resources a set of users holds or waits for, one mark each. */
function marksOf(resources: Resource[], isMine: (threadId: string | null, issueNumbers: number[]) => boolean) {
  return resources.flatMap((resource) => {
    const mine = resource.users.filter((user) => isMine(user.threadId, user.issueNumbers));
    if (mine.length === 0) return [];
    return [{ id: resource.id as ResourceId, waits: mine.every((user) => user.state !== 'working') }];
  });
}

type GroupProps = GraphProps & { group: PlacedGroup; layout: ThreadLayout; onFold: () => void };

function Group({ group, layout, onFold, state, selection, lit, onSelect }: GroupProps) {
  const { main, y, closed, dots } = group;
  const { columns } = layout;
  const chosen = selection?.kind === 'main' && selection.id === main.id;
  const onPath = main.rows.some((row) => row.issueNumbers.some((number) => lit.has(number)));
  return (
    <>
      <button type="button" className="mapFold" aria-expanded={!closed} aria-label={`${closed ? 'Open' : 'Close'} ${main.title}`}
        style={{ top: y - 16 }} onClick={onFold}>
        <Chevron open={!closed} />
      </button>
      <MainButton main={main} state={state} onSelect={onSelect} look={chosen ? 'isChosen' : onPath ? 'isLit' : ''}
        chosen={chosen} style={{ left: columns.mainX, top: y - 14, width: columns.mainWidth }} />
      {closed && (
        <div className="mapDots" style={{ left: columns.subX, top: y - 14, width: layout.columns.chipX + columns.count * (columns.chipWidth + 8) - columns.subX }}>
          <span>{plural(new Set(main.rows.map((row) => row.threadId)).size, 'thread')}, {plural(dots.length, 'issue')}</span>
          {dots.map((isLit, index) => <i key={index} className={isLit ? 'mapDot isLit' : 'mapDot'} />)}
        </div>
      )}
    </>
  );
}

type MainButtonProps = Pick<GraphProps, 'state' | 'onSelect'> &
  { main: MainThread; look: string; chosen: boolean; style: React.CSSProperties };

function MainButton({ main, state, onSelect, look, chosen, style }: MainButtonProps) {
  const number = main.issueNumber;
  const marks = marksOf(state.resources, (_, numbers) => number !== null && numbers.includes(number));
  const suffix = number === null || main.title.includes(`#${number}`) ? '' : `#${number}`;
  return (
    <button type="button" className={`mapThread isMain ${look}`} style={style} title={main.title} aria-pressed={chosen}
      onClick={() => onSelect({ kind: 'main', id: main.id })}>
      <Bubble />
      <span className="mapCut">{main.title}</span>
      {suffix && <span>{suffix}</span>}
      {marks.map((mark) => <ResourceMark key={mark.id} id={mark.id} waits={false} size={13} />)}
    </button>
  );
}

type ThreadButtonProps = GraphProps & { placed: PlacedRow; layout: ThreadLayout };

function ThreadButton({ placed, layout, state, selection, onSelect }: ThreadButtonProps) {
  const { row, y } = placed;
  const thread = state.threads.find((each) => each.id === row.threadId);
  const chosen = selection?.kind === 'row' && selection.id === row.id;
  const look = chosen ? 'isChosen' : thread?.state === 'needs-you' ? 'isNeed' : thread ? '' : 'isNone';
  const marks = marksOf(state.resources, (threadId) => threadId !== null && threadId === row.threadId);
  return (
    <button type="button" className={`mapThread ${look}`} title={rowTitle(row, thread?.state)} aria-pressed={chosen}
      style={{ left: layout.columns.subX, top: y - 14, width: layout.columns.subWidth }}
      onClick={() => onSelect({ kind: 'row', id: row.id })}>
      {thread && <Bubble />}
      <span className="mapCut">{row.title}</span>
      {marks.map((mark) => <ResourceMark key={mark.id} id={mark.id} waits={mark.waits} size={13} />)}
    </button>
  );
}

function rowTitle(row: SubThread, threadState: string | undefined): string {
  return threadState === 'needs-you' ? `${row.title}. Needs you` : row.title;
}
