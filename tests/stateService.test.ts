import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubSnapshot, ModelInput } from '../server/interfaces.ts';
import { StateService, type StateServiceOptions } from '../server/stateService.ts';
import type { AppConfig, ProjectConfig, RawThread, SourceName, SourceStatus, Task, Thread } from '../shared/types.ts';

const minute = 60_000;

function project(id: string): ProjectConfig {
  return {
    id, name: `Project ${id}`, repository: `someone/${id}`, laneLabels: {}, sizeLabels: {},
    decisionLabel: 'decision', inProgressLabel: 'coding', folderNames: [id], projectChats: [],
  };
}

function config(...projectIds: string[]): AppConfig {
  return {
    port: 3200, extraHosts: [], githubLogin: null, projects: projectIds.map(project),
    pickerFolder: '/picker', macCacheFolder: '/cache', claudeCommand: 'claude', ghCommand: 'gh',
  };
}

function snapshot(...taskNumbers: number[]): GitHubSnapshot {
  const tasks = taskNumbers.map((number) => ({ number, title: `Task ${number}` }) as Task);
  return { tasks, pullRequests: [], milestones: [], login: 'owner', readAt: new Date().toISOString() };
}

function rawThread(id: string): RawThread {
  return {
    id, source: 'mac', lane: 'mac', title: id, state: 'working', branch: null, updatedAt: '2026-01-02T00:00:00Z',
    url: null, lastText: 'Tests pass.', statedIssueNumbers: [1], repository: null, cwd: null,
  };
}

const status = (name: SourceName): SourceStatus => ({ name, ok: true, lastWorkedAt: null, problem: null });

let linksPath: string;
let service: StateService;

function build(more: Partial<StateServiceOptions> = {}, ...projectIds: string[]) {
  const options: StateServiceOptions = {
    config: config(...(projectIds.length ? projectIds : ['shop'])),
    readGitHub: vi.fn(async () => snapshot(1, 2)),
    readDetails: vi.fn(async (_project, number) => ({ number, updates: [{ from: 'Issue' as const, at: '2026-01-01T00:00:00Z', text: 'Opened.' }] })),
    sendAnswer: vi.fn(async () => ({ ok: true as const })),
    buildQuestions: () => [],
    macThreads: { receiveHook: vi.fn(), list: () => [rawThread('mac:1')], status: () => status('mac-threads') },
    readPickerRuns: vi.fn(async () => [rawThread('picker:1')]),
    readCloudThreads: vi.fn(async () => []),
    matchThreads: (threads) => threads.map(({ statedIssueNumbers, repository: _repository, cwd: _cwd, ...thread }): Thread => ({ ...thread, issueNumbers: statedIssueNumbers })),
    readResources: vi.fn(async () => [{ id: 'merge' as const, name: 'Merge', known: true, users: [] }]),
    scores: { current: () => new Map(), refresh: vi.fn(async () => {}), status: () => status('scores') },
    buildViews: vi.fn((input: ModelInput) => ({ tasks: [], threads: input.threads, mainThreads: [], filter: { leftOut: [], needingYou: 0, withoutMilestone: 0 }, picks: { easy: [], impact: [], parallel: [], unblocks: [], blocker: [] } })),
    threadLinksPath: linksPath,
    logProblem: vi.fn(),
    ...more,
  };
  service = new StateService(options);
  return { options, lastInput: () => vi.mocked(options.buildViews).mock.lastCall![0] };
}

beforeEach(() => {
  linksPath = join(mkdtempSync(join(tmpdir(), 'status-graph-state-')), 'thread-links.json');
});
afterEach(() => {
  service.stop();
  vi.useRealTimers();
});

const sourceOf = (name: SourceName) => service.getState().sources.find((source) => source.name === name)!;

describe('getState', () => {
  it('is empty before the first check and full after it', async () => {
    const { lastInput } = build();
    expect(service.getState()).toMatchObject({ checkedAt: null, checking: false, resources: [], milestones: [] });
    expect(sourceOf('github').ok).toBe(false);
    await service.update();
    const state = service.getState();
    expect(state.checkedAt).not.toBeNull();
    expect(state.threads.map(({ id }) => id)).toEqual(['mac:1', 'picker:1']);
    expect(state.resources).toHaveLength(1);
    expect(state.sources.map(({ name, ok }) => [name, ok])).toEqual(
      ['github', 'mac-threads', 'picker', 'claude-ai', 'scores', 'resources'].map((name) => [name, true]));
    expect(lastInput()).toMatchObject({ login: 'owner', threadLinks: {}, resources: state.resources });
    expect(lastInput().tasks).toHaveLength(2);
  });

  it('lists only open threads: those waiting for you or working', async () => {
    const list = () => (['needs-you', 'working', 'finished', 'stopped'] as const).map((state) => ({ ...rawThread(state), state }));
    const { lastInput } = build({ macThreads: { receiveHook: vi.fn(), list, status: () => status('mac-threads') }, readPickerRuns: vi.fn(async () => []) });
    await service.update();
    expect(service.getState().threads.map(({ id }) => id)).toEqual(['needs-you', 'working']);
    expect(lastInput().threads).toHaveLength(2);
  });

  it('leaves out a hidden thread until it changes again', async () => {
    build();
    await service.update();
    const hidden = service.getState('shop', {}, { 'mac:1': '2026-01-02T00:00:00Z' });
    expect(hidden.threads.map(({ id }) => id)).toEqual(['picker:1']);
    expect(hidden.hiddenThreads).toBe(1);
    const changed = service.getState('shop', {}, { 'mac:1': '2026-01-01T00:00:00Z' });
    expect(changed.threads).toHaveLength(2);
    expect(changed.hiddenThreads).toBe(0);
  });

  it('picks the asked project, else the first', async () => {
    build({}, 'shop', 'blog');
    expect(service.getState('blog').project.repository).toBe('someone/blog');
    expect(service.getState('nothing').project.id).toBe('shop');
    expect(service.getState().projects).toHaveLength(2);
  });

  it('keeps the last good data when a source fails, in plain words', async () => {
    const readGitHub = vi.fn<StateServiceOptions['readGitHub']>().mockResolvedValueOnce(snapshot(1)).mockRejectedValue(new Error('token abc'));
    const { lastInput } = build({ readGitHub });
    await service.update();
    await service.update();
    expect(sourceOf('github')).toMatchObject({ ok: false, problem: expect.stringContaining('GitHub') });
    expect(sourceOf('github').problem).not.toContain('abc');
    expect(lastInput().tasks).toHaveLength(1);
  });

  it('joins a running check', async () => {
    const { options } = build();
    await Promise.all([service.update(), service.update()]);
    expect(options.readGitHub).toHaveBeenCalledTimes(1);
    expect(options.scores.refresh).toHaveBeenCalledTimes(1);
  });

  it('checks on its own only while someone looks', async () => {
    vi.useFakeTimers();
    const { options } = build();
    service.start();
    await vi.advanceTimersByTimeAsync(30 * minute);
    expect(options.readGitHub).toHaveBeenCalledTimes(1);
    service.getState();
    await vi.advanceTimersByTimeAsync(6 * minute);
    expect(vi.mocked(options.readGitHub).mock.calls.length).toBeGreaterThan(1);
  });
});

describe('actions', () => {
  it('reads GitHub again after an answer', async () => {
    const { options } = build();
    const request = { projectId: 'shop', questionId: 'merge:1', optionLabel: 'Merge', fingerprint: 'f' };
    expect(await service.answer(request)).toEqual({ ok: true });
    expect(options.readGitHub).toHaveBeenCalledTimes(1);
    expect(await service.answer({ ...request, projectId: 'other' })).toMatchObject({ ok: false });
    expect(options.sendAnswer).toHaveBeenCalledTimes(1);
  });

  it('writes a merge comment once, however often it is asked for', async () => {
    const merge = { id: 'merge:1', fingerprint: 'f' } as ReturnType<StateServiceOptions['buildQuestions']>[number];
    let release = () => {};
    const sendAnswer = vi.fn(() => new Promise<{ ok: true }>((done) => { release = () => done({ ok: true }); }));
    const request = { projectId: 'shop', questionId: 'merge:1', optionLabel: 'Merge it', fingerprint: 'f' };
    build({ sendAnswer, buildQuestions: () => [merge] });
    const first = service.answer(request);
    expect((await service.answer(request)).ok).toBe(false);
    release();
    expect(await first).toEqual({ ok: true });
    expect(await service.answer(request)).toEqual({ ok: true });
    expect(service.getState().questions).toEqual([]);
    build({ sendAnswer });
    expect(await service.answer(request)).toEqual({ ok: true });
    expect(sendAnswer).toHaveBeenCalledTimes(1);
  });

  it('hides why an answer broke', async () => {
    build({ sendAnswer: async () => { throw new Error('token abc'); } });
    const result = await service.answer({ projectId: 'shop', questionId: 'q', optionLabel: 'a', fingerprint: 'f' });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('abc');
  });

  it('adds what threads last said to the details, newest first', async () => {
    build();
    await service.update();
    const details = await service.getDetails('shop', 1);
    expect(details.updates.map(({ from }) => from)).toEqual(['Thread', 'Thread', 'Issue']);
    await expect(service.getDetails('other', 1)).rejects.toThrow();
  });

  it('remembers thread links in a private file', async () => {
    build();
    await service.update();
    expect(service.linkThread('mac:1', 2)).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(linksPath, 'utf8'))).toEqual({ 'mac:1': 2 });
    expect(statSync(linksPath).mode & 0o777).toBe(0o600);
    expect(service.linkThread('mac:1', 99).ok).toBe(false);
    const second = build();
    service.getState();
    expect(second.lastInput().threadLinks).toEqual({ 'mac:1': 2 });
    expect(service.linkThread('mac:1', null)).toEqual({ ok: true });
    service.getState();
    expect(second.lastInput().threadLinks).toEqual({});
  });
});
