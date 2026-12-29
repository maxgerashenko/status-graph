/** The small drawings: why an issue is stopped, shared resources, chevrons and the speech bubble. */
import type { ResourceId, StopReason } from '../../../shared/types.ts';

export const REASONS: { reason: StopReason; name: string; mark: string; tint: string }[] = [
  { reason: 'decision', name: 'Your decision', mark: 'M8 8 C8 2 17 3 16 9 C16 12 12 12 12 16 M12 20 V21.5', tint: 'var(--warn)' },
  { reason: 'resource', name: 'Shared resource', mark: 'M8 4 V20 M16 4 V20', tint: 'var(--ink)' },
  { reason: 'blocked', name: 'Another issue', mark: 'M3 12 H19 M13 6 L19 12 L13 18', tint: 'var(--muted)' },
  { reason: 'idle', name: 'Not started', mark: 'M12 5 A7 7 0 1 0 12.1 5 Z', tint: 'var(--muted)' },
  { reason: 'working', name: 'Working', mark: 'M7 4 L19 12 L7 20 Z', tint: 'var(--ok)' },
];

export const RESOURCE_ICONS: Record<ResourceId, string> = {
  deploy: 'M7 18 C1 18 1 10 7 10 C8 3 18 4 18 10 C23 10 23 18 18 18 M12 21 V12 M9 15 L12 12 L15 15',
  'lm-studio': 'M6 6 H18 V18 H6 Z M9 2 V6 M15 2 V6 M9 18 V22 M15 18 V22 M2 9 H6 M2 15 H6 M18 9 H22 M18 15 H22',
  database: 'M4 6 C4 3 20 3 20 6 V18 C20 21 4 21 4 18 Z M4 6 C4 9 20 9 20 6 M4 12 C4 15 20 15 20 12',
  'mac-tests': 'M9 3 H15 M10 3 V9 L4 20 H20 L14 9 V3 M7 15 H17',
  merge: 'M8.5 5.5 A2.5 2.5 0 1 1 3.5 5.5 A2.5 2.5 0 1 1 8.5 5.5 M8.5 18.5 A2.5 2.5 0 1 1 3.5 18.5 A2.5 2.5 0 1 1 8.5 18.5 M20.5 13 A2.5 2.5 0 1 1 15.5 13 A2.5 2.5 0 1 1 20.5 13 M6 8 V16 M6 8 C6 12 10 13 15.5 13',
};

export function Icon({ path, size, stroke = 'currentColor', weight = 2.4 }: { path: string; size: number; stroke?: string; weight?: number }) {
  return (
    <svg aria-hidden="true" className="mapIcon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke}
      strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" className={open ? 'mapIcon' : 'mapIcon mapTurned'} width="12" height="8" viewBox="0 0 12 8"
      fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 1.5 L6 6.5 L11 1.5" /></svg>
  );
}

export function Bubble() {
  return (
    <svg aria-hidden="true" className="mapIcon" width="12" height="11" viewBox="0 0 12 11" fill="currentColor">
      <path d="M2 0 H10 A2 2 0 0 1 12 2 V6 A2 2 0 0 1 10 8 H6 L3 11 V8 H2 A2 2 0 0 1 0 6 V2 A2 2 0 0 1 2 0 Z" />
    </svg>
  );
}

export function ResourceMark({ id, waits, size }: { id: ResourceId; waits: boolean; size: number }) {
  return (
    <>
      <Icon path={RESOURCE_ICONS[id]} size={size} />
      {waits && (
        <svg aria-label="waits" className="mapIcon mapWaits" width="7" height="9" viewBox="0 0 14 18" fill="currentColor">
          <path d="M1 1 H5 V17 H1 Z M9 1 H13 V17 H9 Z" />
        </svg>
      )}
    </>
  );
}
