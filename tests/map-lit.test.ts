import { describe, expect, it } from 'vitest';
import { litTasks } from '../web/src/map/lit.ts';
import { appState, chainTasks, group, task } from './mapFixtures.ts';

const state = appState({
  tasks: [...chainTasks(['decision']), task(5, { waitsForResource: 'deploy', reason: 'resource' })],
  mainThreads: [group('main:3', [[1, 2], [3]]), group('other', [[4], []])],
  resources: [{ id: 'database', name: 'Database', known: true, users: [{ label: 'x', issueNumbers: [2], threadId: null, state: 'working' }] }],
});
const lit = (selection: Parameters<typeof litTasks>[1]) => [...litTasks(state, selection)].sort();

describe('litTasks', () => {
  it('lights nothing without a selection', () => expect(lit(null)).toEqual([]));
  it('lights the whole path through a task, both ways', () => expect(lit({ kind: 'task', number: 2 })).toEqual([1, 2, 3]));
  it('lights what waits behind a row', () => expect(lit({ kind: 'row', id: 'main:3/0' })).toEqual([1, 2, 3]));
  it('lights only the issues of a main thread', () => expect(lit({ kind: 'main', id: 'other' })).toEqual([4]));
  it('lights a milestone and a reason without their paths', () => {
    expect(lit({ kind: 'milestone', title: 'Launch' })).toEqual([4]);
    expect(lit({ kind: 'reason', reason: 'decision' })).toEqual([1]);
  });
  it('lights users and waiters of a resource', () => {
    expect(lit({ kind: 'resource', id: 'database' })).toEqual([2, 3]);
    expect(lit({ kind: 'resource', id: 'deploy' })).toEqual([5]);
  });
  it('lights several picks together', () => expect(lit({ kind: 'tasks', numbers: [3, 4, 99] })).toEqual([3, 4]));
  it('survives a cycle', () => {
    const cycle = appState({ tasks: [task(1, { blocks: [2], blockedBy: [2] }), task(2, { blocks: [1], blockedBy: [1] })] });
    expect(litTasks(cycle, { kind: 'task', number: 1 }).size).toBe(2);
  });
});
