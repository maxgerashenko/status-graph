import { execFile } from 'node:child_process';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { buildQuestions, sendAnswer } from './github/answers.ts';
import { readDetails } from './github/details.ts';
import { readGitHub } from './github/read.ts';
import { createHttpServer } from './http.ts';
import { buildViews } from './model/buildViews.ts';
import { readResources } from './resources.ts';
import { Scores } from './scores.ts';
import { loadSecrets } from './secrets.ts';
import { StateService } from './stateService.ts';
import { readCloudThreads } from './threads/cloudThreads.ts';
import { readProjectThreads } from './threads/projectThreads.ts';
import { macSessionFacts } from './threads/macSessionFacts.ts';
import { MacThreads } from './threads/macThreads.ts';
import { matchThreads } from './threads/matchThreads.ts';
import { readPickerRuns } from './threads/pickerRuns.ts';

const HOST_NAME_CHECKED_EVERY_MS = 5 * 60_000;

// The hook script looks for its key here too.
const dataFolder = join(homedir(), '.status-graph');

/** The name the Mac has on the home network, which can differ from its host name. */
let localHostName: string | null = null;

function lookUpLocalHostName(): void {
  execFile('scutil', ['--get', 'LocalHostName'], { timeout: 5000 }, (error, output) => {
    if (!error && output.trim()) localHostName = output.trim();
  });
}

function namesOfThisMac(extraHosts: string[]): string[] {
  const names = [hostname(), localHostName].filter((name) => name !== null)
    .flatMap((name) => [name, `${name.replace(/\.local$/i, '')}.local`]);
  const addresses = Object.values(networkInterfaces()).flatMap((list) => list ?? []).map(({ address }) => address);
  return ['localhost', '127.0.0.1', '::1', ...names, ...addresses, ...extraHosts];
}

function start(): void {
  const config = loadConfig(dataFolder);
  const secrets = loadSecrets(dataFolder);
  if (config.projects.length === 0) throw new Error('No project is set. Run `node dist/server/setup.js` on the Mac.');
  const { ghCommand, claudeCommand } = config;
  const state = new StateService({
    config,
    readGitHub: (project) => readGitHub(project, { ghCommand }),
    readDetails: (project, number) => readDetails(project, number, { ghCommand }),
    sendAnswer: (project, request) => sendAnswer(project, request, { ghCommand }),
    buildQuestions,
    macThreads: new MacThreads({ filePath: join(dataFolder, 'mac-threads.json'), readSessionFacts: macSessionFacts() }),
    readPickerRuns: (project) => readPickerRuns(config.pickerFolder, project.repository),
    readCloudThreads: async () => (await Promise.all([
      readCloudThreads({ claudeCommand }),
      ...config.projects.flatMap((project) => project.projectChats.map((hubSessionId) => readProjectThreads({
        claudeCommand, hubSessionId, repository: project.repository,
        filePath: join(dataFolder, `project-threads-${hubSessionId}.json`),
      }))),
    ])).flat(),
    matchThreads,
    readResources: (pullRequests, threads) => readResources({ macCacheFolder: config.macCacheFolder, pullRequests, threads }),
    scores: new Scores({ filePath: join(dataFolder, 'scores.json'), claudeCommand }),
    buildViews,
    threadLinksPath: join(dataFolder, 'thread-links.json'),
  });

  lookUpLocalHostName();
  setInterval(lookUpLocalHostName, HOST_NAME_CHECKED_EVERY_MS).unref();

  const server = createHttpServer({
    state,
    allowedHosts: () => namesOfThisMac(config.extraHosts),
    webFolder: resolve(dirname(fileURLToPath(import.meta.url)), '../web'),
    secrets,
  });
  server.on('error', (error) => {
    console.error(`The server can't start: ${error.message}`);
    process.exit(1);
  });
  // Without a host it listens for IPv4 and IPv6, on the home network too.
  server.listen(config.port, () => {
    console.log(`Status Graph listens on port ${config.port}.`);
    state.start();
  });
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'The server could not start.');
  process.exit(1);
}
