import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface GitFacts {
  branch: string | null;
  /** "owner/name" of the GitHub remote "origin". */
  repository: string | null;
}

/** Reads branch and repository from the files of a checkout, without running git. */
export function readGitFacts(folder: string): GitFacts {
  const gitFolder = findGitFolder(folder);
  if (gitFolder === null) return { branch: null, repository: null };
  const head = readText(path.join(gitFolder, 'HEAD'));
  // A worktree keeps its config in the main checkout.
  const commonFolder = readText(path.join(gitFolder, 'commondir'));
  const config = readText(path.join(commonFolder ? path.resolve(gitFolder, commonFolder.trim()) : gitFolder, 'config'));
  return {
    branch: head?.match(/^ref: refs\/heads\/(.+)$/m)?.[1]?.trim() ?? null,
    repository: config === null ? null : parseOriginRepository(config),
  };
}

function findGitFolder(folder: string): string | null {
  if (!path.isAbsolute(folder)) return null;
  for (let current = folder; ; current = path.dirname(current)) {
    const candidate = path.join(current, '.git');
    try {
      if (statSync(candidate).isDirectory()) return candidate;
      const pointer = readText(candidate)?.match(/^gitdir: (.+)$/m)?.[1]?.trim();
      return pointer ? path.resolve(current, pointer) : null;
    } catch {
      if (path.dirname(current) === current) return null;
    }
  }
}

function parseOriginRepository(config: string): string | null {
  const origin = config.split(/^\[/m).find((section) => section.startsWith('remote "origin"]'));
  const match = origin?.match(/^\s*url\s*=\s*\S*github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/m);
  return match?.[1] ?? null;
}

function readText(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}
