import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Secrets } from './interfaces.ts';

export const SHORTEST_PASSCODE = 6;
const HASH_BYTES = 32;
const FILE_NAME = 'secrets.json';
const HOW_TO_SET = 'Run `node dist/server/setup.js` on the Mac.';

/** Readable by the owner alone, and never half written. */
export function writePrivateFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

export function loadSecrets(folder: string): Secrets {
  const secrets = readSecrets(folder);
  if (!secrets) throw new Error(`No passcode is set. ${HOW_TO_SET}`);
  return secrets;
}

export function setPasscode(folder: string, passcode: string): void {
  if (passcode.length < SHORTEST_PASSCODE) throw new Error(`The passcode needs at least ${SHORTEST_PASSCODE} characters.`);
  const passcodeSalt = randomBytes(16).toString('hex');
  const secrets: Secrets = {
    passcodeSalt,
    passcodeHash: scryptSync(passcode, passcodeSalt, HASH_BYTES).toString('hex'),
    // New on every change, so that a new passcode signs every device out.
    sessionKey: randomBytes(32).toString('hex'),
    hookKey: readSecrets(folder)?.hookKey ?? randomBytes(32).toString('hex'),
  };
  writePrivateFile(join(folder, FILE_NAME), `${JSON.stringify(secrets, null, 2)}\n`);
}

export function passcodeMatches(secrets: Secrets, passcode: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    scrypt(passcode, secrets.passcodeSalt, HASH_BYTES, (error, hash) => {
      if (error) return reject(error);
      const expected = Buffer.from(secrets.passcodeHash, 'hex');
      resolve(expected.length === hash.length && timingSafeEqual(expected, hash));
    });
  });
}

/** null when there is no complete set of secrets. */
function readSecrets(folder: string): Secrets | null {
  try {
    const value = JSON.parse(readFileSync(join(folder, FILE_NAME), 'utf8')) as Partial<Secrets>;
    const keys = ['passcodeSalt', 'passcodeHash', 'sessionKey', 'hookKey'] as const;
    return keys.every((key) => typeof value?.[key] === 'string' && value[key] !== '') ? (value as Secrets) : null;
  } catch {
    return null;
  }
}
