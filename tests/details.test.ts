import { describe, expect, it } from 'vitest';
import { readDetails } from '../server/github/details.ts';
import type { RunCommand } from '../server/interfaces.ts';
import type { ProjectConfig } from '../shared/types.ts';

const project = { repository: 'sam/shop' } as ProjectConfig;
const comment = (day: number, body: string) => ({ body, created_at: `2026-01-0${day}T00:00:00Z` });

const answers: Record<string, unknown> = {
  'repos/sam/shop/issues/12/comments': [comment(1, 'First'), comment(4, '<!-- picker -->\n## **Done**\n\n- see [log](https://x.test)'), comment(2, '<!-- only -->')],
  'repos/sam/shop/pulls': [
    { number: 40, title: 'New cart', state: 'open', draft: true, body: 'Fixes #12', updated_at: '2026-01-03T00:00:00Z' },
    { number: 41, title: 'Other', state: 'open', body: 'Fixes #13', updated_at: '2026-01-09T00:00:00Z' },
  ],
  'repos/sam/shop/issues/40/comments': [comment(5, 'x'.repeat(1000))],
};

const runCommand: RunCommand = async (_command, args) => JSON.stringify(answers[args.at(-1)!.split('?')[0]!]);

describe('readDetails', () => {
  it('lists issue comments and linked pull request activity, newest first and short', async () => {
    const details = await readDetails(project, 12, { ghCommand: 'gh', runCommand });
    expect(details.number).toBe(12);
    expect(details.updates.map((update) => [update.from, update.at.slice(8, 10)])).toEqual([
      ['Pull request', '05'], ['Issue', '04'], ['Pull request', '03'], ['Issue', '01'],
    ]);
    expect(details.updates[0]!.text.length).toBeLessThanOrEqual(200);
    expect(details.updates[1]!.text).toBe('Done see log');
    expect(details.updates[2]!.text).toBe('Draft #40: New cart');
  });

  it('refuses a number that is not one, and says when GitHub fails', async () => {
    await expect(readDetails(project, -1, { ghCommand: 'gh', runCommand })).rejects.toThrow();
    const failing: RunCommand = async () => Promise.reject(new Error('gh failed (exit code 1).'));
    await expect(readDetails(project, 12, { ghCommand: 'gh', runCommand: failing })).rejects.toThrow(/GitHub/);
  });
});
