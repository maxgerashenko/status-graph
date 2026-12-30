import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  ActionResult, AnswerRequest, AppConfig, AppState, ProjectConfig, PullRequest, Question, RawThread, Resource, Task,
  TaskDetails, Thread, Update,
} from '../shared/types.ts';
import type { GitHubSnapshot, MacThreadStore, ModelInput, ModelViews, ScoreStore, StateSource } from './interfaces.ts';
import { keepsSome } from './model/buildViews.ts';
import { writePrivateFile } from './secrets.ts';
import { SourceReading } from './sourceReading.ts';

const FULL_CHECK_EVERY_MS = 5 * 60_000;
const CLOUD_THREADS_EVERY_MS = 2 * 60_000;
const MAC_FILES_EVERY_MS = 30_000;
const SOMEONE_IS_LOOKING_FOR_MS = 10 * 60_000;

export interface StateServiceOptions {
  config: AppConfig;
  readGitHub: (project: ProjectConfig) => Promise<GitHubSnapshot>;
  readDetails: (project: ProjectConfig, number: number) => Promise<TaskDetails>;
  sendAnswer: (project: ProjectConfig, request: AnswerRequest) => Promise<ActionResult>;
  buildQuestions: (tasks: Task[], pullRequests: PullRequest[]) => Question[];
  macThreads: MacThreadStore;
  readPickerRuns: (project: ProjectConfig) => Promise<RawThread[]>;
  readCloudThreads: () => Promise<RawThread[]>;
  matchThreads: (threads: RawThread[], tasks: Task[], pullRequests: PullRequest[], project: ProjectConfig) => Thread[];
  readResources: (pullRequests: PullRequest[], threads: Thread[]) => Promise<Resource[]>;
  scores: ScoreStore;
  buildViews: (input: ModelInput) => ModelViews;
  /** Where the hand-picked thread links are kept. */
  threadLinksPath: string;
  /** For the log on the Mac, never for the page. */
  logProblem?: (message: string) => void;
}

/** The sources that are read once for each project. */
interface ProjectSources {
  project: ProjectConfig;
  gitHub: SourceReading<GitHubSnapshot>;
  pickerRuns: SourceReading<RawThread[]>;
  resources: SourceReading<Resource[]>;
}

/** Keeps the latest data of every source and turns it into what the page shows. */
export class StateService implements StateSource {
  private readonly options: StateServiceOptions;
  private readonly logProblem: (message: string) => void;
  private readonly sourcesByProject: Map<string, ProjectSources>;
  private readonly cloudThreads: SourceReading<RawThread[]>;
  private readonly threadLinks: Map<string, number>;
  /** Questions whose answer is on its way to GitHub. */
  private readonly answering = new Set<string>();
  /** Merge answers already written: the pull request stays open for a while, and must not get the comment twice. */
  private readonly sentMerges: Set<string>;
  private readonly sentMergesPath: string;

  private runningUpdate: Promise<void> | null = null;
  private lastUpdateStartedAt = 0;
  private checkedAt: string | null = null;
  private lastAskedAt = 0;
  private scoring = false;
  private scoreAgain = false;
  private timers: NodeJS.Timeout[] = [];

  constructor(options: StateServiceOptions) {
    this.options = options;
    this.logProblem = options.logProblem ?? ((message) => console.error(message));
    this.sourcesByProject = new Map(options.config.projects.map((project) => [project.id, this.sourcesFor(project)]));
    this.cloudThreads = new SourceReading({
      name: 'claude-ai',
      read: options.readCloudThreads,
      problem: "Threads on claude.ai can't be read. Is `claude` signed in on the Mac?",
      logProblem: this.logProblem,
    });
    this.threadLinks = readThreadLinks(options.threadLinksPath);
    this.sentMergesPath = join(dirname(options.threadLinksPath), 'merges-sent.json');
    this.sentMerges = readTexts(this.sentMergesPath);
  }

  /** Checks once now, then regularly while someone has the page open. */
  start(): void {
    if (this.timers.length > 0) return;
    const whileSomeoneLooks = (everyMs: number, check: () => void) =>
      setInterval(() => { if (this.someoneIsLooking()) check(); }, everyMs);
    this.timers = [
      whileSomeoneLooks(FULL_CHECK_EVERY_MS, () => void this.update()),
      whileSomeoneLooks(CLOUD_THREADS_EVERY_MS, () => void this.cloudThreads.refresh()),
      whileSomeoneLooks(MAC_FILES_EVERY_MS, () => void this.refreshMacFiles()),
    ];
    void this.update();
  }

  stop(): void {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  getState(projectId?: string, leftOut: Record<string, string[]> = {}, hiddenThreads: Record<string, string> = {}): AppState {
    this.noteSomeoneIsLooking();
    const { config, scores, macThreads, buildViews, buildQuestions } = this.options;
    const sources = this.sourcesByProject.get(projectId ?? '') ?? this.sourcesByProject.values().next().value;
    if (!sources) throw new Error('The settings name no project.');
    const { project, gitHub, pickerRuns, resources } = sources;
    const { tasks, pullRequests, milestones, login } = gitHubData(sources);
    // Only open threads are listed: a finished or stopped one needs no managing.
    const open = this.threadsOf(sources).filter((thread) => thread.state === 'needs-you' || thread.state === 'working');
    // A hidden thread stays away until it changes again.
    const threads = open.filter((thread) => !(Date.parse(thread.updatedAt) <= Date.parse(hiddenThreads[thread.id] ?? '')));
    const questions = buildQuestions(tasks, pullRequests)
      .filter((question) => !this.sentMerges.has(mergeKey(project.id, question.fingerprint)));
    const currentResources = resources.lastGood() ?? [];
    const views = buildViews({
      project, tasks, pullRequests, threads, questions,
      resources: currentResources,
      scores: scores.current(tasks),
      login: config.githubLogin ?? login,
      threadLinks: Object.fromEntries(this.threadLinks),
      leftOut: new Set(leftOut[project.id]),
    });
    const hidden = new Set(views.filter.leftOut.map((task) => task.number));
    return {
      project: { id: project.id, name: project.name, repository: project.repository },
      projects: config.projects.map(({ id, name }) => ({ id, name })),
      checkedAt: this.checkedAt,
      checking: this.runningUpdate !== null,
      ...views,
      hiddenThreads: open.length - threads.length,
      milestones: milestones.map((milestone) =>
        ({ ...milestone, openCount: tasks.filter((task) => task.milestone === milestone.title).length })),
      resources: currentResources.map((resource) =>
        ({ ...resource, users: resource.users.filter((user) => keepsSome(user.issueNumbers, hidden)) })),
      questions: questions.filter((question) => keepsSome(question.issueNumbers, hidden)),
      sources: [
        gitHub.status(), macThreads.status(), pickerRuns.status(), this.cloudThreads.status(), scores.status(), resources.status(),
      ],
    };
  }

  update(): Promise<void> {
    this.runningUpdate ??= this.checkEverySource().finally(() => { this.runningUpdate = null; });
    return this.runningUpdate;
  }

  receiveHook(payload: unknown): void {
    this.options.macThreads.receiveHook(payload);
  }

  async getDetails(projectId: string, number: number): Promise<TaskDetails> {
    const sources = this.sourcesByProject.get(projectId);
    if (!sources) throw new Error('No such project.');
    const details = await this.options.readDetails(sources.project, number);
    const fromThreads: Update[] = this.threadsOf(sources)
      .filter((thread) => thread.issueNumbers.includes(number) && thread.lastText)
      .map((thread) => ({ from: 'Thread', at: thread.updatedAt, text: thread.lastText! }));
    const updates = [...details.updates, ...fromThreads].sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
    return { number: details.number, updates };
  }

  async answer(request: AnswerRequest): Promise<ActionResult> {
    const sources = this.sourcesByProject.get(request.projectId);
    if (!sources) return { ok: false, problem: 'This project is not set up.' };
    const sent = mergeKey(request.projectId, request.fingerprint);
    if (this.sentMerges.has(sent)) return { ok: true };
    const question = `${request.projectId} ${request.questionId}`;
    if (this.answering.has(question)) return { ok: false, problem: 'This answer is already being sent.' };
    this.answering.add(question);
    try {
      const result = await this.options.sendAnswer(sources.project, request);
      // "Not yet" writes nothing, so it is not remembered.
      if (result.ok && request.questionId.startsWith('merge:') && request.optionLabel === 'Merge it') this.rememberMerge(sent);
      await sources.gitHub.refreshAfterNow();
      return result;
    } catch (error) {
      this.logProblem(`answer: ${messageOf(error)}`);
      return { ok: false, problem: 'The answer was not sent. Check GitHub and try again.' };
    } finally {
      this.answering.delete(question);
    }
  }

  private rememberMerge(key: string): void {
    this.sentMerges.add(key);
    try {
      writePrivateFile(this.sentMergesPath, `${JSON.stringify([...this.sentMerges])}\n`);
    } catch (error) {
      this.logProblem(`sent merges: ${messageOf(error)}`);
    }
  }

  linkThread(threadId: string, issueNumber: number | null): ActionResult {
    if (issueNumber === null) {
      this.threadLinks.delete(threadId);
    } else {
      const isOpenTask = [...this.sourcesByProject.values()]
        .some((sources) => gitHubData(sources).tasks.some((task) => task.number === issueNumber));
      if (!isOpenTask) return { ok: false, problem: 'That issue is not open.' };
      this.threadLinks.set(threadId, issueNumber);
    }
    try {
      writePrivateFile(this.options.threadLinksPath, `${JSON.stringify(Object.fromEntries(this.threadLinks), null, 2)}\n`);
    } catch (error) {
      this.logProblem(`thread links: ${messageOf(error)}`);
      return { ok: false, problem: "The link couldn't be saved on the Mac." };
    }
    return { ok: true };
  }

  /** Only those that have a merge question: others merge by themselves or are not ready. */
  private pullRequestsWaitingForMerge(sources: ProjectSources): PullRequest[] {
    const { tasks, pullRequests } = gitHubData(sources);
    const waiting = new Set(this.options.buildQuestions(tasks, pullRequests)
      .filter(({ kind }) => kind === 'merge').map(({ number }) => number));
    return pullRequests.filter(({ number }) => waiting.has(number));
  }

  private sourcesFor(project: ProjectConfig): ProjectSources {
    const { readGitHub, readPickerRuns, readResources } = this.options;
    const logProblem = this.logProblem;
    const sources: ProjectSources = {
      project,
      gitHub: new SourceReading({
        name: 'github', read: () => readGitHub(project), logProblem,
        problem: "GitHub can't be read. Is `gh` signed in on the Mac?",
      }),
      pickerRuns: new SourceReading({
        name: 'picker', read: () => readPickerRuns(project), logProblem, problem: "The picker's runs can't be read.",
      }),
      resources: new SourceReading({
        name: 'resources',
        read: () => readResources(this.pullRequestsWaitingForMerge(sources), this.threadsOf(sources)),
        logProblem,
        problem: "Shared things on the Mac can't be checked.",
      }),
    };
    return sources;
  }

  private threadsOf(sources: ProjectSources): Thread[] {
    const { tasks, pullRequests } = gitHubData(sources);
    const rawThreads = [
      ...this.options.macThreads.list(), ...(sources.pickerRuns.lastGood() ?? []), ...(this.cloudThreads.lastGood() ?? []),
    ];
    return this.options.matchThreads(rawThreads, tasks, pullRequests, sources.project);
  }

  private async checkEverySource(): Promise<void> {
    this.lastUpdateStartedAt = Date.now();
    const all = [...this.sourcesByProject.values()];
    const gitHub = Promise.all(all.map((sources) => sources.gitHub.refresh())).then(() => { void this.refreshScores(); });
    await Promise.all([gitHub, this.cloudThreads.refresh(), ...all.map((sources) => sources.pickerRuns.refresh())]);
    // Last, because it needs the pull requests and threads.
    await Promise.all(all.map((sources) => sources.resources.refresh()));
    this.checkedAt = new Date().toISOString();
  }

  private async refreshMacFiles(): Promise<void> {
    const all = [...this.sourcesByProject.values()];
    await Promise.all(all.map((sources) => sources.pickerRuns.refresh()));
    await Promise.all(all.map((sources) => sources.resources.refresh()));
  }

  /** Scoring can take minutes, so it runs beside the checks. Checks that end meanwhile cause one more run. */
  private async refreshScores(): Promise<void> {
    if (this.scoring) {
      this.scoreAgain = true;
      return;
    }
    this.scoring = true;
    do {
      this.scoreAgain = false;
      for (const sources of this.sourcesByProject.values()) await this.scoreProject(sources);
    } while (this.scoreAgain);
    this.scoring = false;
  }

  private async scoreProject({ project, gitHub }: ProjectSources): Promise<void> {
    const snapshot = gitHub.lastGood();
    if (!snapshot || !gitHub.status().ok) return;
    try {
      await this.options.scores.refresh(project.id, snapshot.tasks);
    } catch (error) {
      this.logProblem(`scores: ${messageOf(error)}`);
    }
  }

  private someoneIsLooking(): boolean {
    return Date.now() - this.lastAskedAt <= SOMEONE_IS_LOOKING_FOR_MS;
  }

  /** After a quiet time the data is old, so the first look starts a check instead of waiting for the timer. */
  private noteSomeoneIsLooking(): void {
    this.lastAskedAt = Date.now();
    const isStarted = this.timers.length > 0;
    if (isStarted && Date.now() - this.lastUpdateStartedAt > FULL_CHECK_EVERY_MS) void this.update();
  }
}

function gitHubData({ gitHub }: ProjectSources): Pick<GitHubSnapshot, 'tasks' | 'pullRequests' | 'milestones' | 'login'> {
  return gitHub.lastGood() ?? { tasks: [], pullRequests: [], milestones: [], login: '' };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'failed';
}

function mergeKey(projectId: string, fingerprint: string): string {
  return `${projectId} ${fingerprint}`;
}

function readTexts(path: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return new Set(Array.isArray(stored) ? stored.filter((one): one is string => typeof one === 'string') : []);
  } catch {
    return new Set();
  }
}

function readThreadLinks(path: string): Map<string, number> {
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    return new Map(Object.entries(stored).filter((entry): entry is [string, number] => Number.isInteger(entry[1])));
  } catch {
    return new Map();
  }
}
