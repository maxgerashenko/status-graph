import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import type { AnswerRequest } from '../shared/types.ts';
import type { HttpOptions } from './interfaces.ts';
import { passcodeMatches } from './secrets.ts';

const COOKIE_NAME = 'status_graph_session';
const COOKIE_LASTS_SECONDS = 90 * 24 * 60 * 60;
const WRONG_TRIES_FOR_ONE_ADDRESS = 5;
// A device can change its address, so all of them together have a limit too.
const WRONG_TRIES_FOR_ALL = 30;
const WRONG_TRIES_COUNT_FOR_MS = 15 * 60_000;
const BODY_LIMIT_BYTES = 16 * 1024;
const HOOK_BODY_LIMIT_BYTES = 1024 * 1024;

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // "no-referrer" would make the browser send "Origin: null" with the login form.
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** A refusal with words that are safe to show. */
class Refused extends Error {
  readonly status: number;
  constructor(status: number, problem: string) {
    super(problem);
    this.status = status;
  }
}

interface Exchange {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
}

/** The page's left-out milestone titles by project id; anything else counts as nothing left out. */
function parseLeftOut(text: string | null): Record<string, string[]> | undefined {
  if (!text) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return undefined;
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string[]] =>
      Array.isArray(entry[1]) && entry[1].every((title) => typeof title === 'string')));
  } catch {
    return undefined;
  }
}

/** The page's hidden threads: thread id to the time it last changed before it was hidden. */
function parseHidden(text: string | null): Record<string, string> | undefined {
  if (!text) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return undefined;
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return undefined;
  }
}

export function createHttpServer(options: HttpOptions): Server {
  const now = options.now ?? Date.now;
  const wrongTries = new WrongTries(now);
  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => fail(response, error));
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  return server;

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
    // Against DNS rebinding: a foreign name that points at this Mac is turned away.
    if (!isAllowedHost(request.headers.host, options.allowedHosts())) throw new Refused(403, 'This address is not allowed.');
    const url = parseUrl(request.url);
    const exchange = { request, response, url };
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (url.pathname === '/api/hook') return receiveHook(exchange);
    if (!isRead) checkOrigin(request);
    if (url.pathname === '/login') return isRead ? sendLoginPage(response, 200) : logIn(exchange);
    if (!isSignedIn(request)) return turnAway(exchange);
    if (url.pathname.startsWith('/api/')) return handleApi(exchange);
    if (!isRead) throw new Refused(405, 'Not possible here.');
    return sendFile(exchange);
  }

  function turnAway({ response, url }: Exchange): void {
    if (url.pathname.startsWith('/api/')) throw new Refused(401, 'Please sign in again.');
    redirect(response, '/login');
  }

  async function logIn({ request, response }: Exchange): Promise<void> {
    const passcode = new URLSearchParams(await readBody(request, BODY_LIMIT_BYTES)).get('passcode') ?? '';
    const address = request.socket.remoteAddress ?? '';
    // Counted before the check, so that tries sent together can't slip past the limit.
    if (!wrongTries.take(address)) return sendLoginPage(response, 429, 'Too many wrong tries. Wait 15 minutes.');
    if (!(await passcodeMatches(options.secrets, passcode))) return sendLoginPage(response, 401, 'That passcode is not right.');
    wrongTries.forget(address);
    const expires = now() + COOKIE_LASTS_SECONDS * 1000;
    response.setHeader('Set-Cookie',
      `${COOKIE_NAME}=${expires}.${sign(expires)}; Path=/; Max-Age=${COOKIE_LASTS_SECONDS}; HttpOnly; SameSite=Strict`);
    redirect(response, '/');
  }

  function sign(expires: number): string {
    return createHmac('sha256', options.secrets.sessionKey).update(String(expires)).digest('hex');
  }

  function isSignedIn(request: IncomingMessage): boolean {
    const cookies = (request.headers.cookie ?? '').split(';').map((cookie) => cookie.trim());
    return cookies.some((cookie) => {
      if (!cookie.startsWith(`${COOKIE_NAME}=`)) return false;
      const [expires = '', signature = ''] = cookie.slice(COOKIE_NAME.length + 1).split('.');
      return Number(expires) > now() && isSameSecret(signature, sign(Number(expires)));
    });
  }

  async function receiveHook({ request, response }: Exchange): Promise<void> {
    if (request.method !== 'POST') throw new Refused(405, 'Not possible here.');
    if (!isLoopback(request.socket.remoteAddress)) throw new Refused(403, 'Only from this Mac.');
    if (request.headers.origin !== undefined) checkOrigin(request);
    const key = request.headers['x-status-graph-key'];
    if (typeof key !== 'string' || !isSameSecret(key, options.secrets.hookKey)) throw new Refused(401, 'Wrong key.');
    options.state.receiveHook(await readJson(request, HOOK_BODY_LIMIT_BYTES));
    sendJson(response, 200, { ok: true });
  }

  async function handleApi({ request, response, url }: Exchange): Promise<void> {
    const route = `${request.method} ${url.pathname}`;
    if (route === 'GET /api/state') {
      return sendJson(response, 200, options.state.getState(url.searchParams.get('project') ?? undefined,
        parseLeftOut(url.searchParams.get('leftOut')), parseHidden(url.searchParams.get('hidden'))));
    }
    if (route === 'GET /api/details') return sendDetails(response, url);
    if (request.method !== 'POST') throw new Refused(404, 'Not found.');
    if (url.pathname === '/api/update') {
      await readJson(request, BODY_LIMIT_BYTES);
      await options.state.update();
      return sendJson(response, 200, { ok: true });
    }
    if (url.pathname === '/api/answer') {
      const answer = toAnswerRequest(await readJson(request, BODY_LIMIT_BYTES));
      return sendJson(response, 200, await options.state.answer(answer));
    }
    if (url.pathname === '/api/thread-link') {
      const { threadId, issueNumber } = asObject(await readJson(request, BODY_LIMIT_BYTES));
      if (!isShortText(threadId) || !(issueNumber === null || isIssueNumber(issueNumber))) throw new Refused(400, 'Not understood.');
      return sendJson(response, 200, options.state.linkThread(threadId, issueNumber));
    }
    throw new Refused(404, 'Not found.');
  }

  async function sendDetails(response: ServerResponse, url: URL): Promise<void> {
    const projectId = url.searchParams.get('project') ?? '';
    const number = Number(url.searchParams.get('number'));
    if (!isIssueNumber(number)) throw new Refused(400, 'Not understood.');
    const details = await options.state.getDetails(projectId, number).catch((error: unknown) => {
      logProblem(error);
      throw new Refused(502, "The details can't be read right now.");
    });
    sendJson(response, 200, details);
  }

  async function sendFile({ request, response, url }: Exchange): Promise<void> {
    const path = await findFile(options.webFolder, url.pathname);
    const content = await readFile(path);
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
      'Content-Length': content.length,
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  }
}

/** Login tries that were not (yet) right, of the last quarter hour. */
class WrongTries {
  private tries: { address: string; at: number }[] = [];
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  /** False when there were too many already. */
  take(address: string): boolean {
    this.tries = this.tries.filter(({ at }) => this.now() - at < WRONG_TRIES_COUNT_FOR_MS);
    const fromThere = this.tries.filter((one) => one.address === address).length;
    if (fromThere >= WRONG_TRIES_FOR_ONE_ADDRESS || this.tries.length >= WRONG_TRIES_FOR_ALL) return false;
    this.tries.push({ address, at: this.now() });
    return true;
  }

  forget(address: string): void {
    this.tries = this.tries.filter((one) => one.address !== address);
  }
}

function isAllowedHost(header: string | undefined, allowed: string[]): boolean {
  const parts = /^(?:\[([^\]]+)\]|([^:[\]]+))(?::\d{1,5})?$/.exec(header ?? '');
  if (!parts) return false;
  const host = plainHost(parts[1] ?? parts[2]!);
  return allowed.some((one) => plainHost(one) === host);
}

/** Without the zone of a link-local address and a final dot. */
function plainHost(host: string): string {
  return host.toLowerCase().replace(/%.*$/, '').replace(/\.$/, '');
}

/** A browser names the page a request comes from; only our own page may change things. */
function checkOrigin(request: IncomingMessage): void {
  if (request.headers.origin?.toLowerCase() !== `http://${request.headers.host?.toLowerCase()}`) {
    throw new Refused(403, 'This request came from another page.');
  }
}

function parseUrl(path: string | undefined): URL {
  // Put after a fixed host, so that "//name/..." stays a path.
  try {
    return new URL(`http://server${path?.startsWith('/') ? path : '/'}`);
  } catch {
    throw new Refused(400, 'Not understood.');
  }
}

async function findFile(webFolder: string, pathname: string): Promise<string> {
  const missing = new Refused(404, 'Not found.');
  try {
    const parts = decodeURIComponent(pathname === '/' ? '/index.html' : pathname).split(/[/\\]/).filter(Boolean);
    if (parts.some((part) => part.startsWith('.') || part.includes('\0'))) throw missing;
    const root = await realpath(webFolder);
    const path = await realpath(join(root, ...parts));
    if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw missing;
    return path;
  } catch {
    throw missing;
  }
}

function readBody(request: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    request.on('data', (chunk: Buffer) => {
      length += chunk.length;
      // The rest is read and thrown away, so that the answer still arrives.
      if (length > limit) reject(new Refused(413, 'Too much data.'));
      else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

async function readJson(request: IncomingMessage, limit: number): Promise<unknown> {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    // A plain form on another page can't send this type.
    if (request.headers['content-length'] === '0' || request.headers['content-length'] === undefined) return {};
    throw new Refused(415, 'Not understood.');
  }
  const body = await readBody(request, limit);
  try {
    return body === '' ? {} : JSON.parse(body);
  } catch {
    throw new Refused(400, 'Not understood.');
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

const isShortText = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 1000;
const isIssueNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

function toAnswerRequest(value: unknown): AnswerRequest {
  const { projectId, questionId, optionLabel, fingerprint } = asObject(value);
  if (!isShortText(projectId) || !isShortText(questionId) || !isShortText(optionLabel) || !isShortText(fingerprint)) {
    throw new Refused(400, 'Not understood.');
  }
  return { projectId, questionId, optionLabel, fingerprint };
}

function isLoopback(address: string | undefined): boolean {
  return address === '::1' || /^(::ffff:)?127\./.test(address ?? '');
}

function isSameSecret(given: string, expected: string): boolean {
  const one = Buffer.from(given);
  const other = Buffer.from(expected);
  return one.length === other.length && timingSafeEqual(one, other);
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, { Location: location });
  response.end();
}

/** `problem` is always one of our own texts, never input. */
function sendLoginPage(response: ServerResponse, status: number, problem = ''): void {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Status Graph</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 17px -apple-system, system-ui, sans-serif; }
  form { display: grid; gap: 12px; width: min(300px, 90vw); }
  h1 { font-size: 22px; margin: 0; }
  p { margin: 0; color: #d5503c; }
  input, button { font: inherit; padding: 12px; border-radius: 10px; border: 1px solid #8886; }
</style>
<form method="post" action="/login">
  <h1>Status Graph</h1>
  <label for="passcode">Passcode</label>
  <input id="passcode" name="passcode" type="password" autocomplete="current-password" required autofocus>
  ${problem ? `<p role="alert">${problem}</p>` : ''}
  <button type="submit">Open</button>
</form>
</html>`);
}

function logProblem(error: unknown): void {
  console.error(error instanceof Error ? error.message : 'failed');
}

function fail(response: ServerResponse, error: unknown): void {
  const isRefusal = error instanceof Refused;
  if (!isRefusal) logProblem(error);
  if (response.headersSent) {
    response.end();
    return;
  }
  const status = isRefusal ? error.status : 500;
  sendJson(response, status, { ok: false, problem: isRefusal ? error.message : 'Something went wrong on the Mac.' });
}
