import { useState } from 'react';
import type { Thread } from '../../shared/types.ts';

const STORAGE_KEY = 'status-graph-hidden-threads';

/** By thread id, when a hidden thread had last changed. */
type Hidden = Record<string, string>;

function remembered(): Hidden {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof value === 'object' && value !== null ? value as Hidden : {};
  } catch {
    return {};
  }
}

export function useHiddenThreads() {
  const [hidden, setHidden] = useState(remembered);
  const keep = (next: Hidden) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setHidden(next);
  };
  return {
    hiddenQuery: Object.keys(hidden).length > 0 ? JSON.stringify(hidden) : '',
    hide: (thread: Thread) => keep({ ...hidden, [thread.id]: thread.updatedAt }),
    showAllHidden: () => keep({}),
  };
}
