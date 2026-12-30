import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpServer } from '../server/http.ts';
import type { Secrets, StateSource } from '../server/interfaces.ts';
import { loadSecrets, setPasscode } from '../server/secrets.ts';

const passcode = 'open sesame';
let webFolder: string;
let secrets: Secrets;
let server: Server;
let port: number;
let now: number;
let state: { [Method in keyof StateSource]: ReturnType<typeof vi.fn> };

beforeAll(() => {
  const folder = mkdtempSync(join(tmpdir(), 'status-graph-http-'));
  setPasscode(folder, passcode);
  secrets = loadSecrets(folder);
  webFolder = join(folder, 'web');
  mkdirSync(join(webFolder, 'assets'), { recursive: true });
  writeFileSync(join(webFolder, 'index.html'), '<p>the page</p>');
  writeFileSync(join(webFolder, 'assets/app.js'), 'run()');
  writeFileSync(join(webFolder, '.hidden'), 'hidden');
  writeFileSync(join(folder, 'outside.txt'), 'outside');
});

beforeEach(async () => {
  now = Date.parse('2026-01-01T00:00:00Z');
  state = {
    getState: vi.fn(() => ({ tasks: [] })),
    update: vi.fn(async () => {}),
    receiveHook: vi.fn(),
    getDetails: vi.fn(async (_projectId: string, number: number) => ({ number, updates: [] })),
    answer: vi.fn(async () => ({ ok: true })),
    linkThread: vi.fn(() => ({ ok: true })),
  };
  server = createHttpServer({
    state: state as unknown as StateSource,
    allowedHosts: () => ['localhost', '127.0.0.1', 'my-mac.local', '::1'],
    webFolder,
    secrets,
    now: () => now,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

interface Reply { status: number; headers: IncomingHttpHeaders; body: string }

function send(method: string, path: string, headers: OutgoingHttpHeaders = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, method, path, headers }, (reply) => {
      let text = '';
      reply.on('data', (chunk) => { text += chunk; });
      reply.on('end', () => resolve({ status: reply.statusCode!, headers: reply.headers, body: text }));
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

const origin = () => `http://127.0.0.1:${port}`;

function login(value = passcode, headers: OutgoingHttpHeaders = {}) {
  return send('POST', '/login', { origin: origin(), 'content-type': 'application/x-www-form-urlencoded', ...headers },
    new URLSearchParams({ passcode: value }).toString());
}

async function cookie(): Promise<string> {
  return (await login()).headers['set-cookie']![0]!.split(';')[0]!;
}

async function post(path: string, value: unknown, headers: OutgoingHttpHeaders = {}) {
  return send('POST', path, { cookie: await cookie(), origin: origin(), 'content-type': 'application/json', ...headers },
    typeof value === 'string' ? value : JSON.stringify(value));
}

describe('without a cookie', () => {
  it('answers 401 to the API and sends pages to the login page', async () => {
    for (const path of ['/api/state', '/api/details?project=a&number=1', '/api/nothing']) {
      expect((await send('GET', path)).status).toBe(401);
    }
    for (const path of ['/', '/index.html', '/assets/app.js']) {
      const reply = await send('GET', path);
      expect([reply.status, reply.headers.location]).toEqual([303, '/login']);
    }
    expect((await send('POST', '/api/answer', { origin: origin() }, '{}')).status).toBe(401);
    expect(state.getState).not.toHaveBeenCalled();
  });

  it('shows the login page with security headers', async () => {
    const reply = await send('GET', '/login');
    expect(reply.status).toBe(200);
    expect(reply.body).toContain('name="passcode"');
    expect(reply.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(reply.headers['content-security-policy']).toContain("default-src 'self'");
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers['referrer-policy']).toBe('same-origin');
  });
});

describe('login', () => {
  it('sets a signed, HttpOnly, strict cookie that opens the page', async () => {
    const reply = await login();
    expect([reply.status, reply.headers.location]).toEqual([303, '/']);
    const set = reply.headers['set-cookie']![0]!;
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Strict/);
    const page = await send('GET', '/', { cookie: set.split(';')[0] });
    expect(page.body).toBe('<p>the page</p>');
  });

  it('refuses a changed or old cookie', async () => {
    const good = await cookie();
    expect((await send('GET', '/api/state', { cookie: `${good}0` })).status).toBe(401);
    expect((await send('GET', '/api/state', { cookie: good.replace(/=\d/, '=9') })).status).toBe(401);
    now += 200 * 24 * 60 * 60_000;
    expect((await send('GET', '/api/state', { cookie: good })).status).toBe(401);
  });

  it('locks after five wrong tries, also for the right passcode, then opens again', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await login('wrong one')).status).toBe(401);
    const locked = await login();
    expect(locked.status).toBe(429);
    expect(locked.headers['set-cookie']).toBeUndefined();
    now += 16 * 60_000;
    expect((await login()).status).toBe(303);
  });

  it('counts tries that arrive together', async () => {
    const replies = await Promise.all(Array.from({ length: 12 }, () => login('wrong one')));
    expect(replies.filter((reply) => reply.status === 401)).toHaveLength(5);
  });

  it('refuses another origin', async () => {
    expect((await login(passcode, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await login(passcode, { origin: 'null' })).status).toBe(403);
  });
});

describe('host header', () => {
  it.each(['evil.example', 'evil.example:3200', 'my-mac.local.evil.example', 'my-mac.local@evil.example'])('refuses %j', async (host) => {
    const reply = await send('GET', '/login', { host });
    expect(reply.status).toBe(403);
    expect(reply.body).not.toContain('passcode"');
  });

  it.each(['my-mac.local:3200', 'My-Mac.local', 'localhost:1', '[::1]:3200'])('answers to %s', async (host) => {
    expect((await send('GET', '/login', { host })).status).toBe(200);
  });
});

describe('api', () => {
  it('passes the routes to the state', async () => {
    const signedIn = { cookie: await cookie() };
    expect(JSON.parse((await send('GET', '/api/state?project=shop', signedIn)).body)).toEqual({ tasks: [] });
    expect(state.getState).toHaveBeenCalledWith('shop', undefined, undefined);
    expect(JSON.parse((await send('GET', '/api/details?project=shop&number=7', signedIn)).body)).toEqual({ number: 7, updates: [] });
    expect((await send('GET', '/api/details?project=shop&number=x', signedIn)).status).toBe(400);
    expect((await post('/api/update', {})).status).toBe(200);
    expect(state.update).toHaveBeenCalled();
    const answer = { projectId: 'shop', questionId: 'merge:1', optionLabel: 'Merge', fingerprint: 'f' };
    expect(JSON.parse((await post('/api/answer', { ...answer, extra: 1 })).body)).toEqual({ ok: true });
    expect(state.answer).toHaveBeenCalledWith(answer);
    await post('/api/thread-link', { threadId: 'mac:1', issueNumber: null });
    expect(state.linkThread).toHaveBeenCalledWith('mac:1', null);
  });

  it('checks what is posted', async () => {
    expect((await post('/api/answer', { projectId: 'shop' })).status).toBe(400);
    expect((await post('/api/answer', 'not json')).status).toBe(400);
    expect((await post('/api/thread-link', { threadId: 'a', issueNumber: -1 })).status).toBe(400);
    expect((await post('/api/answer', { projectId: 'x'.repeat(100_000) })).status).toBe(413);
    expect((await post('/api/update', {}, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await send('POST', '/api/update', { cookie: await cookie() })).status).toBe(403);
    expect((await post('/api/update', {}, { 'content-type': 'text/plain' })).status).toBe(415);
    expect(state.answer).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
  });

  it('never shows why something broke', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.getState.mockImplementation(() => { throw new Error('secret /Users/someone/path'); });
    const reply = await send('GET', '/api/state', { cookie: await cookie() });
    expect(reply.status).toBe(500);
    expect(reply.body).not.toMatch(/secret|Users|\bat /);
  });
});

describe('hook', () => {
  const report = (headers: OutgoingHttpHeaders, body = '{"hook_event_name":"Stop"}') =>
    send('POST', '/api/hook', { 'content-type': 'application/json', ...headers }, body);

  it('takes a report with the key, without a cookie', async () => {
    expect((await report({ 'x-status-graph-key': secrets.hookKey })).status).toBe(200);
    expect(state.receiveHook).toHaveBeenCalledWith({ hook_event_name: 'Stop' });
  });

  it('refuses a missing or wrong key and a browser from elsewhere', async () => {
    expect((await report({})).status).toBe(401);
    expect((await report({ 'x-status-graph-key': 'wrong' })).status).toBe(401);
    expect((await report({ 'x-status-graph-key': secrets.hookKey, origin: 'http://evil.example' })).status).toBe(403);
    expect(state.receiveHook).not.toHaveBeenCalled();
  });
});

describe('static files', () => {
  it.each(['/../outside.txt', '/%2e%2e/outside.txt', '/..%2foutside.txt', '/assets/%2e%2e%2f%2e%2e%2foutside.txt', '/.hidden', '/assets', '/%00', '/%E0%A4%A'])(
    'does not give out %s', async (path) => {
      const reply = await send('GET', path, { cookie: await cookie() });
      expect(reply.status).toBe(404);
      expect(reply.body).not.toMatch(/outside|hidden/);
    });

  it('serves a built file with its type', async () => {
    const reply = await send('GET', '/assets/app.js', { cookie: await cookie() });
    expect(reply.headers['content-type']).toContain('javascript');
    expect(reply.body).toBe('run()');
  });
});
