/** Run by hand on the Mac: passcode, login service and Claude Code hooks. `--uninstall` takes them away again. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, networkInterfaces, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { addHooks, HOOK_FILE_NAME, readClaudeSettings, removeHooks } from './claudeSettings.ts';
import { loadConfig } from './config.ts';
import { loadSecrets, setPasscode, SHORTEST_PASSCODE, writePrivateFile } from './secrets.ts';

const SERVICE_LABEL = 'local.status-graph';

const home = homedir();
const dataFolder = join(home, '.status-graph');
const distFolder = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverScript = join(distFolder, 'server/main.js');
const hookScript = join(distFolder, 'hooks', HOOK_FILE_NAME);
const servicePath = join(home, 'Library/LaunchAgents', `${SERVICE_LABEL}.plist`);
const logPath = join(home, 'Library/Logs/status-graph.log');
const settingsPath = join(home, '.claude/settings.json');

const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/* ---------- login service ---------- */

/** The path on PATH stays right after a Node upgrade; the real one of Homebrew has the version in it. */
function nodePath(): string {
  const onPath = (process.env.PATH ?? '').split(delimiter).map((folder) => join(folder, 'node'));
  return onPath.find((path) => existsSync(path) && realpathSync(path) === realpathSync(process.execPath)) ?? process.execPath;
}

function searchPath(): string {
  const folders = [
    ...(process.env.PATH ?? '').split(delimiter), dirname(nodePath()), join(home, '.local/bin'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin',
  ];
  // `npx` and `npm run` add their own short-lived folders.
  return [...new Set(folders)].filter((folder) => folder.startsWith('/') && !folder.includes('node_modules')).join(delimiter);
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function serviceDescription(): string {
  const text = (value: string) => `<string>${escapeXml(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${text(SERVICE_LABEL)}
  <key>ProgramArguments</key>
  <array>${text(nodePath())}${text(serverScript)}</array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>USER</key>${text(userInfo().username)}
    <key>PATH</key>${text(searchPath())}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key>${text(logPath)}
  <key>StandardErrorPath</key>${text(logPath)}
</dict>
</plist>
`;
}

function launchctl(...args: string[]): void {
  execFileSync('launchctl', args, { stdio: 'ignore' });
}

function stopService(): void {
  try {
    launchctl('bootout', `gui/${userInfo().uid}/${SERVICE_LABEL}`);
  } catch {
    // It was not running.
  }
}

async function startService(): Promise<void> {
  mkdirSync(dirname(servicePath), { recursive: true });
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(servicePath, serviceDescription(), { mode: 0o644 });
  stopService();
  // Stopping takes a moment, and loading fails until it is done.
  for (let attempt = 1; ; attempt += 1) {
    try {
      launchctl('bootstrap', `gui/${userInfo().uid}`, servicePath);
      return;
    } catch {
      if (attempt === 5) throw new Error(`The login service did not start. Try: launchctl bootstrap gui/$(id -u) ${servicePath}`);
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

/* ---------- passcode ---------- */

/** Asks without showing what is typed. */
function createAsker(): { ask: (question: string) => Promise<string>; close: () => void } {
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const reader = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true });
  const lines = reader[Symbol.asyncIterator]();
  return {
    async ask(question) {
      process.stdout.write(question);
      hidden = true;
      const { value, done } = await lines.next();
      hidden = false;
      process.stdout.write('\n');
      if (done) throw new Error('No passcode was typed.');
      return value;
    },
    close: () => reader.close(),
  };
}

function hasPasscode(): boolean {
  try {
    loadSecrets(dataFolder);
    return true;
  } catch {
    return false;
  }
}

async function choosePasscode(): Promise<void> {
  const keepHint = hasPasscode() ? ', or press Enter to keep the old one' : '';
  const asker = createAsker();
  try {
    for (;;) {
      const passcode = await asker.ask(`Passcode for the iPad (at least ${SHORTEST_PASSCODE} characters${keepHint}): `);
      if (passcode === '' && keepHint) return;
      if (passcode.length < SHORTEST_PASSCODE) console.log('That is too short.');
      else if ((await asker.ask('Type it again: ')) !== passcode) console.log('The two are not the same.');
      else return setPasscode(dataFolder, passcode);
    }
  } finally {
    asker.close();
  }
}

/** Kept on the Mac only: the repository may be private. */
async function chooseProject(): Promise<void> {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((done) => reader.question('GitHub repository to track (owner/name): ', done));
  reader.close();
  const repository = answer.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('That is not "owner/name".');
  const id = repository.split('/')[1]!.toLowerCase();
  const path = join(dataFolder, 'config.json');
  const settings = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as object : {};
  writePrivateFile(path, `${JSON.stringify({ ...settings, projects: [{ id, repository }] }, null, 2)}\n`);
}

/** `--project-chat <session id>`: also show the threads of that claude.ai project. */
async function addProjectChat(sessionId: string): Promise<void> {
  if (!/^(session|cse)_[A-Za-z0-9]+$/.test(sessionId)) throw new Error('A session id starts with "session_" or "cse_".');
  const path = join(dataFolder, 'config.json');
  const settings = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as { projects?: { projectChats?: string[] }[] } : {};
  const project = settings.projects?.[0];
  if (!project) throw new Error('Run setup without options first.');
  project.projectChats = [...new Set([...(project.projectChats ?? []), sessionId])];
  writePrivateFile(path, `${JSON.stringify(settings, null, 2)}\n`);
  await startService();
  console.log('Added. The threads of that project show after the next update.');
}

/* ---------- install and uninstall ---------- */

function localHostName(): string | null {
  try {
    return execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function printAddresses(port: number): void {
  const name = localHostName();
  const addresses = Object.values(networkInterfaces()).flatMap((list) => list ?? [])
    .filter(({ family, internal, address }) => family === 'IPv4' && !internal && !address.startsWith('169.254.'))
    .map(({ address }) => `http://${address}:${port}`);
  console.log('\nDone. Open this on the iPad, on the same Wi-Fi:');
  if (name) console.log(`  http://${name}.local:${port}`);
  if (addresses.length > 0) console.log(`If that does not open, try: ${addresses.join('  or  ')}`);
}

function warnAboutMissingPrograms(commands: string[]): void {
  const folders = searchPath().split(delimiter);
  for (const command of commands) {
    const found = command.includes('/') ? existsSync(command) : folders.some((folder) => existsSync(join(folder, command)));
    if (!found) console.log(`Warning: "${command}" was not found. Install it and sign in, then run this again.`);
  }
}

async function install(): Promise<void> {
  if (!existsSync(serverScript) || !existsSync(hookScript)) throw new Error('Run `npm run build` first.');
  if (loadConfig(dataFolder).projects.length === 0) await chooseProject();
  const { port, ghCommand, claudeCommand } = loadConfig(dataFolder);
  // Read first: with a broken settings file nothing is installed.
  readClaudeSettings(settingsPath);
  await choosePasscode();
  warnAboutMissingPrograms([ghCommand, claudeCommand]);
  await startService();
  addHooks(settingsPath, `${shellQuoted(nodePath())} ${shellQuoted(hookScript)}`);
  printAddresses(port);
}

function uninstall(): void {
  stopService();
  rmSync(servicePath, { force: true });
  removeHooks(settingsPath);
  console.log(`Removed the login service and the hooks. Your settings and passcode stay in ${dataFolder}; delete that folder to remove them.`);
}

try {
  const [option, ...more] = process.argv.slice(2);
  if (option === undefined) await install();
  else if (option === '--uninstall' && more.length === 0) uninstall();
  else if (option === '--project-chat' && more.length === 1) await addProjectChat(more[0]!);
  else throw new Error('Use: node dist/server/setup.js [--uninstall | --project-chat <session id>]');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Setup failed.');
  process.exitCode = 1;
}
