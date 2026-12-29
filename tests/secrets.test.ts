import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSecrets, passcodeMatches, setPasscode } from '../server/secrets.ts';

let folder: string;
beforeEach(() => {
  folder = join(mkdtempSync(join(tmpdir(), 'status-graph-secrets-')), 'data');
});

describe('secrets', () => {
  it('says how to set a passcode when there is none', () => {
    expect(() => loadSecrets(folder)).toThrow(/No passcode is set.*setup\.js/);
  });

  it('stores only a hash, readable by the owner alone', async () => {
    setPasscode(folder, 'open sesame');
    const file = join(folder, 'secrets.json');
    expect(readFileSync(file, 'utf8')).not.toContain('open sesame');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    const secrets = loadSecrets(folder);
    expect(await passcodeMatches(secrets, 'open sesame')).toBe(true);
    expect(await passcodeMatches(secrets, 'open sesam')).toBe(false);
  });

  it('keeps the hook key and signs everyone out when the passcode changes', () => {
    setPasscode(folder, 'first passcode');
    const before = loadSecrets(folder);
    setPasscode(folder, 'second passcode');
    const after = loadSecrets(folder);
    expect(after.hookKey).toBe(before.hookKey);
    expect(after.sessionKey).not.toBe(before.sessionKey);
    expect(after.passcodeSalt).not.toBe(before.passcodeSalt);
  });

  it('refuses a short passcode', () => {
    expect(() => setPasscode(folder, '12345')).toThrow(/at least 6/);
  });
});
