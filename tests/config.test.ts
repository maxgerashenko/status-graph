import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../server/config.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'status-graph-config-'));
});

function loadWith(content: unknown) {
  writeFileSync(join(folder, 'config.json'), typeof content === 'string' ? content : JSON.stringify(content));
  return loadConfig(folder);
}

describe('loadConfig', () => {
  it('uses the defaults without a file, and writes nothing', () => {
    expect(loadConfig(folder)).toEqual({
      port: 3200,
      extraHosts: [],
      githubLogin: null,
      claudeCommand: 'claude',
      ghCommand: 'gh',
      pickerFolder: join(homedir(), '.cache/mac-picker/tasks'),
      macCacheFolder: join(homedir(), '.cache/mac-picker'),
      projects: [],
    });
    expect(readdirSync(folder)).toEqual([]);
  });

  it('works when the folder does not exist yet', () => {
    expect(loadConfig(join(folder, 'missing')).port).toBe(3200);
  });

  it('puts the file over the defaults', () => {
    const config = loadWith({ port: 4000, extraHosts: ['My-Mac.local'], githubLogin: 'sam', pickerFolder: '~/runs' });
    expect(config).toMatchObject({
      port: 4000,
      extraHosts: ['my-mac.local'],
      githubLogin: 'sam',
      pickerFolder: join(homedir(), 'runs'),
      ghCommand: 'gh',
    });
  });

  it('fills in a project, which must name its repository', () => {
    const [project] = loadWith({ projects: [{ id: 'shop', repository: 'sam/web-shop' }] }).projects;
    expect(project).toMatchObject({ name: 'web-shop', folderNames: ['web-shop'], decisionLabel: 'decision' });
    expect(() => loadWith({ projects: [{ id: 'shop' }] })).toThrow(/projects\[0\]\.repository/);
  });

  it.each([
    ['{ "port": ', /config\.json is not valid JSON/],
    [[], /must be an object/],
    [{ prot: 1 }, /"prot" is not a known setting/],
    [{ port: '3200' }, /port must be/],
    [{ port: 70000 }, /port must be/],
    [{ extraHosts: 'mac.local' }, /extraHosts must be/],
    [{ extraHosts: ['http://mac.local'] }, /extraHosts must be/],
    [{ extraHosts: ['mac.local:3200'] }, /extraHosts must be/],
    [{ githubLogin: 5 }, /githubLogin must be/],
    [{ ghCommand: ' ' }, /ghCommand must be/],
    [{ pickerFolder: 'relative/folder' }, /pickerFolder must be/],
    [{ projects: [] }, /projects must be/],
    [{ projects: ['shop'] }, /projects\[0\] must be an object/],
    [{ projects: [{ id: 'a/b', repository: 'sam/shop' }] }, /projects\[0\]\.id must be/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop/../x' }] }, /projects\[0\]\.repository must be/],
    [{ projects: [{ id: 'shop', repository: 'sam/..' }] }, /projects\[0\]\.repository must be/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop', laneLabels: { cloudy: 'sky' } }] }, /laneLabels must be .*"cloud", "mac", "you"/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop', sizeLabels: { big: 'XL' } }] }, /sizeLabels must be/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop', folderNames: [1] }] }, /folderNames must be/],
    [{ macCacheFolder: 'relative' }, /macCacheFolder must be/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop', lanes: {} }] }, /"projects\[0\]\.lanes" is not a known setting/],
    [{ projects: [{ id: 'shop', repository: 'sam/shop' }, { id: 'shop', repository: 'sam/shop' }] }, /"shop" is used twice/],
  ])('refuses %j with a clear message', (content, message) => {
    expect(() => loadWith(content)).toThrow(message);
  });
});
