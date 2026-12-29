/** Small readers for the Markdown of issues and pull requests. */

/** The text without HTML comments and code, which only quote things. */
export function withoutCommentsAndCode(text: string): string {
  return withoutCommentsAndCodeBlocks(text).replace(/`[^`\n]*`/g, '');
}

export function withoutCommentsAndCodeBlocks(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1[^\n]*$|(?![\s\S]))/gm, '');
}

export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const CHECKBOX_LINE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
