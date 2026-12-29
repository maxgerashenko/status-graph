import type { AppState, Resource, ResourceUser, Strategy, TaskView } from '../../shared/types.ts';
import { findTask, resourceName, USER_STATES } from './describeSelection.ts';
import { percent } from './format.ts';
import { Icon, RESOURCE_PATHS } from './icons.tsx';
import type { Selection } from './props.ts';

export type Tab = 'tasks' | 'milestones' | 'shared';

export const STRATEGIES: { id: Strategy; short: string; name: string; hint: string }[] = [
  { id: 'easy', short: 'Easy', name: 'Easy first', hint: 'Small ready tasks, for an easy start.' },
  { id: 'impact', short: 'Impact', name: 'Most impact', hint: 'Ready tasks that move the project most, scored by Claude.' },
  { id: 'parallel', short: 'Parallel', name: 'In parallel', hint: 'Tasks that can run at the same time.' },
  { id: 'unblocks', short: 'Unblocks', name: 'Unblocks most', hint: 'Ready tasks that free up the most other work.' },
  { id: 'blocker', short: 'Blocker', name: 'Biggest blocker', hint: 'Tasks that hold back the most important work.' },
];

const LANE_NAMES = { cloud: 'Cloud', mac: 'Mac', you: 'You' } as const;
const RESOURCE_ORDER: Resource['id'][] = ['lm-studio', 'mac-tests', 'deploy', 'database', 'merge'];

interface SideMenuProps {
  state: AppState;
  tab: Tab;
  strategy: Strategy;
  selection: Selection | null;
  onTab: (tab: Tab) => void;
  onStrategy: (strategy: Strategy) => void;
  onSelect: (selection: Selection) => void;
}

function taskFacts(state: AppState, task: TaskView): string {
  const facts = [`#${task.number}`, task.size && `size ${task.size}`, LANE_NAMES[task.lane],
    task.waitsForResource && `waits for ${resourceName(state, task.waitsForResource)}`];
  return facts.filter(Boolean).join(' · ');
}

function OpenTasks({ state, strategy, selection, onStrategy, onSelect }: SideMenuProps) {
  const current = STRATEGIES.find((candidate) => candidate.id === strategy);
  const waiting = state.tasks.filter((task) => task.blockedBy.length > 0).length;
  const isLit = (number: number) => (selection?.kind === 'task' && selection.number === number)
    || (selection?.kind === 'tasks' && selection.numbers.includes(number));
  return (
    <>
      <div className="switch strategies" role="group" aria-label="How to choose the next task">
        {STRATEGIES.map((choice) => (
          <button key={choice.id} aria-label={choice.name} aria-pressed={choice.id === strategy} onClick={() => onStrategy(choice.id)}>
            <span>{choice.short}</span>
          </button>
        ))}
      </div>
      <div className="hint"><b>{current?.name}.</b> {current?.hint}</div>
      <div className="small">{state.tasks.length} open tasks, {waiting} waiting.</div>
      {state.picks[strategy].map((pick) => {
        const task = findTask(state, pick.number);
        return task && (
          <button key={pick.number} className={`card pick ${isLit(pick.number) ? 'lit' : ''}`} onClick={() => onSelect({ kind: 'task', number: pick.number })}>
            <span className="lead">{pick.lead}</span>
            <span className="name">{task.title}</span>
            <span className="small">{taskFacts(state, task)}</span>
          </button>
        );
      })}
      {state.picks[strategy].length === 0 && <div className="small">No task fits this right now.</div>}
    </>
  );
}

function Milestones({ state, selection, onSelect }: SideMenuProps) {
  const without = state.tasks.filter((task) => task.milestone === null).length;
  return (
    <>
      {state.milestones.map((milestone) => {
        const lit = selection?.kind === 'milestone' && selection.title === milestone.title;
        const share = percent(milestone.closedCount, milestone.openCount + milestone.closedCount);
        return (
          <button key={milestone.title} className={`card milestone ${lit ? 'lit' : ''}`} onClick={() => onSelect({ kind: 'milestone', title: milestone.title })}>
            <span className="row"><span className="name">{milestone.title}</span><span className="lead">{milestone.openCount} left</span></span>
            <span className="bar"><span style={{ width: `${share}%` }} /></span>
          </button>
        );
      })}
      {state.milestones.length === 0 && <div className="small">No milestones.</div>}
      {without > 0 && <div className="small">{without} open issues are in no milestone.</div>}
    </>
  );
}

function Shared({ state, selection, onSelect }: SideMenuProps) {
  const selectUser = (resource: Resource, user: ResourceUser) => {
    const row = state.mainThreads.flatMap((main) => main.rows).find((candidate) => user.threadId !== null && candidate.threadId === user.threadId);
    const number = user.issueNumbers[0];
    if (row) onSelect({ kind: 'row', id: row.id });
    else if (number !== undefined && findTask(state, number)) onSelect({ kind: 'task', number });
    else onSelect({ kind: 'resource', id: resource.id });
  };
  const resources = [...state.resources].sort((a, b) => RESOURCE_ORDER.indexOf(a.id) - RESOURCE_ORDER.indexOf(b.id));
  return (
    <>
      <div className="hint">Who works and who waits.</div>
      {resources.map((resource) => (
        <div key={resource.id} className={`card resource ${selection?.kind === 'resource' && selection.id === resource.id ? 'lit' : ''}`}>
          <button className="resource-name" onClick={() => onSelect({ kind: 'resource', id: resource.id })}>
            <Icon path={RESOURCE_PATHS[resource.id]} size={16} width={2.4} />{resource.name}
          </button>
          {!resource.known && <div className="small resource-empty">Not known</div>}
          {resource.known && resource.users.length === 0 && <div className="small resource-empty">Free</div>}
          {resource.users.map((user, index) => (
            <button key={index} className="resource-user" onClick={() => selectUser(resource, user)}>
              <span className="clip">{user.label}</span>
              <span className={`state ${user.state}`}>{USER_STATES[user.state]}</span>
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

export function SideMenu(props: SideMenuProps) {
  const tabs: { id: Tab; name: string; count: number }[] = [
    { id: 'tasks', name: 'Open tasks', count: props.state.tasks.length },
    { id: 'milestones', name: 'Milestones', count: props.state.milestones.length },
    { id: 'shared', name: 'Shared', count: props.state.resources.length },
  ];
  const Content = { tasks: OpenTasks, milestones: Milestones, shared: Shared }[props.tab];
  return (
    <>
      <div className="tabs" role="group" aria-label="What to list">
        {tabs.map((tab) => (
          <button key={tab.id} aria-pressed={props.tab === tab.id} onClick={() => props.onTab(tab.id)}>
            {tab.name}<span>{tab.count}</span>
          </button>
        ))}
      </div>
      <div className="side-list"><Content {...props} /></div>
    </>
  );
}
