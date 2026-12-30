/** What each server module exports. The comment above each block names the file and its owner. */
import type {
  ActionResult, AnswerRequest, AppConfig, AppState, ImpactScore, Milestone, ProjectConfig, PullRequest, Question,
  RawThread, Resource, SourceStatus, Task, TaskDetails, Thread,
} from '../shared/types.ts';

// server/runCommand.ts: never uses a shell; rejects with a short, secret-free message.
//   export const runCommand: RunCommand
export type RunCommand = (
  command: string,
  args: string[],
  options?: { timeoutMs?: number; stdin?: string; env?: NodeJS.ProcessEnv; cwd?: string },
) => Promise<string>;

// server/github/read.ts
//   export function parseBlockedBy(body: string): number[]
//   export function parseOpenQuestions(body: string): IssueQuestion[]
//   export async function readGitHub(project: ProjectConfig, options: { ghCommand: string; runCommand?: RunCommand }): Promise<GitHubSnapshot>
export interface GitHubSnapshot {
  tasks: Task[];
  pullRequests: PullRequest[];
  milestones: Milestone[];
  /** The login that `gh` is signed in with. */
  login: string;
  readAt: string;
}

// server/github/details.ts
//   export async function readDetails(project: ProjectConfig, number: number, options: { ghCommand: string; runCommand?: RunCommand }): Promise<TaskDetails>
// server/github/answers.ts
//   export function buildQuestions(tasks: Task[], pullRequests: PullRequest[]): Question[]
//   export async function sendAnswer(project: ProjectConfig, request: AnswerRequest, options: { ghCommand: string; runCommand?: RunCommand }): Promise<ActionResult>
//   sendAnswer reads the issue or pull request again and refuses when the fingerprint no longer matches.
export type ReadDetails = (project: ProjectConfig, number: number) => Promise<TaskDetails>;
export type SendAnswer = (project: ProjectConfig, request: AnswerRequest) => Promise<ActionResult>;

// server/threads/macThreads.ts
//   export class MacThreads implements MacThreadStore  (constructor(options: { filePath: string; now?: () => Date }))
export interface MacThreadStore {
  /** Takes one Claude Code hook payload (plus `bridge_session_id` when known). Unknown or malformed ones are ignored. */
  receiveHook(payload: unknown): void;
  list(): RawThread[];
  status(): SourceStatus;
}
// server/threads/pickerRuns.ts   export async function readPickerRuns(pickerFolder: string, repository: string): Promise<RawThread[]>
// server/threads/cloudThreads.ts export async function readCloudThreads(options: { claudeCommand: string; spawnProcess?: typeof import('node:child_process').spawn }): Promise<RawThread[]>
// server/threads/matchThreads.ts export function matchThreads(threads: RawThread[], tasks: Task[], pullRequests: PullRequest[], project: ProjectConfig): Thread[]
//   Drops threads of other repositories and folders.

// server/resources.ts
//   export async function readResources(options: { macCacheFolder: string; pullRequests: PullRequest[]; threads: Thread[]; runCommand?: RunCommand }): Promise<Resource[]>
//   Always returns all five resources, in the order merge, lm-studio, mac-tests, database, deploy.

// server/scores.ts
//   export class Scores implements ScoreStore  (constructor(options: { filePath: string; claudeCommand: string; runCommand?: RunCommand }))
export interface ScoreStore {
  /** Known scores only; a hand-set label wins. */
  current(tasks: Task[]): Map<number, ImpactScore>;
  /** Scores what is new or changed, in batches. Never overlaps itself. */
  refresh(projectId: string, tasks: Task[]): Promise<void>;
  status(): SourceStatus;
}

// server/model/buildViews.ts (and files beside it)
//   export function buildViews(input: ModelInput): ModelViews
export interface ModelInput {
  project: ProjectConfig;
  tasks: Task[];
  pullRequests: PullRequest[];
  threads: Thread[];
  resources: Resource[];
  questions: Question[];
  scores: Map<number, ImpactScore>;
  login: string;
  /** Thread id to main issue number, picked by hand for a thread without an issue. */
  threadLinks: Record<string, number>;
  /** Milestone titles whose issues are left out; `NO_MILESTONE_KEY` for those without one. */
  leftOut?: Set<string>;
}
export type ModelViews = Pick<AppState, 'tasks' | 'threads' | 'mainThreads' | 'picks' | 'filter'>;

// server/stateService.ts   (wires the modules)
//   export class StateService implements StateSource
export interface StateSource {
  /** `leftOut` holds the left-out milestone titles by project id. */
  /** `hidden` holds, by thread id, the `updatedAt` a thread had when it was hidden. */
  getState(projectId?: string, leftOut?: Record<string, string[]>, hidden?: Record<string, string>): AppState;
  /** Checks every source again. A call during a running check joins it. */
  update(): Promise<void>;
  receiveHook(payload: unknown): void;
  getDetails(projectId: string, number: number): Promise<TaskDetails>;
  answer(request: AnswerRequest): Promise<ActionResult>;
  /** Remembers which main issue a thread without an issue belongs to; null forgets it. */
  linkThread(threadId: string, issueNumber: number | null): ActionResult;
}

// server/config.ts   export function loadConfig(folder: string): AppConfig   (writes nothing; fills defaults)
export type LoadConfig = (folder: string) => AppConfig;

// server/http.ts     export function createHttpServer(options: HttpOptions): import('node:http').Server
// Routes: GET /api/state?project=, POST /api/update, GET /api/details?project=&number=, POST /api/answer (AnswerRequest),
// POST /api/thread-link {threadId, issueNumber}, POST /api/hook (header x-status-graph-key, no cookie),
// GET+POST /login, and the built page. Without a login cookie /api/* answers 401 and pages redirect to /login.
export interface HttpOptions {
  state: StateSource;
  /** Host names and addresses this server answers to, without the port. Called per request: addresses change. */
  allowedHosts: () => string[];
  /** Folder with the built page. */
  webFolder: string;
  secrets: Secrets;
  now?: () => number;
}

// server/secrets.ts
//   export function loadSecrets(folder: string): Secrets        (throws a clear message when no passcode is set)
//   export function setPasscode(folder: string, passcode: string): void
export interface Secrets {
  passcodeSalt: string;
  /** scrypt hash, hex. The passcode itself is never stored. */
  passcodeHash: string;
  /** Signs the login cookie. */
  sessionKey: string;
  /** Hook reports carry it in the x-status-graph-key header. */
  hookKey: string;
}

export type ConfigAndSecrets = { config: AppConfig; secrets: Secrets };
