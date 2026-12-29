/** What a pull request says about itself. */
import type { PullRequest } from '../../shared/types.ts';
import type { ApiPull } from './api.ts';
import { CHECKBOX_LINE, plainText, withoutCommentsAndCode } from './markdown.ts';

const REFERENCE = String.raw`(?:https://github\.com/[\w.-]+/[\w.-]+/issues/\d+|(?:[\w.-]+/[\w.-]+)?#\d+)`;
const CLOSING_PHRASE = new RegExp(
  String.raw`(?<!\bnot )\b(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)\b:?[ \t]+(${REFERENCE}(?:(?:[ \t]*,[ \t]*|[ \t]+and[ \t]+)${REFERENCE})*)`,
  'gi',
);
const MERGE_BOX_TEXT = /^(verified to merge|merge it\b)/i;
const WAIT_PHRASES = [
  /^\W*(please )?(do not|don['’]t) merge\b/i,
  /\b(do not|don['’]t) merge (this|it|yet|before|until)\b/i,
  /\b(not be|not to be) merged\b/i,
  /\bwait\b.*\bbefore merging\b/i,
  /\bhold off (on )?merging\b/i,
];

export function closedIssueNumbers(body: string, repository: string): number[] {
  const numbers = new Set<number>();
  for (const phrase of withoutCommentsAndCode(body).matchAll(CLOSING_PHRASE)) {
    for (const [reference] of phrase[1]!.matchAll(new RegExp(REFERENCE, 'gi'))) {
      const parts = /^(?:https:\/\/github\.com\/)?([^#]*?)(?:\/issues\/|#)(\d+)$/i.exec(reference)!;
      const namedRepository = parts[1]!.toLowerCase();
      if (!namedRepository || namedRepository === repository.toLowerCase()) numbers.add(Number(parts[2]));
    }
  }
  return [...numbers];
}

function openUserSteps(body: string): string[] {
  const steps: string[] = [];
  let userHeadingLevel = 0;
  for (const line of withoutCommentsAndCode(body).split('\n')) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (/^user\b/i.test(heading[2]!)) userHeadingLevel = level;
      else if (level <= userHeadingLevel) userHeadingLevel = 0;
      continue;
    }
    const box = userHeadingLevel ? CHECKBOX_LINE.exec(line) : null;
    if (box && box[1] === ' ' && !MERGE_BOX_TEXT.test(box[2]!)) steps.push(plainText(box[2]!));
  }
  return steps;
}

function asksToWait(title: string, body: string): boolean {
  return [title, ...withoutCommentsAndCode(body).split('\n')].some((line) => {
    const box = CHECKBOX_LINE.exec(line);
    if (box && box[1] !== ' ') return false;
    const text = plainText(box ? box[2]! : line);
    return WAIT_PHRASES.some((phrase) => phrase.test(text));
  });
}

export function toPullRequest(pull: ApiPull, repository: string): PullRequest {
  const body = pull.body ?? '';
  return {
    number: pull.number,
    title: pull.title,
    url: pull.html_url,
    draft: pull.draft === true,
    branch: pull.head.ref,
    headSha: pull.head.sha,
    labels: pull.labels.map((label) => label.name),
    updatedAt: pull.updated_at,
    closesIssues: closedIssueNumbers(body, repository),
    userSteps: openUserSteps(body),
    saysWait: asksToWait(pull.title, body),
  };
}
