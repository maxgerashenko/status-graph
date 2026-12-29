import { describe, expect, it } from 'vitest';
import { buildQuestions, sendAnswer } from '../server/github/answers.ts';
import type { RunCommand } from '../server/interfaces.ts';
import type { ProjectConfig, PullRequest, Task } from '../shared/types.ts';

const project = { repository: 'sam/shop' } as ProjectConfig;

const body = [
  'Intro', '', '## Open questions', '**Which colour?**', '- [ ] Red', '- [ ] Blue (recommended)', '',
  '**Which size?**', '- [ ] Red', '- [ ] Small', '', '## Verify', '- [ ] Red',
].join('\r\n');

function task(more: Partial<Task> = {}): Task {
  return {
    number: 12,
    url: 'https://github.com/sam/shop/issues/12',
    openQuestions: [{ question: 'Which colour?', options: ['Red', 'Blue (recommended)'] }],
    ...more,
  } as Task;
}

function pullRequest(more: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 40, title: 'New cart', url: 'https://github.com/sam/shop/pull/40', draft: false, branch: 'fix/cart',
    headSha: 'abc', labels: ['auto'], updatedAt: '2026-01-01T00:00:00Z', closesIssues: [12], userSteps: [], saysWait: false,
    ...more,
  };
}

const apiPull = {
  number: 40, title: 'New cart', html_url: 'https://github.com/sam/shop/pull/40', state: 'open', draft: false,
  head: { ref: 'fix/cart', sha: 'abc' }, labels: [{ name: 'auto' }], updated_at: '2026-01-01T00:00:00Z', body: 'Fixes #12',
};

function fakeGh(options: { issueBody?: string; issueState?: string; pull?: object; confirm?: boolean } = {}) {
  const writes: { method: string; path: string; body: { body: string } }[] = [];
  let issueBody = options.issueBody ?? body;
  const runCommand: RunCommand = async (_command, args, commandOptions) => {
    const method = args.includes('-X') ? args[args.indexOf('-X') + 1]! : 'GET';
    const path = args.find((argument) => argument.startsWith('repos/'))!;
    if (method !== 'GET') {
      const sent = JSON.parse(commandOptions!.stdin!) as { body: string };
      writes.push({ method, path, body: sent });
      if (options.confirm === false) return '{}';
      if (method === 'PATCH') issueBody = sent.body;
      return JSON.stringify({ id: 1, body: sent.body });
    }
    if (path === 'repos/sam/shop/pulls/40') return JSON.stringify(options.pull ?? apiPull);
    return JSON.stringify({ number: 12, state: options.issueState ?? 'open', html_url: 'https://github.com/sam/shop/issues/12', title: 'T', labels: [], body: issueBody });
  };
  return { writes, runCommand };
}

const send = (questionId: string, optionLabel: string, fingerprint: string, github: ReturnType<typeof fakeGh>) =>
  sendAnswer(project, { projectId: 'shop', questionId, optionLabel, fingerprint }, { ghCommand: 'gh', runCommand: github.runCommand });

const issueQuestions = () =>
  buildQuestions([task({ openQuestions: [
    { question: 'Which colour?', options: ['Red', 'Blue (recommended)'] },
    { question: 'Which size?', options: ['Red', 'Small'] },
  ] })], []);

describe('buildQuestions', () => {
  it('puts the recommended option first', () => {
    const [first] = issueQuestions();
    expect(first).toMatchObject({ id: 'issue:12:0', kind: 'issue', number: 12, issueNumbers: [12], question: 'Which colour?' });
    expect(first!.options).toEqual([{ label: 'Blue', recommended: true }, { label: 'Red', recommended: false }]);
  });

  it('asks to merge a ready pull request', () => {
    const [question] = buildQuestions([], [pullRequest()]);
    expect(question).toMatchObject({ id: 'merge:40', kind: 'merge', number: 40, issueNumbers: [12] });
    expect(question!.options.map((option) => option.label)).toEqual(['Merge it', 'Not yet']);
    expect(buildQuestions([], [pullRequest({ headSha: 'def' })])[0]!.fingerprint).not.toBe(question!.fingerprint);
  });

  it.each<[string, Partial<PullRequest>]>([
    ['a draft', { draft: true }],
    ['one that says wait', { saysWait: true }],
    ['one with checks left for you', { userSteps: ['Call'] }],
    ['one that merges by itself', { labels: ['auto', 'auto-review'] }],
    ['a stuck one', { labels: ['conflict-stuck'] }],
    ['a plan that merges by itself', { branch: 'plan/issues-3-4' }],
  ])('does not ask to merge %s', (_name, more) => {
    expect(buildQuestions([], [pullRequest(more)])).toEqual([]);
  });

  it('does not ask to merge while its issue still has a question', () => {
    expect(buildQuestions([task()], [pullRequest()]).map((question) => question.kind)).toEqual(['issue']);
  });
});

describe('sendAnswer for an issue', () => {
  it('ticks only the chosen box of that question', async () => {
    const github = fakeGh();
    const size = issueQuestions()[1]!;
    expect(await send(size.id, 'Red', size.fingerprint, github)).toEqual({ ok: true });
    expect(github.writes).toEqual([
      { method: 'PATCH', path: 'repos/sam/shop/issues/12', body: { body: body.replace('**Which size?**\r\n- [ ] Red', '**Which size?**\r\n- [x] Red') } },
    ]);
  });

  it('matches a label without its recommended mark', async () => {
    const github = fakeGh();
    const colour = issueQuestions()[0]!;
    expect(await send(colour.id, 'Blue', colour.fingerprint, github)).toEqual({ ok: true });
    expect(github.writes[0]!.body.body).toContain('- [x] Blue (recommended)');
  });

  it.each([
    ['the options changed', { issueBody: body.replace('Blue', 'Green') }],
    ['it was answered meanwhile', { issueBody: body.replace('- [ ] Red', '- [x] Red') }],
    ['the issue is closed', { issueState: 'closed' }],
  ])('writes nothing when %s', async (_name, options) => {
    const github = fakeGh(options);
    const colour = issueQuestions()[0]!;
    expect((await send(colour.id, 'Red', colour.fingerprint, github)).ok).toBe(false);
    expect(github.writes).toEqual([]);
  });

  it('refuses an unknown option or id', async () => {
    const github = fakeGh();
    const colour = issueQuestions()[0]!;
    expect((await send(colour.id, 'Pink', colour.fingerprint, github)).ok).toBe(false);
    expect((await send('issue:../1:0', 'Red', colour.fingerprint, github)).ok).toBe(false);
    expect(github.writes).toEqual([]);
  });

  it('is not ok when GitHub does not confirm', async () => {
    const colour = issueQuestions()[0]!;
    expect((await send(colour.id, 'Red', colour.fingerprint, fakeGh({ confirm: false }))).ok).toBe(false);
  });
});

describe('sendAnswer for a merge', () => {
  const merge = () => buildQuestions([], [pullRequest()])[0]!;
  const answered = { issueBody: '## Open questions\nnone' };

  it('comments "merge #n"', async () => {
    const github = fakeGh(answered);
    expect(await send('merge:40', 'Merge it', merge().fingerprint, github)).toEqual({ ok: true });
    expect(github.writes).toEqual([{ method: 'POST', path: 'repos/sam/shop/issues/40/comments', body: { body: 'merge #40' } }]);
  });

  it('writes nothing for "Not yet"', async () => {
    const github = fakeGh(answered);
    expect(await send('merge:40', 'Not yet', merge().fingerprint, github)).toEqual({ ok: true });
    expect(github.writes).toEqual([]);
  });

  it.each([
    ['a new commit came', { ...apiPull, head: { ref: 'fix/cart', sha: 'new' } }],
    ['it is a draft again', { ...apiPull, draft: true }],
    ['it is closed', { ...apiPull, state: 'closed' }],
  ])('writes nothing when %s', async (_name, changed) => {
    const github = fakeGh({ ...answered, pull: changed });
    expect((await send('merge:40', 'Merge it', merge().fingerprint, github)).ok).toBe(false);
    expect(github.writes).toEqual([]);
  });

  it('is not ok when GitHub does not confirm, and hides why a call failed', async () => {
    expect((await send('merge:40', 'Merge it', merge().fingerprint, fakeGh({ ...answered, confirm: false }))).ok).toBe(false);
    const failing: RunCommand = async () => Promise.reject(new Error('gh failed (exit code 1).'));
    const result = await send('merge:40', 'Merge it', merge().fingerprint, { writes: [], runCommand: failing });
    expect(result).toMatchObject({ ok: false, problem: expect.stringContaining('GitHub') });
  });
});
