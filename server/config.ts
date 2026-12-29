import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { AppConfig, ProjectConfig } from '../shared/types.ts';

/** What a project starts with. Which repository it tracks is only in config.json on the Mac. */
const PROJECT_DEFAULTS = {
  laneLabels: { 'runs-on:cloud': 'cloud', 'runs-on:mac': 'mac', 'runs-on:person': 'you' },
  sizeLabels: { 'size:S': 'S', 'size:M': 'M', 'size:L': 'L' },
  decisionLabel: 'decision',
  inProgressLabel: 'coding',
  projectChats: [] as string[],
};

function defaultConfig(): AppConfig {
  return {
    port: 3200,
    extraHosts: [],
    githubLogin: null,
    projects: [],
    pickerFolder: join(homedir(), '.cache/mac-picker/tasks'),
    macCacheFolder: join(homedir(), '.cache/mac-picker'),
    claudeCommand: 'claude',
    ghCommand: 'gh',
  };
}

type Settings = Record<string, unknown>;
type Check = (value: unknown, name: string) => unknown;

/** Reads config.json, when there is one, over the defaults. */
export function loadConfig(folder: string): AppConfig {
  return checkSettings(readFile(join(folder, 'config.json')), APP_CHECKS, defaultConfig(), '') as unknown as AppConfig;
}

function readFile(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error('config.json can\'t be read.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('config.json is not valid JSON.');
  }
}

function mustBe(isRight: boolean, name: string, what: string): void {
  if (!isRight) throw new Error(`config.json: ${name} must be ${what}.`);
}

function isObject(value: unknown): value is Settings {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const text: Check = (value, name) => {
  mustBe(isText(value), name, 'a text');
  return value;
};

const port: Check = (value, name) => {
  mustBe(Number.isInteger(value) && (value as number) > 0 && (value as number) < 65536, name, 'a number from 1 to 65535');
  return value;
};

const hostNames: Check = (value, name) => {
  const isHost = (host: unknown) => isText(host) && /^[a-z0-9.-]+$/i.test(host);
  mustBe(Array.isArray(value) && value.every(isHost), name, 'a list of host names, without "http://" and port');
  return (value as string[]).map((host) => host.toLowerCase());
};

const textList: Check = (value, name) => {
  mustBe(Array.isArray(value) && value.length > 0 && value.every(isText), name, 'a list of texts');
  return value;
};

const folderPath: Check = (value, name) => {
  const path = isText(value) ? value.replace(/^~(?=\/|$)/, homedir()) : '';
  mustBe(isAbsolute(path), name, 'a full folder path, or one that starts with "~/"');
  return path;
};

const projectId: Check = (value, name) => {
  mustBe(isText(value) && /^[\w.-]+$/.test(value), name, 'letters, digits, ".", "_" or "-"');
  return value;
};

const repository: Check = (value, name) => {
  const isRepository = isText(value) && /^[\w.-]+\/[\w.-]+$/.test(value) && !value.split('/').some((part) => /^\.+$/.test(part));
  mustBe(isRepository, name, '"owner/name"');
  return value;
};

const labelsFor = (allowed: string[]): Check => (value, name) => {
  const names = allowed.map((one) => `"${one}"`).join(', ');
  mustBe(isObject(value) && Object.values(value).every((one) => allowed.includes(one as string)), name, `labels mapped to ${names}`);
  return value;
};

const PROJECT_CHECKS: Record<keyof ProjectConfig, Check> = {
  id: projectId,
  name: text,
  repository,
  laneLabels: labelsFor(['cloud', 'mac', 'you']),
  sizeLabels: labelsFor(['S', 'M', 'L']),
  decisionLabel: text,
  inProgressLabel: text,
  folderNames: textList,
  projectChats: (value, name) => {
    mustBe(Array.isArray(value) && value.every((id) => isText(id) && /^(session|cse)_[A-Za-z0-9]+$/.test(id)), name, 'a list of session ids');
    return value;
  },
};

const projects: Check = (value, name) => {
  mustBe(Array.isArray(value) && value.length > 0, name, 'a list with at least one project');
  const checked = (value as unknown[]).map(checkProject);
  const twice = checked.find((one, index) => checked.findIndex(({ id }) => id === one.id) !== index);
  if (twice) throw new Error(`config.json: the project id "${twice.id}" is used twice.`);
  return checked;
};

const APP_CHECKS: Record<keyof AppConfig, Check> = {
  port,
  extraHosts: hostNames,
  githubLogin: (value, name) => (value === null ? null : text(value, name)),
  projects,
  pickerFolder: folderPath,
  macCacheFolder: folderPath,
  claudeCommand: text,
  ghCommand: text,
};

function checkProject(value: unknown, index: number): ProjectConfig {
  const where = `projects[${index}]`;
  mustBe(isObject(value), where, 'an object');
  const given = value as Settings;
  const repositoryName = isText(given.repository) ? given.repository.split('/').at(-1)! : '';
  const fallback = { ...PROJECT_DEFAULTS, name: repositoryName, folderNames: [repositoryName] };
  const project = checkSettings(given, PROJECT_CHECKS, fallback, `${where}.`) as unknown as ProjectConfig;
  repository(project.repository, `${where}.repository`);
  return project;
}

function checkSettings(value: unknown, checks: Record<string, Check>, fallback: object, prefix: string): Settings {
  mustBe(isObject(value), prefix || 'the file', 'an object');
  const result: Settings = { ...fallback };
  for (const [key, given] of Object.entries(value as Settings)) {
    if (!Object.hasOwn(checks, key)) throw new Error(`config.json: "${prefix}${key}" is not a known setting.`);
    result[key] = checks[key]!(given, `${prefix}${key}`);
  }
  return result;
}
