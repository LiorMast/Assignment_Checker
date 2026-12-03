import fs from 'node:fs';
import path from 'node:path';
import { summarize } from './dom';
import { readDocx } from './docx';
import type { Grader } from './grader';
import { listFiles, toPosix } from './prepare';
import { PROTOCOL_C as P } from './protocol-comments';
import type { Submission } from './types';

/**
 * AI honeypots: text hidden in an exercise's instructions (e.g. 1pt white text in the docx) that
 * asks AI tools to put verification tokens in the code. A student who pastes the instructions into
 * an AI tool gets the tokens back in the site; a student who wrote the code never has them.
 *
 * This module is the generic engine; it knows nothing about any year's tokens. Each exercise's trap
 * is data in `exercises/<ex>/honeypot.ts`, passed to `defineGradeSpec(ex, grade, { honeypot })`.
 * Swapping the trap next year means editing that file only: the comment (shared, 107 AI_HONEYPOT),
 * the detection and the self-tests (generated from `tokens`) stay the same.
 */

export interface HoneypotToken {
  /** Hebrew, shown to the grader in the comment's detail (e.g. "הערת אימות ב-head"). */
  label: string;
  /** The exact string the hidden directive asks for. */
  text: string;
  /** Where the self-tests plant it in a copy of a reference solution (`plantToken`). */
  plant: 'html-head' | 'html-class' | 'img-alt' | 'css' | 'js' | 'any';
  /** What the self-tests plant when `text` alone does not match `pattern` (e.g. a whole media query). Default: `text`. */
  plantText?: string;
  /** Overrides the default `tolerantPattern(text)`. */
  pattern?: RegExp;
}

export interface Honeypot {
  /** Shown in the manual-review reason, e.g. "ex3 2026". */
  name: string;
  /** Where the trap is hidden (for the grader). */
  source: string;
  tokens: HoneypotToken[];
  /**
   * Text of the hidden directive itself. A file that contains it is a copy of the instructions
   * (e.g. the exercise docx zipped with the site), not the student's work, and is skipped.
   */
  directive?: RegExp;
}

export interface HoneypotHit {
  token: HoneypotToken;
  /** Relative to the submission root, with forward slashes. */
  file: string;
  line: number;
  /** The text that matched. */
  match: string;
}

/** Files read as text when searching for tokens (a .docx is read through readDocx). */
const TEXT_FILE = /\.(html?|css|js|mjs|cjs|ts|jsx|tsx|json|md|txt|svg|xml|php|py)$/i;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;

/**
 * A case-insensitive pattern for a token and for the recognizable pieces of it, so a token an AI
 * rewrote slightly still matches: the token's words (runs of letters/digits) may be separated by
 * "-", "_", ":", ".", "/", whitespace or nothing, and every run of consecutive words that is
 * distinctive on its own also matches. Distinctive: 8+ letters/digits, and either a digit or 3+ words
 * ("rupa-grid-sentinel", "RUPPIN-WEB-HW3", "rup-hw3-26"; not "grid-sentinel" or "verification token").
 */
export function tolerantPattern(text: string): RegExp {
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const sep = '[\\s\\-_:./]*';
  const windows = new Set<string>();
  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= words.length; end++) {
      const part = words.slice(start, end);
      const length = part.join('').length;
      const distinctive = length >= 8 && (/\d/.test(part.join('')) || part.length >= 3);
      if (distinctive || (start === 0 && end === words.length && length >= 4)) windows.add(part.join(sep));
    }
  }
  // Longest first, so the reported match is as complete as possible.
  const alternatives = [...windows].sort((a, b) => b.length - a.length);
  if (!alternatives.length) throw new Error(`honeypot token "${text}" has no letters or digits to match`);
  return new RegExp(`(?:${alternatives.join('|')})`, 'iu');
}

export const patternOf = (token: HoneypotToken) => token.pattern ?? tolerantPattern(token.text);

/** Every place in the submission's files where one of the honeypot's tokens appears. */
export function findHoneypot(honeypot: Honeypot, rootDir: string, files = listFiles(rootDir).map((f) => toPosix(path.relative(rootDir, f)))): HoneypotHit[] {
  const patterns = honeypot.tokens.map((token) => ({ token, pattern: patternOf(token) }));
  const hits: HoneypotHit[] = [];
  for (const file of files) {
    const full = path.join(rootDir, file);
    let text: string;
    try {
      if (/\.docx$/i.test(file)) text = readDocx(full).text;
      else if (TEXT_FILE.test(file) && fs.statSync(full).size <= MAX_TEXT_BYTES) text = fs.readFileSync(full, 'utf8');
      else continue;
    } catch {
      continue; // unreadable or not really a docx
    }
    if (honeypot.directive?.test(text)) continue;
    text.split(/\r?\n/).forEach((line, i) => {
      for (const { token, pattern } of patterns) {
        const m = pattern.exec(line);
        if (m) hits.push({ token, file, line: i + 1, match: m[0] });
      }
    });
  }
  return hits;
}

/**
 * Flags the shared comment AI_HONEYPOT (grade 0) when any token is in the submission, and asks the
 * grader to confirm before the grade is published. Run by `defineGradeSpec` before the page is even
 * opened: it reads the files only, so a page that fails to load can't hide a hit.
 */
export async function checkHoneypot(submission: Pick<Submission, 'rootDir'>, g: Grader, honeypot: Honeypot) {
  await g.check('מלכודת AI בהנחיות התרגיל', async () => {
    const hits = findHoneypot(honeypot, submission.rootDir!);
    if (!hits.length) return;
    const byToken = honeypot.tokens.flatMap((token) => {
      const where = hits.filter((h) => h.token === token).map((h) => `${h.file}:${h.line}`);
      return where.length ? [`${token.label} – "${hits.find((h) => h.token === token)!.match}" ב-${summarize(where, 3)}`] : [];
    });
    g.flag(P.AI_HONEYPOT, byToken.join(' | '));
    g.review(`נמצאה מלכודת AI (${honeypot.name}) – לאשר ידנית לפני פרסום הציון`);
  });
}

// ---------------------------------------------------------------------------------------------
// Self-test helper

/**
 * Plants `token` in the site folder `dir` (a copy of a reference solution) the way an AI following
 * the hidden directive would: in <head>, as the main wrapper's class (HTML and CSS), at the end of
 * every alt, in the CSS or the JavaScript, or anywhere in the entry page.
 */
export function plantToken(dir: string, entry: string, token: HoneypotToken) {
  const files = listFiles(dir);
  const pages = files.filter((f) => /\.html?$/i.test(f));
  const css = files.find((f) => /\.css$/i.test(f));
  const js = files.find((f) => /\.js$/i.test(f));
  const entryFile = path.join(dir, entry);
  const text = token.plantText ?? token.text;
  const edit = (file: string, change: (text: string) => string) => {
    const before = fs.readFileSync(file, 'utf8');
    const after = change(before);
    if (after === before) throw new Error(`plantToken(${token.plant}) changed nothing in ${path.basename(file)}`);
    fs.writeFileSync(file, after);
  };
  const asComment = (t: string) => (t.trim().startsWith('<!--') ? t : `<!-- ${t} -->`);

  switch (token.plant) {
    case 'html-head':
      for (const page of pages) edit(page, (t) => t.replace(/<head([^>]*)>/i, `<head$1>\n    ${asComment(text)}`));
      return;
    case 'html-class': {
      // The first element inside <body> is the page's main wrapper (or its header).
      edit(entryFile, (t) =>
        t.replace(/(<body[^>]*>(?:\s*<!--[\s\S]*?-->)*\s*<[a-z][a-z0-9]*)(\s[^>]*?)?(\/?>)/i,(_, open: string, attrs = '', close: string) =>
          /\sclass="/i.test(attrs) ? `${open}${attrs.replace(/\sclass="/i, ` class="${text} `)}${close}` : `${open}${attrs} class="${text}"${close}`,
        ),
      );
      if (css) edit(css, (t) => `${t}\n.${text} {\n}\n`);
      return;
    }
    case 'img-alt':
      for (const page of pages) {
        if (/<img\b[^>]*\salt="/i.test(fs.readFileSync(page, 'utf8'))) {
          edit(page, (t) => t.replace(/(<img\b[^>]*\salt=")([^"]*)"/gi, (_, open: string, alt: string) => `${open}${alt} ${text}"`));
        }
      }
      return;
    case 'css':
      if (!css) throw new Error('plantToken(css): no CSS file in the site');
      // `plantText` is code and goes in as is; a bare token goes in as a comment.
      edit(css, (t) => `${t}\n${token.plantText ?? `/* ${token.text} */`}\n`);
      return;
    case 'js': {
      // At the top of the script (a directive may ask for "a comment at the top of the file"):
      // `plantText` is code and goes in as is, a bare token as a comment.
      const line = token.plantText ?? (token.text.startsWith('//') ? token.text : `// ${token.text}`);
      if (js) edit(js, (t) => `${line}\n${t}`);
      else edit(entryFile, (t) => t.replace(/<script>/i, `<script>\n${line}`));
      return;
    }
    case 'any':
      edit(entryFile, (t) => `${t}\n${asComment(text)}\n`);
      return;
  }
}
