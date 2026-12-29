/** Adds and removes our hooks in the user's Claude Code settings, and leaves everything else alone. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const HOOK_FILE_NAME = 'status-graph-hook.mjs';
const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop',
  'StopFailure', 'SessionEnd',
];

interface HookGroup {
  matcher?: string;
  hooks?: { type?: string; command?: string; timeout?: number }[];
}
type ClaudeSettings = Record<string, unknown> & { hooks?: Record<string, HookGroup[]> };


export function readClaudeSettings(settingsPath: string): ClaudeSettings {
  if (!existsSync(settingsPath)) return {};
  let settings: unknown;
  try {
    settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  } catch {
    throw new Error(`${settingsPath} is not valid JSON. It was left as it is. Fix it and run this again.`);
  }
  const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const hooks = (settings as ClaudeSettings | null)?.hooks;
  if (!isObject(settings) || (hooks !== undefined && !(isObject(hooks) && Object.values(hooks).every(Array.isArray)))) {
    throw new Error(`${settingsPath} looks different from what was expected. It was left as it is.`);
  }
  return settings as ClaudeSettings;
}

/** Only our own entries go; a group or event goes only when that leaves it empty. */
function withoutOurHooks(settings: ClaudeSettings): ClaudeSettings {
  if (!settings.hooks) return settings;
  const isOurs = (hook: { command?: string }) => hook.command?.includes(HOOK_FILE_NAME) === true;
  const events = Object.entries(settings.hooks).flatMap(([event, groups]) => {
    const kept = groups.flatMap((group) => {
      if (!group.hooks?.some(isOurs)) return [group];
      const others = group.hooks.filter((hook) => !isOurs(hook));
      return others.length > 0 ? [{ ...group, hooks: others }] : [];
    });
    return kept.length > 0 || groups.length === 0 ? [[event, kept] as const] : [];
  });
  const result: ClaudeSettings = { ...settings, hooks: Object.fromEntries(events) };
  if (events.length === 0) delete result.hooks;
  return result;
}

function withOurHooks(settings: ClaudeSettings, command: string): ClaudeSettings {
  const clean = withoutOurHooks(settings);
  const hooks = { ...clean.hooks };
  for (const event of HOOK_EVENTS) {
    hooks[event] = [...(hooks[event] ?? []), { hooks: [{ type: 'command', command, timeout: 5 }] }];
  }
  return { ...clean, hooks };
}

/** Writes only when something changes, after a copy of the old file. */
function writeClaudeSettings(settingsPath: string, before: ClaudeSettings, after: ClaudeSettings): void {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  mkdirSync(dirname(settingsPath), { recursive: true });
  // A linked settings file (from a dotfiles folder) stays a link.
  const target = existsSync(settingsPath) ? realpathSync(settingsPath) : settingsPath;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  if (existsSync(target)) {
    const backup = `${settingsPath}.before-status-graph-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    copyFileSync(target, backup);
    console.log(`A copy of your Claude Code settings is at ${backup}`);
  }
  const temporary = `${target}.status-graph.tmp`;
  writeFileSync(temporary, `${JSON.stringify(after, null, 2)}\n`, { mode });
  renameSync(temporary, target);
}

/** Reads the file right before writing: Claude Code may have changed it while setup waited for the passcode. */
export function addHooks(settingsPath: string, command: string): void {
  const settings = readClaudeSettings(settingsPath);
  writeClaudeSettings(settingsPath, settings, withOurHooks(settings, command));
}

export function removeHooks(settingsPath: string): void {
  const settings = readClaudeSettings(settingsPath);
  writeClaudeSettings(settingsPath, settings, withoutOurHooks(settings));
}
