/** One issue, as used in the thread map and in the lanes. */
import type { TaskView } from '../../../shared/types.ts';
import type { GraphProps } from '../props.ts';
import { Icon, REASONS } from './marks.tsx';
import type { PlacedChip } from './threadLayout.ts';

type Props = { chip: PlacedChip; task: TaskView } & Pick<GraphProps, 'selection' | 'lit' | 'onSelect'>;

export function IssueChip({ chip, task, selection, lit, onSelect }: Props) {
  const reason = REASONS.find((each) => each.reason === task.reason)!;
  const chosen = selection?.kind === 'task' && selection.number === task.number;
  const look = chosen ? 'isChosen' : lit.has(task.number) ? 'isLit'
    : task.reason === 'decision' ? 'isDecision' : task.blockedBy.length > 0 ? 'isBlocked' : '';
  return (
    <button type="button" className={`mapChip ${look}`} title={task.title} aria-pressed={chosen}
      aria-label={`#${task.number} ${task.title}. ${reason.name}`}
      style={{ left: chip.x, top: chip.y - 13, width: chip.width }}
      onClick={() => onSelect({ kind: 'task', number: task.number })}>
      <Icon path={reason.mark} size={11} weight={3.4} stroke={chosen ? 'var(--page)' : reason.tint} />
      <b>#{task.number}</b>
      <span className="mapCut">{task.title}</span>
    </button>
  );
}
