import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '../server/runCommand.ts';

const node = process.execPath;

async function failureMessage(running: Promise<string>): Promise<string> {
  return running.then(
    () => 'it did not fail',
    (error: Error) => `${error.message} ${JSON.stringify(error)} ${error.cause ?? ''}`,
  );
}

describe('runCommand', () => {
  it('returns what the command prints, with characters intact', async () => {
    expect(await runCommand(node, ['-e', 'process.stdout.write("é✓".repeat(100000))'])).toBe('é✓'.repeat(100000));
  });

  it('passes arguments as they are, without a shell', async () => {
    const argument = '$(echo hacked); `id` "quoted" *';
    expect(await runCommand(node, ['-e', 'process.stdout.write(process.argv[1])', argument])).toBe(argument);
  });

  it('sends stdin, and closes it when there is none', async () => {
    const echo = ['-e', 'process.stdin.pipe(process.stdout)'];
    expect(await runCommand(node, echo, { stdin: 'hello' })).toBe('hello');
    expect(await runCommand(node, echo)).toBe('');
  });

  it('survives a command that does not read its stdin', async () => {
    expect(await runCommand(node, ['-e', 'process.stdout.write("ok")'], { stdin: 'x'.repeat(5_000_000) })).toBe('ok');
  });

  it('uses the given folder and environment', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'status-graph-run-'));
    const script = 'process.stdout.write(process.cwd().split("/").pop() + process.env.COLOUR + process.env.HOME)';
    const output = await runCommand(node, ['-e', script], { cwd: folder, env: { COLOUR: 'blue' } });
    expect(output).toBe(`${folder.split('/').pop()}blueundefined`);
  });

  it('fails without repeating output or arguments', async () => {
    const script = 'console.log("secret-out"); console.error("secret-err"); process.exit(3)';
    const message = await failureMessage(runCommand(node, ['-e', script, 'secret-argument']));
    expect(message).toContain('exit code 3');
    expect(message).not.toContain('secret');
  });

  it('hides an argument that Node itself refuses', async () => {
    const message = await failureMessage(runCommand(node, ['secret\0argument']));
    expect(message).toContain('could not be started');
    expect(message).not.toContain('secret');
  });

  it('says when the command is missing', async () => {
    const message = await failureMessage(runCommand('/some/private/folder/no-such-command', []));
    expect(message).toContain('no-such-command was not found');
    expect(message).not.toContain('private');
  });

  it('stops a command that takes too long, also when it ignores the polite signal', async () => {
    const script = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)';
    const startedAt = Date.now();
    expect(await failureMessage(runCommand(node, ['-e', script], { timeoutMs: 300 }))).toContain('took too long');
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('stops a command that prints more than 64 MB', async () => {
    const script = 'const b = Buffer.alloc(1 << 20); const f = () => { while (process.stdout.write(b)); process.stdout.once("drain", f); }; f()';
    expect(await failureMessage(runCommand(node, ['-e', script]))).toContain('too much output');
  });
});
