import type { ActionResult, AnswerRequest, AppState, TaskDetails } from '../../shared/types.ts';

/** The server wants the passcode again. */
export class LoginNeeded extends Error {}

async function requestJson<Answer>(url: string, init?: RequestInit): Promise<Answer> {
  const response = await fetch(url, init);
  if (response.status === 401) throw new LoginNeeded('login needed');
  const body: unknown = await response.json().catch(() => null);
  // A refused POST may come with an error status and still say why.
  const saysWhy = init?.method === 'POST' && typeof body === 'object' && body !== null && 'problem' in body;
  if (body !== null && (response.ok || saysWhy)) return body as Answer;
  throw new Error(`request failed with status ${response.status}`);
}

function post<Answer>(url: string, body: unknown): Promise<Answer> {
  return requestJson<Answer>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** `leftOut` is the left-out milestones by project and `hidden` the hidden threads, as JSON or '' for none. */
export function fetchState(projectId: string | null, leftOut: string, hidden: string): Promise<AppState> {
  const query = new URLSearchParams();
  if (projectId) query.set('project', projectId);
  if (leftOut) query.set('leftOut', leftOut);
  if (hidden) query.set('hidden', hidden);
  return requestJson<AppState>(query.size > 0 ? `/api/state?${query}` : '/api/state');
}

export function requestUpdate(): Promise<ActionResult> {
  return post<ActionResult>('/api/update', {});
}

export function fetchDetails(projectId: string, number: number): Promise<TaskDetails> {
  return requestJson<TaskDetails>(`/api/details?project=${encodeURIComponent(projectId)}&number=${number}`);
}

export function postAnswer(request: AnswerRequest): Promise<ActionResult> {
  return post<ActionResult>('/api/answer', request);
}

export function postThreadLink(threadId: string, issueNumber: number | null): Promise<ActionResult> {
  return post<ActionResult>('/api/thread-link', { threadId, issueNumber });
}
