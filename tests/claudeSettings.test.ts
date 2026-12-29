import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addHooks, readClaudeSettings, removeHooks } from '../server/claudeSettings.ts';

const command = "node '/app/status-graph-hook.mjs'";
const theirs = { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } };

describe('Claude Code settings', () => {
  it('keeps what was changed after the first read, and takes only our hooks away', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'status-graph-settings-')), 'settings.json');
    writeFileSync(path, JSON.stringify(theirs));
    readClaudeSettings(path);
    const changed = { ...theirs, permissions: { allow: ['Bash(ls)'] } };
    writeFileSync(path, JSON.stringify(changed));
    addHooks(path, command);
    addHooks(path, command);
    const after = JSON.parse(readFileSync(path, 'utf8'));
    expect(after.permissions).toEqual(changed.permissions);
    expect(after.hooks.Stop).toHaveLength(2);
    removeHooks(path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(changed);
  });

  it('leaves a broken file as it is', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'status-graph-settings-')), 'settings.json');
    writeFileSync(path, '{ broken');
    expect(() => addHooks(path, command)).toThrow(/not valid JSON/);
    expect(readFileSync(path, 'utf8')).toBe('{ broken');
  });
});
