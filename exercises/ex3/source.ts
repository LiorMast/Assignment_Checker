import fs from 'node:fs';
import path from 'node:path';
import { HtmlValidate, type RuleConfig } from 'html-validate';

/**
 * Checks on the submission's source files (Node side): HTML validity, indentation, CSS comments and
 * encoding. The rendered page can't show these: the browser silently fixes broken markup and drops
 * comments and whitespace.
 */

/**
 * html-validate rules that are real errors in HTML (invalid nesting, unclosed or misnested tags,
 * duplicate ids, unknown or deprecated elements and attributes). Style rules (quotes, case,
 * self-closing, optional end tags, whitespace) and rules graded by other comments (alt, inline
 * styles) are left out.
 */
const RULES: RuleConfig = {
  'attr-spacing': 'error',
  'attribute-allowed-values': 'error',
  'attribute-misuse': 'error',
  'close-attr': 'error',
  'close-order': 'error',
  deprecated: 'error',
  'doctype-html': 'error',
  'element-name': 'error',
  'element-permitted-content': 'error',
  'element-permitted-occurrences': 'error',
  'element-permitted-order': 'error',
  'element-permitted-parent': 'error',
  'element-required-ancestor': 'error',
  'element-required-content': 'error',
  'form-dup-name': 'error',
  'input-attributes': 'error',
  'map-dup-name': 'error',
  'map-id-name': 'error',
  'multiple-labeled-controls': 'error',
  'no-abstract-role': 'error',
  'no-deprecated-attr': 'error',
  'no-dup-attr': 'error',
  'no-dup-id': 'error',
  'no-missing-references': 'error',
  'no-multiple-main': 'error',
  'unrecognized-char-ref': 'error',
  'valid-for': 'error',
  'valid-id': ['error', { relaxed: true }],
  'void-content': 'error',
};

const validator = new HtmlValidate({ root: true, extends: [], elements: ['html5'], rules: RULES });

export interface HtmlError {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export async function validateHtml(rootDir: string, files: string[]): Promise<HtmlError[]> {
  const errors: HtmlError[] = [];
  for (const file of files) {
    const source = readText(path.join(rootDir, file));
    const report = await validator.validateString(source, file);
    for (const result of report.results) {
      for (const m of result.messages) errors.push({ file, line: m.line, rule: m.ruleId, message: m.message });
    }
  }
  return errors;
}

/** A file's text: UTF-8 (BOM dropped) unless it declares another encoding. */
export function readText(file: string): string {
  const bytes = fs.readFileSync(file);
  const head = bytes.subarray(0, 2048).toString('latin1');
  const declared = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? /@charset\s+["']([\w-]+)["']/i.exec(head)?.[1];
  let encoding = declared && !/^utf-?8$/i.test(declared) ? declared : 'utf-8';
  try {
    return new TextDecoder(encoding).decode(bytes).replace(/^﻿/, '');
  } catch {
    encoding = 'utf-8';
    return new TextDecoder(encoding).decode(bytes).replace(/^﻿/, '');
  }
}

// ---------------------------------------------------------------------------------------------
// Indentation

export interface IndentScore {
  file: string;
  /** Share of indentation steps that follow the nesting (0–1); NaN when there are too few to judge. */
  score: number;
  minified: boolean;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', '!doctype']);
/** Elements whose end tag may be left out: a new sibling closes the previous one. */
const SELF_CLOSING_SIBLINGS = new Set(['li', 'p', 'td', 'th', 'tr', 'option', 'dt', 'dd']);

const indentOf = (line: string) => {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width++;
    else if (ch === '\t') width += 4;
    else break;
  }
  return width;
};

/**
 * How well an HTML file's indentation follows its nesting: for each two consecutive lines that
 * start with a tag, a deeper line must be indented more, a shallower one less, and a sibling the
 * same. Indenting <head>/<body> inside <html> or not are both accepted.
 */
export function htmlIndent(file: string, source: string): IndentScore {
  const blanked = source
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi, (_, open, _tag, body: string, close) => open + body.replace(/[^\n]/g, ' ') + close);
  const lines = blanked.split(/\r?\n/);
  const tags = (blanked.match(/<\/?[a-zA-Z!][^>]*>/g) ?? []).length;
  if (tags > 40 && lines.filter((l) => l.trim()).length * 8 < tags) return { file, score: 0, minified: true };

  const score = (htmlIndents: boolean) => {
    const stack: string[] = [];
    const depth = () => stack.filter((t) => htmlIndents || t !== 'html').length;
    const levels: { level: number; indent: number }[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('<') && !trimmed.startsWith('<!')) {
        const closing = trimmed.startsWith('</');
        const name = /^<\/?([a-zA-Z][\w-]*)/.exec(trimmed)?.[1]?.toLowerCase() ?? '';
        let level = depth();
        if (closing && stack.includes(name)) level = depth() - 1;
        if (!closing && SELF_CLOSING_SIBLINGS.has(name) && stack[stack.length - 1] === name) level = depth() - 1;
        levels.push({ level, indent: indentOf(line) });
      }
      for (const m of line.matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
        const name = m[2].toLowerCase();
        if (m[1]) {
          const at = stack.lastIndexOf(name);
          if (at >= 0) stack.length = at;
        } else if (!VOID.has(name) && !m[3]) {
          if (SELF_CLOSING_SIBLINGS.has(name) && stack[stack.length - 1] === name) stack.pop();
          stack.push(name);
        }
      }
    }
    let good = 0;
    let total = 0;
    for (let i = 1; i < levels.length; i++) {
      const [a, b] = [levels[i - 1], levels[i]];
      total++;
      const d = b.indent - a.indent;
      if (b.level > a.level ? d >= 1 : b.level < a.level ? d <= -1 : Math.abs(d) <= 1) good++;
    }
    return total >= 10 ? good / total : NaN;
  };
  const best = Math.max(score(true), score(false));
  return { file, score: Number.isNaN(best) ? NaN : best, minified: false };
}

/** CSS: declarations indented more than the line that opened their block. */
export function cssIndent(file: string, source: string): IndentScore {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const lines = text.split(/\r?\n/);
  if (text.length > 1500 && lines.filter((l) => l.trim()).length < 5) return { file, score: 0, minified: true };
  const openers: number[] = [];
  let good = 0;
  let total = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (openers.length && !trimmed.startsWith('}') && !trimmed.includes('{')) {
      total++;
      if (indentOf(line) > openers[openers.length - 1]) good++;
    }
    // Braces on this line, in order (a one-line rule opens and closes).
    for (const ch of trimmed) {
      if (ch === '{') openers.push(indentOf(line));
      else if (ch === '}') openers.pop();
    }
  }
  return { file, score: total >= 10 ? good / total : NaN, minified: false };
}

// ---------------------------------------------------------------------------------------------
// CSS comments and encoding

/** `/* *\/` comments in a CSS file. */
export const cssComments = (source: string) => (source.match(/\/\*[\s\S]*?\*\//g) ?? []).length;

/** Text that went through the wrong encoding (Hebrew saved as windows-1255 and read as UTF-8, or the other way). */
export const MOJIBAKE = /�|Ã[\u0080-¿]|×[\u0080-¿]|Ö[\u0080-¿]|â€/;

export function mojibakeIn(source: string): string | undefined {
  const m = MOJIBAKE.exec(source);
  return m ? source.slice(Math.max(0, m.index - 10), m.index + 15).replace(/\s+/g, ' ').trim() : undefined;
}
