import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState } from '../../shared/types.ts';
import { fetchState, LoginNeeded, requestUpdate } from './api.ts';

const REFRESH_EVERY_MS = 60_000;
const REFRESH_WHILE_CHECKING_MS = 2_000;

export interface LoadedState {
  state: AppState | null;
  /** The Mac did not answer the latest read. */
  unreachable: boolean;
  updating: boolean;
  reload: () => Promise<void>;
  update: () => Promise<void>;
  chooseProject: (id: string) => void;
}

export function useAppState(onLoginNeeded: () => void, leftOut = '', hidden = ''): LoadedState {
  const [state, setState] = useState<AppState | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  // Only the newest read may land, so a slow one cannot bring back the previous project.
  const newestRead = useRef(0);

  const reportFailure = useCallback((error: unknown) => {
    if (error instanceof LoginNeeded) onLoginNeeded();
    else setUnreachable(true);
  }, [onLoginNeeded]);

  const reload = useCallback(async () => {
    const thisRead = ++newestRead.current;
    try {
      const fresh = await fetchState(projectId, leftOut, hidden);
      if (thisRead !== newestRead.current) return;
      setState(fresh);
      setUnreachable(false);
    } catch (error) {
      if (thisRead === newestRead.current) reportFailure(error);
    }
  }, [projectId, leftOut, hidden, reportFailure]);

  const update = useCallback(async () => {
    setUpdating(true);
    try {
      await requestUpdate();
      await reload();
    } catch (error) {
      reportFailure(error);
    } finally {
      setUpdating(false);
    }
  }, [reload, reportFailure]);

  useEffect(() => {
    void reload();
    const readIfVisible = () => { if (document.visibilityState === 'visible') void reload(); };
    const timer = setInterval(readIfVisible, REFRESH_EVERY_MS);
    document.addEventListener('visibilitychange', readIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', readIfVisible);
    };
  }, [reload]);

  useEffect(() => {
    if (!state?.checking) return;
    const timer = setTimeout(() => void reload(), REFRESH_WHILE_CHECKING_MS);
    return () => clearTimeout(timer);
  }, [state, reload]);

  const chooseProject = useCallback((id: string) => {
    if (id === state?.project.id) return;
    setState(null);
    setProjectId(id);
  }, [state]);

  return { state, unreachable, updating, reload, update, chooseProject };
}
