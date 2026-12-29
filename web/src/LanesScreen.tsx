import type { AppState, Lane, TaskView, Thread } from '../../shared/types.ts';
import { questionFor, resourceName, stepsProgress, threadsOfTask } from './describeSelection.ts';
import { safeUrl } from './format.ts';
import type { Selection } from './props.ts';

const LANES: { id: Lane; name: string; source: string }[] = [
  { id: 'cloud', name: 'Cloud lane', source: 'Threads that run in the cloud' },
  { id: 'mac', name: 'Mac lane', source: 'Threads and picker runs on this Mac' },
  { id: 'you', name: 'You', source: 'Your own tasks. Started when you assign yourself or open a thread for one.' },
];
const NOW_ORDER = { decision: 0, working: 1, resource: 2 } as const;
const NEXT_SHOWN = 5;

interface NowCard {
  key: string;
  label: string;
  needsYou: boolean;
  title: string;
  detail: string;
  percent: number | null;
  threadUrl: string | null;
  selection: Selection | null;
}

function nowLabel(state: AppState, task: TaskView, thread: Thread | undefined): string {
  if (task.reason === 'resource') return `Waits for ${resourceName(state, task.waitsForResource)}`;
  if (task.reason === 'working') return 'Working';
  if (questionFor(state, [task.number])?.kind === 'merge') return 'Waits for your merge';
  return thread?.state === 'needs-you' ? 'Your thread asks you a question' : 'Needs your answer';
}

function taskCards(state: AppState, lane: Lane): NowCard[] {
  return state.tasks
    .filter((task) => task.lane === lane && task.reason in NOW_ORDER)
    .sort((a, b) => NOW_ORDER[a.reason as keyof typeof NOW_ORDER] - NOW_ORDER[b.reason as keyof typeof NOW_ORDER])
    .map((task) => {
      const thread = threadsOfTask(state, task)[0];
      const progress = stepsProgress(task);
      return {
        key: `task:${task.number}`,
        label: nowLabel(state, task, thread),
        needsYou: task.reason === 'decision',
        title: task.title,
        detail: [`#${task.number}`, progress?.text].filter(Boolean).join(' · '),
        percent: progress?.percent ?? null,
        threadUrl: safeUrl(thread?.url),
        selection: { kind: 'task', number: task.number },
      };
    });
}

/** Threads that ask for you but have no issue would otherwise be missing here. */
function looseThreadCards(state: AppState, lane: Lane): NowCard[] {
  const rows = state.mainThreads.flatMap((main) => main.rows);
  return state.threads
    .filter((thread) => thread.lane === lane && thread.state === 'needs-you' && thread.issueNumbers.length === 0)
    .map((thread) => {
      const row = rows.find((candidate) => candidate.threadId === thread.id);
      return {
        key: thread.id, label: 'Your thread asks you a question', needsYou: true, title: thread.title, detail: 'No issue yet',
        percent: null, threadUrl: safeUrl(thread.url), selection: row ? { kind: 'row', id: row.id } : null,
      };
    });
}

function nextTasks(state: AppState, lane: Lane): TaskView[] {
  return state.tasks
    .filter((task) => task.lane === lane && task.reason === 'idle' && task.blockedBy.length === 0)
    .sort((a, b) => (b.impact ?? 0) - (a.impact ?? 0) || b.freesCount - a.freesCount)
    .slice(0, NEXT_SHOWN);
}

function LaneColumn({ state, lane, onSelect }: { state: AppState; lane: typeof LANES[number]; onSelect: (selection: Selection) => void }) {
  const now = [...looseThreadCards(state, lane.id), ...taskCards(state, lane.id)];
  const next = nextTasks(state, lane.id);
  return (
    <section className="lane">
      <h2>{lane.name}</h2>
      <div className="small">{lane.source}</div>
      <h3>NOW</h3>
      {now.length === 0 && <div className="small">Nothing runs here now.</div>}
      {now.map((card) => (
        <div key={card.key} className={`now-card ${card.needsYou ? 'needs-you' : ''}`}>
          <button className="now-body" onClick={() => card.selection && onSelect(card.selection)}>
            <span className="now-label">{card.label}</span>
            <span className="name">{card.title}</span>
            <span className="small">{card.detail}</span>
            {card.percent !== null && <span className="bar"><span style={{ width: `${card.percent}%` }} /></span>}
          </button>
          {card.threadUrl && <a className="button" href={card.threadUrl} target="_blank" rel="noreferrer">Open thread</a>}
        </div>
      ))}
      <h3>NEXT, NOTHING BLOCKS THESE</h3>
      {next.length === 0 && <div className="small">Nothing is ready.</div>}
      {next.map((task) => (
        <button key={task.number} className="card next-card" onClick={() => onSelect({ kind: 'task', number: task.number })}>
          <span className="name">{task.title}</span>
          <span className="small">{[`#${task.number}`, task.size && `size ${task.size}`, task.freesCount > 0 && `frees ${task.freesCount}`].filter(Boolean).join(' · ')}</span>
        </button>
      ))}
    </section>
  );
}

export function LanesScreen({ state, onSelect }: { state: AppState; onSelect: (selection: Selection) => void }) {
  return (
    <div className="lanes-screen">
      {LANES.map((lane) => <LaneColumn key={lane.id} state={state} lane={lane} onSelect={onSelect} />)}
    </div>
  );
}
