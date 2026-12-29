import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunCommand } from '../server/interfaces.ts';
import { Scores } from '../server/scores.ts';
import { task } from './model.fixtures.ts';

type Call = { args: string[]; stdin: string };

function fakeClaude(calls: Call[], answer: (numbers: number[]) => unknown = scoreAll): RunCommand {
  return async (_command, args, options) => {
    const stdin = options?.stdin ?? '';
    calls.push({ args, stdin });
    const numbers = (JSON.parse(stdin) as { number: number }[]).map((issue) => issue.number);
    return JSON.stringify({ type: 'result', is_error: false, result: '```json\n' + JSON.stringify(answer(numbers)) + '\n```' });
  };
}
const scoreAll = (numbers: number[]) => numbers.map((number) => ({ number, impact: 3, reason: 'Invented reason.', notYet: false }));
const newFile = () => join(mkdtempSync(join(tmpdir(), 'scores-test-')), 'deep', 'scores.json');
const open = (filePath: string, runCommand: RunCommand) => new Scores({ filePath, claudeCommand: 'claude', runCommand });

describe('Scores', () => {
  it('scores in batches, keeps them on disk and rescores only changed issues', async () => {
    const calls: Call[] = [];
    const filePath = newFile();
    const tasks = Array.from({ length: 25 }, (_, i) => task(i + 1));
    await open(filePath, fakeClaude(calls)).refresh('demo', tasks);
    expect(calls).toHaveLength(2);

    const again = open(filePath, fakeClaude(calls));
    expect(again.current(tasks).size).toBe(25);
    await again.refresh('demo', tasks.map((t) => (t.number === 7 ? { ...t, title: 'Changed', updatedAt: 'later' } : { ...t, updatedAt: 'later' })));
    expect(calls).toHaveLength(3);
    expect(JSON.parse(calls[2]!.stdin)).toHaveLength(1);
    expect(readFileSync(filePath, 'utf8')).toContain('Invented reason.');
  });

  it('starts claude with no tools, hooks, MCP or settings and sends issue text only through stdin', async () => {
    const calls: Call[] = [];
    await open(newFile(), fakeClaude(calls)).refresh('demo', [task(1, { title: 'SECRET-WORD' })]);
    const { args, stdin } = calls[0]!;
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('{"disableAllHooks":true}');
    expect(args.join(' ')).not.toContain('SECRET-WORD');
    expect(stdin).toContain('SECRET-WORD');
  });

  it('lets a hand-set label win, even before any scoring', () => {
    const scores = open(newFile(), fakeClaude([]));
    expect(scores.current([task(1, { labels: ['impact:5'] }), task(2)])).toEqual(
      new Map([[1, { impact: 5, reason: 'Set by hand with a label.', notYet: false, setByHand: true }]]),
    );
  });

  it('ignores answers that are out of range or about other issues', async () => {
    const scores = open(newFile(), fakeClaude([], () => [
      { number: 1, impact: 9, reason: 'x', notYet: false },
      { number: 99, impact: 2, reason: 'x', notYet: false },
      { number: 2, impact: 2, reason: 'Two\nlines', notYet: true },
    ]));
    const tasks = [task(1), task(2)];
    await scores.refresh('demo', tasks);
    expect([...scores.current(tasks)]).toEqual([[2, { impact: 2, reason: 'Two lines', notYet: true, setByHand: false }]]);
  });

  it('reports a failure in plain words without failing the caller', async () => {
    const scores = open(newFile(), async () => { throw new Error('boom'); });
    await scores.refresh('demo', [task(1)]);
    expect(scores.status()).toMatchObject({ name: 'scores', ok: false, lastWorkedAt: null, problem: 'Claude could not score the tasks.' });
  });

  it('does not run twice at the same time', async () => {
    const calls: Call[] = [];
    const scores = open(newFile(), fakeClaude(calls));
    await Promise.all([scores.refresh('demo', [task(1)]), scores.refresh('demo', [task(1)])]);
    expect(calls).toHaveLength(1);
  });
});
