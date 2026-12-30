import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { macSessionFacts } from '../server/threads/macSessionFacts.ts';
import { MacThreads } from '../server/threads/macThreads.ts';

let home: string;
beforeEach(() => { home = mkdtempSync(path.join(tmpdir(), 'mac-facts-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

function write(filePath: string, content: unknown): void {
  const full = path.join(home, filePath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content));
}
const desktop = (name: string, content: unknown) =>
  write(`Library/Application Support/Claude/claude-code-sessions/a/b/local_${name}.json`, content);

/** A thread a project started: its only prompt is wrapped, so the hooks know no title. */
function threadsWith(facts: () => ReturnType<ReturnType<typeof macSessionFacts>>) {
  const threads = new MacThreads({ filePath: path.join(home, 'threads.json'), readSessionFacts: facts });
  threads.receiveHook({ session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt: '<wake>hello</wake>' });
  return threads;
}

describe('names of Mac sessions', () => {
  it('takes title and web link from the desktop app', () => {
    desktop('1', { cliSessionId: 's1', title: 'Explain the lamp #3', bridgeSessionIds: ['cse_ab1'] });
    expect(threadsWith(macSessionFacts(home)).list()[0])
      .toMatchObject({ title: 'Explain the lamp #3', url: 'https://claude.ai/code/session_ab1' });
  });

  it('falls back to the running session, but not to a name made from the folder', () => {
    write('.claude/sessions/10.json', { sessionId: 's1', name: 'calm-owl-1-26', nameSource: 'derived', bridgeSessionId: 'session_ab2' });
    const facts = macSessionFacts(home);
    expect(threadsWith(facts).list()[0]).toMatchObject({ title: 'Mac thread', url: 'https://claude.ai/code/session_ab2' });
    write('.claude/sessions/11.json', { sessionId: 's1', name: 'Fix the lamp' });
    expect(threadsWith(macSessionFacts(home)).list()[0]?.title).toBe('Fix the lamp');
  });

  it('passes over the generic desktop title, broken files and arrays', () => {
    desktop('1', { cliSessionId: 's1', title: 'Local session (from a project)' });
    desktop('2', '{not json');
    desktop('3', [1]);
    expect(threadsWith(macSessionFacts(home)).list()[0]?.title).toBe('Mac thread');
  });

  it('leaves out a session archived in the desktop app, and sees later changes', () => {
    let now = 0;
    const facts = macSessionFacts(home, () => now);
    const threads = threadsWith(facts);
    expect(threads.list()).toHaveLength(1);
    desktop('1', { cliSessionId: 's1', title: 'Old', isArchived: true });
    now += 60_000;
    expect(threads.list()).toEqual([]);
  });
});
