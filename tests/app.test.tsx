// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult, AppState, Pick, Strategy, TaskView } from '../shared/types.ts';
import { App } from '../web/src/App.tsx';
import type { GraphProps } from '../web/src/props.ts';

vi.mock('../web/src/map/ThreadMap.tsx', () => ({
  ThreadMap: ({ onSelect }: GraphProps) => <button onClick={() => onSelect({ kind: 'task', number: 14 })}>map lawn</button>,
}));
vi.mock('../web/src/map/LaneStrip.tsx', () => ({ LaneStrip: () => <div>lane strip</div> }));
vi.mock('../web/src/map/lit.ts', () => ({ litTasks: () => new Set<number>() }));

// All data here is invented.
function inventedTask(number: number, title: string, changes: Partial<TaskView> = {}): TaskView {
  return {
    number, title, url: `https://example.com/issues/${number}`, lane: 'cloud', size: 'S', milestone: null, impact: 3,
    impactReason: null, reason: 'idle', waitsForResource: null, blockedBy: [], blocks: [], freesCount: 0, steps: [],
    threadIds: [], updatedAt: '2026-01-02T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', ...changes,
  };
}

function inventedState(changes: Partial<AppState> = {}): AppState {
  const picks = Object.fromEntries(['easy', 'impact', 'parallel', 'unblocks', 'blocker']
    .map((strategy) => [strategy, [{ number: 12, lead: 'Impact 5 of 5' }]])) as Record<Strategy, Pick[]>;
  return {
    project: { id: 'demo', name: 'Demo project', repository: 'someone/demo' },
    projects: [{ id: 'demo', name: 'Demo project' }, { id: 'other', name: 'Other project' }],
    checkedAt: new Date().toISOString(),
    checking: false,
    tasks: [
      inventedTask(12, 'Paint the fence', { reason: 'decision', freesCount: 1, blocks: [13], milestone: 'Garden' }),
      inventedTask(13, 'Plant roses', { reason: 'blocked', blockedBy: [12], lane: 'you', milestone: 'Garden' }),
      inventedTask(14, 'Mow the lawn', { lane: 'mac', threadIds: ['mac:one'], reason: 'decision' }),
    ],
    threads: [{
      id: 'mac:one', source: 'mac', lane: 'mac', title: 'Lawn thread', state: 'needs-you', issueNumbers: [14],
      branch: null, updatedAt: new Date().toISOString(), url: 'https://example.com/thread', lastText: 'Which day?',
    }],
    mainThreads: [],
    picks,
    hiddenThreads: 0,
    filter: { leftOut: [], needingYou: 0, withoutMilestone: 1 },
    milestones: [{ title: 'Empty', url: 'https://example.com/milestone/2', openCount: 0, closedCount: 3 }, { title: 'Garden', url: 'https://example.com/milestone/1', openCount: 2, closedCount: 2 }],
    resources: [{ id: 'lm-studio', name: 'LM Studio', known: true, users: [] }],
    questions: [{
      id: 'issue:12:0', kind: 'issue', number: 12, issueNumbers: [12], question: 'Which colour?',
      options: [{ label: 'White', recommended: true }, { label: 'Green', recommended: false }],
      fingerprint: 'abc', url: 'https://example.com/issues/12',
    }],
    sources: [{ name: 'github', ok: true, lastWorkedAt: new Date().toISOString(), problem: null }],
    ...changes,
  };
}

let served: AppState;
let answerResult: ActionResult;
let stateStatus: number;
const requests: { url: string; body: unknown }[] = [];
const openLogin = vi.fn();

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (url.startsWith('/api/state')) return reply(served, stateStatus);
  if (url.startsWith('/api/answer')) return reply(answerResult);
  if (url.startsWith('/api/details')) return reply({ number: 12, updates: [{ from: 'Issue', at: '2026-01-02T00:00:00Z', text: 'Fence measured.' }] });
  return reply({ ok: true });
}

const answersSent = () => requests.filter((request) => request.url === '/api/answer');
const pass = async (milliseconds: number) => { await act(() => vi.advanceTimersByTimeAsync(milliseconds)); };
const tap = async (element: HTMLElement) => { fireEvent.click(element); await pass(0); };
const button = (name: RegExp | string) => screen.getByRole('button', { name });

async function open(): Promise<void> {
  render(<App openLogin={openLogin} />);
  await pass(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  served = inventedState();
  answerResult = { ok: true };
  stateStatus = 200;
  requests.length = 0;
  openLogin.mockReset();
  localStorage.clear();
  vi.stubGlobal('fetch', fakeFetch);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('answering', () => {
  const chooseWhite = async () => {
    await tap(button(/^Answer$/));
    await tap(within(screen.getByRole('dialog', { name: 'Which colour?' })).getByRole('button', { name: /White/ }));
  };

  it('waits five seconds, then posts, and says sent only after the server says ok', async () => {
    await open();
    await chooseWhite();
    expect(screen.getByRole('status').textContent).toContain('Sending in 5 seconds');
    await pass(4900);
    expect(answersSent()).toHaveLength(0);
    await pass(200);
    expect(answersSent()[0]?.body).toEqual({ projectId: 'demo', questionId: 'issue:12:0', optionLabel: 'White', fingerprint: 'abc' });
    expect(screen.getByRole('status').textContent).toContain('Sent to issue #12: White');
  });

  it('sends nothing after Undo', async () => {
    await open();
    await chooseWhite();
    await tap(button('Undo'));
    await pass(6000);
    expect(answersSent()).toHaveLength(0);
  });

  it('keeps a failure on screen with a retry', async () => {
    answerResult = { ok: false, problem: 'The question changed.' };
    await open();
    await chooseWhite();
    await pass(60_000);
    expect(screen.getByRole('status').textContent).toContain('Not sent. The question changed.');
    answerResult = { ok: true };
    await tap(button('Try again'));
    expect(screen.getByRole('status').textContent).toContain('Sent to issue #12');
  });

  it('offers no send button for a thread question, only Open thread', async () => {
    await open();
    await tap(button('map lawn'));
    const dialog = screen.getByRole('dialog', { name: 'Which day?' });
    expect(within(dialog).getByRole('link', { name: 'Open thread' }).getAttribute('href')).toBe('https://example.com/thread');
    expect(within(dialog).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Answer$/ })).toBeNull();
  });
});

describe('details', () => {
  const panel = () => screen.queryByRole('region', { name: 'Details' });

  it('opens with the Details button and shows the latest updates', async () => {
    await open();
    await tap(button('Details'));
    expect(panel()?.textContent).toContain('Fence measured.');
    expect(requests.some((request) => request.url === '/api/details?project=demo&number=12')).toBe(true);
  });

  it('opens on a second tap and closes on a two-finger swipe to the right', async () => {
    await open();
    await tap(button('map lawn'));
    await tap(button('map lawn'));
    expect(panel()).not.toBeNull();
    const fingers = (x: number) => [{ clientX: x, clientY: 100 }, { clientX: x + 20, clientY: 140 }];
    const page = screen.getByTestId('page');
    fireEvent.touchStart(page, { touches: fingers(100) });
    fireEvent.touchMove(page, { touches: fingers(200) });
    expect(panel()).toBeNull();
  });
});

describe('milestone filter', () => {
  const sentLeftOut = () => {
    const url = new URL(requests.filter((request) => request.url.startsWith('/api/state')).at(-1)!.url, 'http://x');
    const text = url.searchParams.get('leftOut');
    return text ? (JSON.parse(text) as Record<string, string[]>).demo : [];
  };
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });

  it('ticks and unticks with a tap, with All and None, and remembers it', async () => {
    await open();
    await tap(button(/Milestones/));
    expect(screen.queryByRole('checkbox', { name: /Empty/ })).toBeNull();
    await tap(box(/Garden/));
    expect(sentLeftOut()).toEqual(['Garden']);
    expect(box(/Garden/).getAttribute('aria-checked')).toBe('false');
    expect(button(/Milestones/).textContent).toContain('1/2');
    await tap(button('None'));
    expect(sentLeftOut()).toEqual(['Empty', 'Garden', '']);
    cleanup();
    await open();
    expect(sentLeftOut()).toEqual(['Empty', 'Garden', '']);
    await tap(button(/Milestones/));
    await tap(button('All'));
    expect(sentLeftOut()).toEqual([]);
  });

  it('shows milestones without open issues only when asked', async () => {
    await open();
    await tap(button(/Milestones/));
    await tap(screen.getByRole('switch', { name: 'Show empty milestones' }));
    expect(box(/Empty/)).toBeTruthy();
  });

  it('says what is left out, offers Show all, and brings a left-out blocker back', async () => {
    served = inventedState({
      tasks: [inventedTask(13, 'Plant roses', { blockedBy: [12] })], questions: [],
      filter: { leftOut: [{ number: 12, title: 'Paint the fence', milestone: 'Garden' }], needingYou: 1, withoutMilestone: 0 },
      picks: { ...inventedState().picks, impact: [{ number: 13, lead: 'Impact 3 of 5' }] },
    });
    localStorage.setItem('status-graph-left-out', JSON.stringify({ demo: ['Garden'] }));
    await open();
    expect(screen.getByTestId('left-out').textContent).toContain('1 issue left out, 1 needs you');
    await tap(button('Details'));
    await tap(button(/#12\s*Paint the fence/));
    expect(sentLeftOut()).toEqual([]);
    await tap(button('Show all'));
  });

  it('says so when nothing is included', async () => {
    served = inventedState({
      tasks: [], questions: [], picks: { easy: [], impact: [], parallel: [], unblocks: [], blocker: [] },
      filter: { leftOut: [{ number: 12, title: 'Paint the fence', milestone: 'Garden' }], needingYou: 0, withoutMilestone: 0 },
    });
    await open();
    expect(screen.getByText(/No open issues to show/)).toBeTruthy();
  });
});

describe('hiding a thread', () => {
  const sentHidden = () => new URL(requests.filter((request) => request.url.startsWith('/api/state')).at(-1)!.url, 'http://x').searchParams.get('hidden');

  it('hides the chosen thread on this device and remembers it', async () => {
    served = inventedState({ questions: [], picks: { ...inventedState().picks, impact: [{ number: 14, lead: 'Impact 3 of 5' }] } });
    await open();
    await tap(button('Hide thread'));
    expect(JSON.parse(sentHidden()!)).toEqual({ 'mac:one': served.threads[0]!.updatedAt });
    cleanup();
    await open();
    expect(sentHidden()).toContain('mac:one');
  });
});

describe('states of the page', () => {
  it('shows loading before the first answer', () => {
    render(<App openLogin={openLogin} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('goes to the login page when the passcode session ended', async () => {
    stateStatus = 401;
    await open();
    expect(openLogin).toHaveBeenCalled();
    expect(screen.getByText('Enter your passcode again.')).toBeTruthy();
  });

  it('names a failed source and when it last worked', async () => {
    const lastWorkedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    served = inventedState({ sources: [{ name: 'claude-ai', ok: false, lastWorkedAt, problem: 'Cloud threads could not be read.' }] });
    await open();
    expect(screen.getByRole('alert').textContent).toContain('Cloud threads could not be read. Last worked 12 min ago.');
  });

  it('reads again every minute while the page is visible', async () => {
    await open();
    await pass(61_000);
    expect(requests.filter((request) => request.url.startsWith('/api/state'))).toHaveLength(2);
  });

  it('switches to the Lanes screen and to another project', async () => {
    await open();
    await tap(button('Lanes'));
    expect(screen.getByRole('heading', { name: 'Mac lane' })).toBeTruthy();
    await tap(button(/Demo project/));
    await tap(button('Other project'));
    expect(requests.at(-1)?.url).toBe('/api/state?project=other');
  });
});
