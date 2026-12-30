/** The contract between the server and the page. Change it only on purpose: both sides build against it. */

export type Lane = 'cloud' | 'mac' | 'you';
export type Size = 'S' | 'M' | 'L';

export interface Step {
  text: string;
  done: boolean;
}

/** A question block under "## Open questions" that has no ticked box yet. */
export interface IssueQuestion {
  question: string;
  options: string[];
}

/** One open issue, already parsed. Server side only; the page gets `TaskView`. */
export interface Task {
  number: number;
  title: string;
  url: string;
  labels: string[];
  /** null when the issue has no lane label. */
  lane: Lane | null;
  /** null when the issue has no size label. */
  size: Size | null;
  milestone: string | null;
  assignees: string[];
  createdAt: string;
  updatedAt: string;
  /** Start of the issue text, used for scoring only. Never sent to the page. */
  bodyStart: string;
  /** Open issues this one waits on. Closed blockers are left out. */
  openBlockers: number[];
  /** Open tasks that wait on this one, directly or through others. */
  waitingBehind: number[];
  /** Checkbox lines outside "## Open questions". */
  steps: Step[];
  openQuestions: IssueQuestion[];
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  branch: string;
  headSha: string;
  labels: string[];
  updatedAt: string;
  /** Issues it says it fixes or closes. */
  closesIssues: number[];
  /** Unticked lines under a "User" heading, except a merge box. */
  userSteps: string[];
  /** The text says not to merge or act yet. */
  saysWait: boolean;
}

export interface Milestone {
  title: string;
  url: string;
  openCount: number;
  closedCount: number;
}

export type ThreadState = 'needs-you' | 'finished' | 'working' | 'stopped';
export type ThreadSource = 'mac' | 'picker' | 'claude-ai';

export interface Thread {
  /** Unique across sources, such as "mac:<session id>". */
  id: string;
  source: ThreadSource;
  lane: Lane;
  title: string;
  state: ThreadState;
  /** Issue numbers it surely belongs to. Empty means no issue yet. */
  issueNumbers: number[];
  branch: string | null;
  updatedAt: string;
  /** Opens the thread, when there is a link for it. */
  url: string | null;
  /** What the thread last asked or reported, when the source knows it. */
  lastText: string | null;
}

/** A thread as its source reports it, before it is matched to an issue. */
export interface RawThread extends Omit<Thread, 'issueNumbers'> {
  /** Issue numbers that the source itself states (the picker does). */
  statedIssueNumbers: number[];
  /** "owner/name" when the source knows it. */
  repository: string | null;
  cwd: string | null;
}

export interface ImpactScore {
  /** 1 to 5. */
  impact: number;
  reason: string;
  /** The text says that the task should not be done yet. */
  notYet: boolean;
  /** Set by hand with an `impact:N` label. */
  setByHand: boolean;
}

export type ResourceId = 'merge' | 'lm-studio' | 'mac-tests' | 'database' | 'deploy';

export interface ResourceUser {
  label: string;
  /** Issue numbers the user of the resource belongs to; may be empty. */
  issueNumbers: number[];
  threadId: string | null;
  state: 'working' | 'waiting' | 'waits-for-you';
}

export interface Resource {
  id: ResourceId;
  name: string;
  /** False when nothing on the Mac records the use; the page says "not known". */
  known: boolean;
  users: ResourceUser[];
}

/**
 * Why an open issue is not moving. In this order of priority:
 * decision (you must answer or merge), resource (waits for a shared thing), working,
 * blocked (waits for another open issue), idle (not started).
 */
export type StopReason = 'decision' | 'resource' | 'working' | 'blocked' | 'idle';

export interface TaskView {
  number: number;
  title: string;
  url: string;
  lane: Lane;
  size: Size | null;
  milestone: string | null;
  impact: number | null;
  impactReason: string | null;
  reason: StopReason;
  /** Set when `reason` is "resource". */
  waitsForResource: ResourceId | null;
  /** Direct open blockers. */
  blockedBy: number[];
  /** Open tasks that directly wait on this one. */
  blocks: number[];
  /** How many open tasks wait behind it, directly or through others. */
  freesCount: number;
  steps: Step[];
  threadIds: string[];
  updatedAt: string;
  createdAt: string;
}

export type Strategy = 'easy' | 'impact' | 'parallel' | 'unblocks' | 'blocker';

export interface Pick {
  number: number;
  /** Short line above the title, such as "Impact 5 of 5". */
  lead: string;
}

/** One row of the thread map: a thread (or none yet) and the issues it leads to. */
export interface SubThread {
  /** Stable row id. */
  id: string;
  /** null for issues no thread works on. */
  threadId: string | null;
  title: string;
  /** In the order they can be done: blockers first. */
  issueNumbers: number[];
}

/** A group of rows that lead to the same main issue. */
export interface MainThread {
  /** Stable, such as "main:12", "milestone:<title>" or "no-issue". */
  id: string;
  /** The issue everything in the group leads to; null for a milestone group or threads without an issue. */
  issueNumber: number | null;
  title: string;
  rows: SubThread[];
}

export type AnswerKind = 'issue' | 'merge';

export interface Question {
  /** Stable, such as "issue:12:0" or "merge:40". */
  id: string;
  kind: AnswerKind;
  /** Issue number for "issue", pull request number for "merge". */
  number: number;
  /** Issue numbers it belongs to, to light and open it. */
  issueNumbers: number[];
  question: string;
  /** Recommended option first when the text marks one. */
  options: { label: string; recommended: boolean }[];
  /** Changes when the question or its options change; sent back with the answer. */
  fingerprint: string;
  url: string;
}

export type SourceName = 'github' | 'mac-threads' | 'picker' | 'claude-ai' | 'scores' | 'resources';

export interface SourceStatus {
  name: SourceName;
  ok: boolean;
  /** ISO time of the last good read, null when there was none. */
  lastWorkedAt: string | null;
  /** Plain words for the page when `ok` is false. No secrets, no stack traces. */
  problem: string | null;
}

/** What leaving milestones out did. The other lists of `AppState` hold only what is included. */
export interface MilestoneFilter {
  /** Open issues that are left out. */
  leftOut: { number: number; title: string; milestone: string | null }[];
  /** How many of those need a decision. */
  needingYou: number;
  /** Open issues in no milestone, left out or not. */
  withoutMilestone: number;
}

/** Stands for "no milestone" where milestone titles are listed; GitHub allows no empty title. */
export const NO_MILESTONE_KEY = '';

/** What GET /api/state answers. */
export interface AppState {
  project: { id: string; name: string; repository: string };
  projects: { id: string; name: string }[];
  /** ISO time of the last full check, null before the first. */
  checkedAt: string | null;
  checking: boolean;
  /** Every open issue. */
  tasks: TaskView[];
  threads: Thread[];
  mainThreads: MainThread[];
  picks: Record<Strategy, Pick[]>;
  milestones: Milestone[];
  filter: MilestoneFilter;
  /** Open threads that the person hid and that have not changed since. */
  hiddenThreads: number;
  resources: Resource[];
  questions: Question[];
  sources: SourceStatus[];
}

/** One line under "Latest updates" in the details panel. */
export interface Update {
  from: 'Issue' | 'Pull request' | 'Thread';
  at: string;
  text: string;
}

/** What GET /api/details?project=<id>&number=<n> answers. */
export interface TaskDetails {
  number: number;
  updates: Update[];
}

/** POST /api/answer body. */
export interface AnswerRequest {
  projectId: string;
  questionId: string;
  optionLabel: string;
  fingerprint: string;
}

/** Answer of every POST route. */
export type ActionResult = { ok: true } | { ok: false; problem: string };

export interface ProjectConfig {
  id: string;
  name: string;
  /** "owner/name" */
  repository: string;
  laneLabels: Record<string, Lane>;
  sizeLabels: Record<string, Size>;
  decisionLabel: string;
  inProgressLabel: string;
  /** Folder names of local clones, to tell which Mac threads belong to the project. */
  folderNames: string[];
  /** Session ids of claude.ai project chats, whose threads belong to this project. */
  projectChats: string[];
}

export interface AppConfig {
  port: number;
  /** Extra host names to answer to, besides the Mac's own name and addresses. */
  extraHosts: string[];
  /** GitHub login whose assignments mean "you started it". null: read from `gh api user`. */
  githubLogin: string | null;
  projects: ProjectConfig[];
  /** Folder with the picker's live run files. */
  pickerFolder: string;
  /** Folder that holds the lock folders of the Mac test runs and the picker ("~/.cache/mac-picker"). */
  macCacheFolder: string;
  claudeCommand: string;
  ghCommand: string;
}
