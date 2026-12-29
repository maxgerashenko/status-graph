import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RawThread } from '../../shared/types.ts';
import { asRecord, asText, isProcessAlive } from './safeValues.ts';

/** The picker runs that are alive now, one file each. */
export async function readPickerRuns(pickerFolder: string, repository: string): Promise<RawThread[]> {
  let fileNames: string[];
  try {
    fileNames = await readdir(pickerFolder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('the picker folder could not be read');
  }
  const runs = fileNames
    .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
    .sort()
    .map((name) => readRun(path.join(pickerFolder, name), repository));
  return (await Promise.all(runs)).filter((run) => run !== null);
}

async function readRun(filePath: string, repository: string): Promise<RawThread | null> {
  try {
    const task = asRecord(JSON.parse(await readFile(filePath, 'utf8')));
    if (!task || !isProcessAlive(Number(task.pid))) return null;
    const numbers = (Array.isArray(task.numbers) ? task.numbers : []).filter((number) => Number.isInteger(number) && number > 0);
    const kind = asText(task.kind) ?? 'run';
    const startedAt = asText(task.started_at) ?? (await stat(filePath)).mtime.toISOString();
    return {
      id: `picker:${path.basename(filePath, '.json')}`,
      source: 'picker',
      // The Mac lane takes "runs-on:mac" issues; every other run belongs to the cloud lane.
      lane: kind === 'mac' ? 'mac' : 'cloud',
      title: ['Picker', kind, ...numbers.map((number) => `#${number}`)].join(' '),
      state: 'working',
      branch: null,
      updatedAt: startedAt,
      url: null,
      lastText: null,
      statedIssueNumbers: numbers,
      repository,
      cwd: null,
    };
  } catch {
    // Gone or half written: the next check reads it again.
    return null;
  }
}
