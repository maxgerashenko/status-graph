/** What the app shell passes to the thread map and the lane strip. */
import type { AppState, ResourceId, StopReason } from '../../shared/types.ts';

/** What the person has chosen. It decides what lights up. */
export type Selection =
  | { kind: 'task'; number: number }
  /** A row of the thread map, by `SubThread.id`. */
  | { kind: 'row'; id: string }
  | { kind: 'main'; id: string }
  | { kind: 'resource'; id: ResourceId }
  | { kind: 'reason'; reason: StopReason }
  /** The picks of the "parallel" strategy lit together. */
  | { kind: 'tasks'; numbers: number[] };

export interface GraphProps {
  state: AppState;
  selection: Selection | null;
  /** Issue numbers to light, worked out by the shell with `litTasks`. */
  lit: Set<number>;
  /** A tap. The shell decides about pop-ups and the details panel (a second tap on the same thing opens it). */
  onSelect: (selection: Selection) => void;
  /** Width in CSS pixels that the component may fill. */
  width: number;
  /** Brings back every hidden thread. */
  onShowHidden?: () => void;
}
