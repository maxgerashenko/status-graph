/** Cloud, Mac and You: each closed to one line of dots, or open as a grid with links. */
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Lane } from '../../../shared/types.ts';
import type { GraphProps } from '../props.ts';
import { IssueChip } from './IssueChip.tsx';
import { LANES, layoutLanes, type PlacedLane } from './laneLayout.ts';
import { Chevron } from './marks.tsx';
import { Wires } from './Wires.tsx';
import './map.css';

const CLOSED: Record<Lane, boolean> = { cloud: false, mac: false, you: false };
const OPEN: Record<Lane, boolean> = { cloud: true, mac: true, you: true };

export function LaneStrip(props: GraphProps) {
  const { state, lit, width, onSelect } = props;
  const [shown, setShown] = useState(true);
  const [open, setOpen] = useState(CLOSED);
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);
  const layout = layoutLanes(state.tasks, open, lit, width);
  const anyOpen = LANES.some(({ lane }) => open[lane]);
  const tasks = new Map(state.tasks.map((task) => [task.number, task]));
  const counts = LANES.map(({ lane, word }) => `${state.tasks.filter((task) => task.lane === lane).length} ${word}`).join(', ');

  return (
    <section className="laneStrip" aria-label="Lanes" style={{ width }}>
      <div className="mapBar laneBar">
        <button type="button" className="mapTitle" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <Chevron open={shown} />Lanes
        </button>
        <span className="mapHint">{counts}</span>
        {shown && (
          <>
            <button type="button" className="mapLink" onClick={() => setOpen(anyOpen ? CLOSED : OPEN)}>
              {anyOpen ? 'Close all' : 'Open all'}
            </button>
            <Grip onResize={setBodyHeight} />
          </>
        )}
      </div>
      {shown && (
        <div className="laneBody" style={bodyHeight === null ? undefined : { height: bodyHeight, maxHeight: 'none' }}>
          <div className="mapCanvas" style={{ height: layout.height, width }}>
            <Wires wires={layout.wires} width={width} height={layout.height} />
            {layout.lanes.map((lane) => (
              <LaneHeader key={lane.lane} lane={lane} width={width} onToggle={() => setOpen({ ...open, [lane.lane]: !lane.open })}
                onPick={(number) => onSelect({ kind: 'task', number })} />
            ))}
            {layout.chips.map((chip) => <IssueChip key={chip.key} chip={chip} task={tasks.get(chip.number)!} {...props} />)}
          </div>
        </div>
      )}
    </section>
  );
}

type LaneHeaderProps = { lane: PlacedLane; width: number; onToggle: () => void; onPick: (number: number) => void };

function LaneHeader({ lane, width, onToggle, onPick }: LaneHeaderProps) {
  const room = Math.max(1, Math.min(9, Math.floor((width - 160) / 50)));
  const hidden = lane.litNumbers.length - room;
  return (
    <div className={lane.open ? 'laneHeader isOpen' : 'laneHeader'} style={{ top: lane.y }}>
      <button type="button" className="laneToggle" aria-expanded={lane.open} onClick={onToggle}>
        <Chevron open={lane.open} />
        <span className="laneName">{lane.name} <small>{lane.count}</small></span>
      </button>
      {lane.litNumbers.slice(0, room).map((number) => (
        <button type="button" key={number} className="laneLit" onClick={() => onPick(number)}><span>#{number}</span></button>
      ))}
      {hidden > 0 && <b className="laneMore">+{hidden}</b>}
      {/* The dots are a second, larger way to open the lane. */}
      <span className="laneDots" aria-hidden="true" onClick={onToggle}>
        {lane.dots.map((dot) => <i key={dot.number} className={dot.waits ? 'laneDot waits' : 'laneDot'} />)}
      </span>
    </div>
  );
}

/** Dragging the grip up gives the lanes more room; the thread map takes what is left. */
function Grip({ onResize }: { onResize: (height: number) => void }) {
  const measure = (grip: HTMLElement) => {
    const strip = grip.closest('.laneStrip')!;
    const body = strip.querySelector<HTMLElement>('.laneBody')!;
    const most = Math.max(40, (strip.parentElement?.clientHeight ?? window.innerHeight) - 184);
    return { height: body.offsetHeight, clamp: (height: number) => Math.round(Math.min(most, Math.max(40, height))) };
  };
  const grab = (event: PointerEvent<HTMLDivElement>) => {
    const { height, clamp } = measure(event.currentTarget);
    const from = event.clientY;
    const move = (moved: globalThis.PointerEvent) => onResize(clamp(height + from - moved.clientY));
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowUp' ? 32 : event.key === 'ArrowDown' ? -32 : 0;
    if (!step) return;
    event.preventDefault();
    const { height, clamp } = measure(event.currentTarget);
    onResize(clamp(height + step));
  };
  return (
    <div className="laneGrip" role="separator" tabIndex={0} aria-orientation="horizontal"
      aria-label="Drag to resize threads and lanes" onPointerDown={grab} onKeyDown={nudge} />
  );
}
