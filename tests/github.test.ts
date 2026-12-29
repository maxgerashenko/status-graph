import { describe, expect, it } from 'vitest';
import { parseBlockedBy, parseOpenQuestions, readGitHub } from '../server/github/read.ts';
import type { RunCommand } from '../server/interfaces.ts';
import type { ProjectConfig } from '../shared/types.ts';

const project: ProjectConfig = {
  id: 'shop',
  name: 'Shop',
  repository: 'sam/shop',
  laneLabels: { 'runs-on:cloud': 'cloud', 'runs-on:person': 'you' },
  sizeLabels: { 'size:M': 'M' },
  decisionLabel: 'decision',
  inProgressLabel: 'coding',
  folderNames: ['shop'], projectChats: [],
};

function issue(number: number, body: string | null = null, more: object = {}) {
  return {
    number,
    title: `Task ${number}`,
    html_url: `https://github.com/sam/shop/issues/${number}`,
    labels: [],
    milestone: null,
    assignees: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    body,
    ...more,
  };
}

function pull(number: number, body: string | null = null, more: object = {}) {
  return {
    number,
    title: `Change ${number}`,
    html_url: `https://github.com/sam/shop/pull/${number}`,
    draft: false,
    head: { ref: `fix/${number}`, sha: `sha${number}` },
    labels: [{ name: 'auto' }],
    updated_at: '2026-01-03T00:00:00Z',
    body,
    ...more,
  };
}

function fakeGh({ issues = [] as object[], pulls = [] as object[], milestones = [] as object[] }) {
  const paths: string[] = [];
  const runCommand: RunCommand = async (command, args) => {
    expect([command, args[0]]).toEqual(['gh', 'api']);
    const path = args.at(-1) ?? '';
    paths.push(path);
    const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
    const onePage = (items: object[]) => JSON.stringify(items.slice((page - 1) * 100, page * 100));
    if (path === 'user') return JSON.stringify({ login: 'sam' });
    if (path.startsWith('repos/sam/shop/issues?')) return onePage(issues);
    if (path.startsWith('repos/sam/shop/pulls?')) return onePage(pulls);
    if (path.startsWith('repos/sam/shop/milestones?')) return onePage(milestones);
    throw new Error('gh failed (exit code 1).');
  };
  return { paths, runCommand };
}

const read = (github: Parameters<typeof fakeGh>[0]) =>
  readGitHub(project, { ghCommand: 'gh', runCommand: fakeGh(github).runCommand });

async function readPull(body: string | null, more: object = {}) {
  return (await read({ pulls: [pull(50, body, more)] })).pullRequests[0]!;
}

describe('parseBlockedBy', () => {
  it.each([
    ['## Blocked by\n#12, #13 and #12\n\n## Scope\n- Blocks: #99', [12, 13]],
    ['See #1.\r\n\r\n## Blocked by\r\n\r\n- #12 (login first)\r\n- #14\r\n\r\n## Verify\r\n#15', [12, 14]],
    ['## Blocked by\nnone', []],
    ['## Blocked by\nNone (login merged in PR #17)', []],
    ['## Blocked by\n<!-- #3 for example -->\n#4', [4]],
    ['**Blocked by:** #16', []],
    ['```\n## Blocked by\n#22\n```', []],
    ['## Blocked by\nother/repo#23, abc#24, #25', [25]],
    ['', []],
  ])('reads %j', (body, expected) => {
    expect(parseBlockedBy(body)).toEqual(expected);
  });
});

describe('parseOpenQuestions', () => {
  it('reads bold and plain questions, with continuation lines', () => {
    const body = [
      '## Open questions',
      '<!-- returns-to: design -->',
      '',
      '**Which colour?** It shows on the sign.',
      '- [ ] Option A (recommended): **blue**',
      '  because it is calm',
      '- [ ] Option B: red',
      '',
      'Which size?',
      '',
      '- [ ] Small',
      '',
      '**Already answered?**',
      '- [x] Yes',
      '- [ ] No',
      '',
      '**No boxes here**',
      '',
      '## Verify',
      '- [ ] not a question',
    ].join('\r\n');
    expect(parseOpenQuestions(body)).toEqual([
      { question: 'Which colour? It shows on the sign.', options: ['Option A (recommended): blue because it is calm', 'Option B: red'] },
      { question: 'Which size?', options: ['Small'] },
    ]);
  });

  it('is empty for none or a missing section', () => {
    expect(parseOpenQuestions('## Open questions\nnone')).toEqual([]);
    expect(parseOpenQuestions('- [ ] a')).toEqual([]);
  });
});

describe('readGitHub', () => {
  it('fills a task', async () => {
    const body = 'Start\r\n## Verify\r\n- [x] One\r\n* [ ] **Two**\r\n```\r\n- [ ] code\r\n```\r\n## Open questions\r\n**Q?**\r\n- [ ] A\r\n';
    const { tasks, login, readAt } = await read({
      issues: [
        issue(1, body, {
          labels: [{ name: 'size:M' }, { name: 'runs-on:person' }, { name: 'constructor' }],
          milestone: { title: 'First' },
          assignees: [{ login: 'sam' }],
        }),
      ],
    });
    expect(tasks).toEqual([
      {
        number: 1,
        title: 'Task 1',
        url: 'https://github.com/sam/shop/issues/1',
        labels: ['size:M', 'runs-on:person', 'constructor'],
        lane: 'you',
        size: 'M',
        milestone: 'First',
        assignees: ['sam'],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
        bodyStart: body.replace(/\r\n/g, '\n'),
        openBlockers: [],
        waitingBehind: [],
        steps: [{ text: 'One', done: true }, { text: 'Two', done: false }],
        openQuestions: [{ question: 'Q?', options: ['A'] }],
      },
    ]);
    expect(login).toBe('sam');
    expect(Number.isNaN(Date.parse(readAt))).toBe(false);
  });

  it('pages, leaves out pull requests and counts what waits behind, also in a circle', async () => {
    const issues = [
      issue(1, '## Blocked by\n#1, #77, #999'),
      issue(2, '## Blocked by\n#1'),
      issue(3, '## Blocked by\n#2, #4'),
      issue(4, '## Blocked by\n#3'),
      issue(999, null, { pull_request: {} }),
      ...Array.from({ length: 100 }, (_, index) => issue(index + 100)),
    ];
    const { tasks } = await read({ issues });
    expect(tasks).toHaveLength(104);
    expect(tasks.slice(0, 4).map((task) => [task.number, task.openBlockers, task.waitingBehind])).toEqual([
      [1, [], [2, 3, 4]],
      [2, [1], [3, 4]],
      [3, [2, 4], [4]],
      [4, [3], [3]],
    ]);
  });

  it('reads milestones', async () => {
    const milestone = { title: 'First', html_url: 'https://github.com/sam/shop/milestone/1', open_issues: 2, closed_issues: 3 };
    expect((await read({ milestones: [milestone] })).milestones).toEqual([
      { title: 'First', url: milestone.html_url, openCount: 2, closedCount: 3 },
    ]);
  });

  it('says what could not be read, without repeating the answer', async () => {
    const garbled: RunCommand = async () => '<html>secret';
    const problem = await readGitHub(project, { ghCommand: 'gh', runCommand: garbled }).catch((error: Error) => error.message);
    expect(problem).toMatch(/GitHub/);
    expect(problem).not.toContain('secret');
  });

  it('fills a pull request', async () => {
    expect(await readPull(null, { draft: true })).toEqual({
      number: 50,
      title: 'Change 50',
      url: 'https://github.com/sam/shop/pull/50',
      draft: true,
      branch: 'fix/50',
      headSha: 'sha50',
      labels: ['auto'],
      updatedAt: '2026-01-03T00:00:00Z',
      closesIssues: [],
      userSteps: [],
      saysWait: false,
    });
  });

  it.each([
    ['Fixes #1', [1]],
    ['closes: #2\r\nRESOLVED sam/shop#3', [2, 3]],
    ['Fix #4, #5 and #6. See #7', [4, 5, 6]],
    ['Resolves https://github.com/sam/shop/issues/8', [8]],
    ['Fixes other/repo#9, prefixes #10', []],
    ['Refs #12 (not closing it). This does not fix #13', []],
    ['<!-- Fixes #14 --> and `Fixes #15`', []],
  ])('reads what %j closes', async (body, expected) => {
    expect((await readPull(body)).closesIssues).toEqual(expected);
  });

  it('lists the open steps for the user, without merge boxes', async () => {
    const body = [
      '## Verify', '### Automatic', '- [ ] Run the tests', '### User', '- [ ] **Live call:** say yes', '- [x] Done',
      '- [ ] Verified to merge when green', '- [ ] Merge it', '#### More', '1. [ ] Look at the page', '## Notes', '- [ ] Else',
    ].join('\r\n');
    expect((await readPull(body)).userSteps).toEqual(['Live call: say yes', 'Look at the page']);
  });

  it.each([
    'Do not merge until the sale is over',
    "Don't merge yet.",
    'Please don’t merge this before Monday',
    '- [ ] Do not merge before the switch is on',
    '**DO NOT MERGE**',
    'This should not be merged until #8 is done',
    'Wait for #8 before merging',
    'Hold off on merging, please',
  ])('sees that %j asks to wait', async (body) => {
    expect((await readPull(body)).saysWait).toBe(true);
  });

  it.each([
    'Live call: wait for "Are you there?", say yes',
    'Agents do not merge their own changes',
    'Shops that do not merge carts lose items',
    '- [x] Do not merge before the switch is on',
    '<!-- Do not merge until reviewed -->',
    '- [ ] Verified to merge when green',
  ])('does not see a wait in %j', async (body) => {
    expect((await readPull(body)).saysWait).toBe(false);
  });

  it('sees a wait in the title', async () => {
    expect((await readPull(null, { title: '[Do not merge] New cart' })).saysWait).toBe(true);
  });
});
