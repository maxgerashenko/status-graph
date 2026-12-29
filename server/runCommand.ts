/** Runs one program without a shell. Failures never repeat arguments or output, which can hold secrets. */
import { execFile, type ExecFileException } from 'node:child_process';
import { basename } from 'node:path';
import type { RunCommand } from './interfaces.ts';

const DEFAULT_TIMEOUT_MILLISECONDS = 60_000;
const MAXIMUM_OUTPUT_BYTES = 64 * 1024 * 1024;

function describeFailure(programName: string, error: ExecFileException): string {
  if (error.code === 'ENOENT') return `${programName} was not found.`;
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return `${programName} printed too much output.`;
  if (error.killed) return `${programName} took too long.`;
  if (typeof error.code === 'number') return `${programName} failed (exit code ${error.code}).`;
  return `${programName} could not be run.`;
}

export const runCommand: RunCommand = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const programName = basename(command);
    const settings = {
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MILLISECONDS,
      killSignal: 'SIGKILL' as const,
      maxBuffer: MAXIMUM_OUTPUT_BYTES,
      encoding: 'utf8' as const,
      env: options.env,
      cwd: options.cwd,
    };
    try {
      const child = execFile(command, args, settings, (error, output) => {
        if (error) reject(new Error(describeFailure(programName, error)));
        else resolve(output);
      });
      // A program that exits without reading its input breaks the pipe; its exit code says whether that matters.
      child.stdin?.on('error', () => {});
      child.stdin?.end(options.stdin ?? '');
    } catch {
      reject(new Error(`${programName} could not be started.`));
    }
  });
