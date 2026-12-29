/**
 * The "## Open questions" section. The rules mirror `scripts/decision_tick.py` of the tracked project, which
 * applies the ticked answer: a question found differently here would tick a box that the script reads otherwise.
 */
import type { IssueQuestion } from '../../shared/types.ts';
import { plainText } from './markdown.ts';

export interface OptionBox {
  text: string;
  ticked: boolean;
  /** Index in `body.split('\n')`. */
  lineIndex: number;
}

export interface QuestionBlock {
  question: string;
  options: OptionBox[];
}

const SECTION_HEADING = /^## Open questions[ \t]*\r?$/i;
const BOX_LINE = /^- \[([ xX])\][ \t]*(.*)$/;
const BOLD_START = /^\*\*(.+?)\*\*/;

export function findQuestionBlocks(body: string): QuestionBlock[] {
  const lines = body.split('\n');
  const headingIndex = lines.findIndex((line) => SECTION_HEADING.test(line));
  if (headingIndex < 0) return [];
  const blocks: QuestionBlock[] = [];
  let previousLineWasBlank = true;
  let openOption: OptionBox | null = null;
  for (let lineIndex = headingIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    if (lines[lineIndex]!.startsWith('## ')) break;
    const line = lines[lineIndex]!.trim();
    const box = BOX_LINE.exec(line);
    const lastBlock = blocks.at(-1);
    if (box && lastBlock) {
      openOption = { text: box[2]!, ticked: box[1] !== ' ', lineIndex };
      lastBlock.options.push(openOption);
    } else if (BOLD_START.test(line) || (line && !box && previousLineWasBlank)) {
      blocks.push({ question: line, options: [] });
      openOption = null;
    } else if (line && openOption) {
      openOption.text += ` ${line}`;
    } else {
      openOption = null;
    }
    previousLineWasBlank = !line;
  }
  return blocks
    .filter((block) => block.options.length > 0)
    .map((block) => ({
      question: plainText(block.question),
      options: block.options.map((option) => ({ ...option, text: plainText(option.text) })),
    }));
}

export function unansweredBlocks(body: string): QuestionBlock[] {
  return findQuestionBlocks(body).filter((block) => block.options.every((option) => !option.ticked));
}

export function parseOpenQuestions(body: string): IssueQuestion[] {
  return unansweredBlocks(body).map((block) => ({
    question: block.question,
    options: block.options.map((option) => option.text),
  }));
}

/** The body with that one box ticked and every other character as it was. */
export function tickBox(body: string, lineIndex: number): string {
  const lines = body.split('\n');
  lines[lineIndex] = lines[lineIndex]!.replace('- [ ]', '- [x]');
  return lines.join('\n');
}
