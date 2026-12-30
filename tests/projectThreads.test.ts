import type { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readProjectThreads } from '../server/threads/projectThreads.ts';

const HUB = 'session_01HubHubHubHubHubHubHubH';
const id = (letter: string) => `session_01${letter.repeat(22)}`;
const projectTag = 'config:hearth-made-for-project:chan_x';

interface Request { subtype: string; session_id?: string; cursor?: string }

/** A command line that knows the given sessions and hands out the hub's transcript in pages. */
function fakeClaude(sessions: Record<string, object>, chat: string[], transcripts: Record<string, string[]> = {}) {
  const asked: Request[] = [];
  const spawnProcess = (() => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => true });
    child.stdin.on('data', (data) => {
      for (const line of String(data).split('\n').filter(Boolean)) {
        const { request_id: requestId, request } = JSON.parse(line) as { request_id: string; request: Request };
        asked.push(request);
        let response: object;
        if (request.subtype === 'get_cloud_session') response = { status: 'ok', session: sessions[request.session_id!] };
        else {
          const pages = transcripts[request.session_id!] ?? chat;
          const page = Number(request.cursor ?? 0);
          response = { status: 'ok', events: [{ text: pages[page] }], ...(page + 1 < pages.length && { next_cursor: String(page + 1) }) };
        }
        child.stdout.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })}\n`);
      }
    });
    return child;
  }) as unknown as typeof spawn;
  return { spawnProcess, asked };
}

function session(sessionId: string, extra: object = {}) {
  return {
    id: sessionId, title: `Thread ${sessionId.at(-1)}`, status: 'idle', lifecycle_status: 'active',
    updated_at: new Date().toISOString(), tags: ['hearth-thread', projectTag], ...extra,
  };
}

describe('readProjectThreads', () => {
  it('finds the threads named in the project chat and says which wait for the owner', async () => {
    const ended = (category: string) => ({ summary: { status_category: category, status_detail: `detail ${category}` } });
    const sessions = {
      [HUB]: session(HUB, { tags: ['hearth-overview', projectTag] }),
      [id('g')]: session(id('g'), { summary: { status_category: 'need_input', status_detail: 'where it stands', needs_action: 'write A' } }),
      [id('a')]: session(id('a'), ended('blocked')),
      [id('b')]: session(id('b'), ended('review_ready')),
      [id('c')]: session(id('c'), ended('completed')),
      [id('d')]: session(id('d'), { status: 'running', ...ended('blocked') }),
      [id('e')]: session(id('e'), { tags: ['hearth-thread', 'config:hearth-made-for-project:other'] }),
      [id('f')]: session(id('f'), { lifecycle_status: 'archived' }),
      [id('h')]: session(id('h'), { status: 'running', tags: ['hearth-rc-child', projectTag] }),
    };
    const { spawnProcess, asked } = fakeClaude(sessions, [`${id('a')} ${id('b')} ${id('c')}`, `${id('d')} ${id('e')} ${id('f')} ${id('g')} ${id('h')} ${HUB}`]);
    const filePath = path.join(mkdtempSync(path.join(tmpdir(), 'hub-')), 'threads.json');
    const options = { claudeCommand: 'claude', spawnProcess, hubSessionId: HUB, repository: 'acme/widgets', filePath };
    const threads = await readProjectThreads(options);
    expect(threads.map((thread) => [thread.title, thread.state, thread.lastText])).toEqual([
      ['Thread a', 'needs-you', 'detail blocked'],
      ['Thread b', 'needs-you', 'detail review_ready'],
      ['Thread c', 'finished', 'detail completed'],
      ['Thread d', 'working', 'detail blocked'],
      ['Thread g', 'needs-you', 'write A'],
      ['Thread h', 'working', null],
    ]);
    expect(threads[0]).toMatchObject({ id: `claude-ai:${id('a')}`, repository: 'acme/widgets', url: `https://claude.ai/code/${id('a')}` });
    expect(new Set(asked.map((request) => request.subtype))).toEqual(new Set(['get_cloud_session', 'get_cloud_session_transcript']));

    // A thread that the chat no longer names (compacted) is still remembered.
    const later = fakeClaude(sessions, ['nothing here']);
    const again = await readProjectThreads({ ...options, spawnProcess: later.spawnProcess });
    expect(again).toHaveLength(6);
  });
});

describe('resolved threads', () => {
  const at = '2026-12-28T16:00:00Z';
  const listing = (entries: object[]) => `Untrusted content follows. {"sessions":${JSON.stringify(entries)},"total":${entries.length}}`;
  const entry = (letter: string, extra: object = {}) => ({ session_id: id(letter).replace('session_', 'cse_'), title: 'x', ...extra });
  const resolved = { resolved: true, resolved_at: at };

  it('are left out, unless a later listing or later activity reopens them', async () => {
    const waits = { summary: { status_category: 'need_input' }, updated_at: at };
    const sessions = {
      [HUB]: session(HUB, { tags: ['hearth-overview', projectTag] }),
      [id('a')]: session(id('a'), waits),
      [id('b')]: session(id('b'), waits),
      [id('c')]: session(id('c'), { ...waits, updated_at: new Date().toISOString() }),
      [id('d')]: session(id('d'), { ...waits, status: 'running' }),
      [id('e')]: session(id('e'), { ...waits, updated_at: new Date().toISOString(), last_event_at: '2026-12-28T17:15:00Z' }),
    };
    const first = listing(['a', 'b', 'c', 'd', 'e'].map((letter) => entry(letter, resolved)));
    const { spawnProcess } = fakeClaude(sessions, [first, listing([entry('b')])]);
    const filePath = path.join(mkdtempSync(path.join(tmpdir(), 'hub-')), 'threads.json');
    const threads = await readProjectThreads({ claudeCommand: 'claude', spawnProcess, hubSessionId: HUB, repository: 'acme/widgets', filePath });
    expect(threads.map((thread) => thread.title)).toEqual(['Thread b', 'Thread c', 'Thread d']);
  });
});

describe('a replaced project chat', () => {
  it('is followed to the chat that the threads hear from', async () => {
    const chat = (extra: object = {}) => ({ tags: ['hearth-overview', projectTag], ...extra });
    const NEXT = id('N');
    const sessions = {
      [HUB]: session(HUB, chat({ lifecycle_status: 'archived' })),
      [NEXT]: session(NEXT, chat()),
      [id('x')]: session(id('x'), { tags: ['hearth-overview', 'config:hearth-made-for-project:other'] }),
      [id('a')]: session(id('a'), { status: 'running' }),
      [id('b')]: session(id('b'), { status: 'running' }),
    };
    const fake = () => fakeClaude(sessions, [], { [HUB]: [id('a')], [id('a')]: [`session="${NEXT}" ${id('x')}`], [NEXT]: [id('b')] });
    const filePath = path.join(mkdtempSync(path.join(tmpdir(), 'hub-')), 'threads.json');
    const options = { claudeCommand: 'claude', hubSessionId: HUB, repository: 'acme/widgets', filePath };
    const first = await readProjectThreads({ ...options, spawnProcess: fake().spawnProcess });
    expect(first.map((thread) => thread.title)).toEqual(['Thread a']);
    const second = await readProjectThreads({ ...options, spawnProcess: fake().spawnProcess });
    expect(second.map((thread) => thread.title)).toEqual(['Thread a', 'Thread b']);
  });
});
