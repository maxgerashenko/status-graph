// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LaneStrip } from '../web/src/map/LaneStrip.tsx';
import { ThreadMap } from '../web/src/map/ThreadMap.tsx';
import { appState, chainTasks, group, thread } from './mapFixtures.ts';

afterEach(cleanup);

const state = appState({
  tasks: chainTasks(['decision']),
  threads: [thread('t1', { state: 'needs-you' })],
  mainThreads: [group('main:3', [], {
    issueNumber: 3, title: 'Big goal',
    rows: [{ id: 'row', threadId: 't1', title: 'Helper', issueNumbers: [1, 2, 3] }],
  })],
  resources: [{ id: 'merge', name: 'Merge', known: true, users: [{ label: 'x', issueNumbers: [1], threadId: 't1', state: 'waits-for-you' }] }],
});
const props = { state, selection: null, lit: new Set<number>(), width: 880 };

describe('ThreadMap', () => {
  it('reports taps on issues, rows, main threads, resources and reasons', () => {
    const onSelect = vi.fn();
    render(<ThreadMap {...props} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /#1 Invented task 1/ }));
    fireEvent.click(screen.getByRole('button', { name: /Helper/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Big goal/ }));
    fireEvent.click(screen.getByRole('button', { name: /Merge 1/ }));
    fireEvent.click(screen.getByRole('button', { name: /Your decision 2/ }));
    expect(onSelect.mock.calls.map((call) => call[0])).toEqual([
      { kind: 'task', number: 1 }, { kind: 'row', id: 'row' }, { kind: 'main', id: 'main:3' },
      { kind: 'resource', id: 'merge' }, { kind: 'reason', reason: 'decision' },
    ]);
  });

  it('closes and opens all groups and hides the whole map', () => {
    render(<ThreadMap {...props} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close all' }));
    expect(screen.queryByRole('button', { name: /#1 Invented/ })).toBeNull();
    expect(screen.getByText('1 thread, 3 issues')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open all' }));
    expect(screen.getByRole('button', { name: /#1 Invented/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 thread' }));
    expect(screen.queryByRole('button', { name: /#1 Invented/ })).toBeNull();
  });
});

describe('a group of issues without threads', () => {
  it('is not counted or drawn as threads', () => {
    const issues = appState({ tasks: chainTasks(), mainThreads: [group('milestone:Launch', [[1, 2], [3]])] });
    render(<ThreadMap {...props} state={issues} onSelect={() => {}} />);
    expect(screen.getByRole('button', { name: 'milestone:Launch' }).querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close all' }));
    expect(screen.getByText('3 issues')).toBeTruthy();
    expect(screen.queryByText(/threads?, 3 issues/)).toBeNull();
  });
});

describe('LaneStrip', () => {
  it('starts closed and opens into issues that can be tapped', () => {
    const onSelect = vi.fn();
    render(<LaneStrip {...props} onSelect={onSelect} />);
    expect(screen.getByText('0 cloud, 3 Mac, 1 you')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /#4 Invented/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open all' }));
    fireEvent.click(screen.getByRole('button', { name: /#4 Invented/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'task', number: 4 });
  });
});
