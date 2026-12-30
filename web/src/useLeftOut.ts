import { useState } from 'react';

const STORAGE_KEY = 'status-graph-left-out';

/** Left-out milestone titles by project id, as this device remembers them. */
type ByProject = Record<string, string[]>;

function remembered(): ByProject {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof value === 'object' && value !== null ? value as ByProject : {};
  } catch {
    return {};
  }
}

export function useLeftOut() {
  const [byProject, setByProject] = useState(remembered);
  const leftOutOf = (projectId: string): string[] => byProject[projectId] ?? [];
  const setLeftOut = (projectId: string, titles: string[]) => {
    const next = { ...byProject, [projectId]: titles };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setByProject(next);
  };
  const some = Object.values(byProject).some((titles) => titles.length > 0);
  return { leftOutQuery: some ? JSON.stringify(byProject) : '', leftOutOf, setLeftOut };
}
