import type { SourceName, SourceStatus } from '../shared/types.ts';

/** A reader that hangs must not block every later check. */
const GIVE_UP_AFTER_MS = 2 * 60_000;

interface SourceReadingOptions<Data> {
  name: SourceName;
  read: () => Promise<Data>;
  /** Plain words for the page when reading fails. */
  problem: string;
  logProblem: (message: string) => void;
}

/** One source: its last good data, and whether the latest try worked. */
export class SourceReading<Data> {
  private readonly options: SourceReadingOptions<Data>;
  private data: Data | null = null;
  private lastWorkedAt: string | null = null;
  private problem: string | null = 'Not checked yet.';
  private runningRefresh: Promise<void> | null = null;

  constructor(options: SourceReadingOptions<Data>) {
    this.options = options;
  }

  /** Never rejects: a failure shows in `status()`. A call during a running read joins it. */
  refresh(): Promise<void> {
    this.runningRefresh ??= this.readOnce().finally(() => { this.runningRefresh = null; });
    return this.runningRefresh;
  }

  /** For after a change: a read that is already running may have started too early to see it. */
  async refreshAfterNow(): Promise<void> {
    await this.runningRefresh;
    await this.refresh();
  }

  lastGood(): Data | null {
    return this.data;
  }

  status(): SourceStatus {
    return { name: this.options.name, ok: this.problem === null, lastWorkedAt: this.lastWorkedAt, problem: this.problem };
  }

  private async readOnce(): Promise<void> {
    try {
      this.data = await rejectWhenTooSlow(this.options.read());
      this.lastWorkedAt = new Date().toISOString();
      this.problem = null;
    } catch (error) {
      this.problem = this.options.problem;
      this.options.logProblem(`${this.options.name}: ${error instanceof Error ? error.message : 'failed'}`);
    }
  }
}

async function rejectWhenTooSlow<Data>(reading: Promise<Data>): Promise<Data> {
  let timer: NodeJS.Timeout | undefined;
  const tooSlow = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), GIVE_UP_AFTER_MS);
  });
  try {
    return await Promise.race([reading, tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}
