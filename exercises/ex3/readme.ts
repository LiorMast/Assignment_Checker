import fs from 'node:fs';
import path from 'node:path';
import { readDocx } from '../../grader/docx';

/**
 * Files the exercise asks for besides the site: the README (a Word document, or a file named readme),
 * not "unrelated files". Any other PDF counts only when a page links to it (e.g. a CV) – the exercise's
 * own PDF zipped with the site is unrelated (cgroup60).
 */
export const README_FILE = /\.(docx?|rtf|odt)$|(^|\/)[^/]*read[\s_-]?me[^/]*\.(md|txt|pdf)$/i;

export interface ReadmeFacts {
  /** Relative to the submission root; undefined when there is no README at all. */
  file?: string;
  format?: 'docx' | 'md' | 'txt' | 'pdf' | 'other';
  /** The text, when it could be read (not for a PDF). */
  text?: string;
  links: string[];
  /** Why the file could not be read. */
  error?: string;
}

/** The README: README.docx first, then any document named readme, then any .docx in the submission. */
export function readReadme(rootDir: string, files: string[]): ReadmeFacts {
  const base = (f: string) => f.split('/').pop()!.toLowerCase();
  const isReadme = (f: string) => /read[\s_-]?me/i.test(base(f));
  const docs = files.filter((f) => /\.(docx?|pdf|rtf|odt|md|txt)$/i.test(f) && !base(f).startsWith('~$'));
  const file =
    docs.find((f) => base(f) === 'readme.docx') ??
    docs.find((f) => isReadme(f) && /\.docx$/i.test(f)) ??
    docs.find(isReadme) ??
    docs.find((f) => /\.docx$/i.test(f));
  if (!file) return { links: [] };
  const full = path.join(rootDir, file);
  const ext = path.extname(file).toLowerCase();
  try {
    if (ext === '.docx') {
      const { text, links } = readDocx(full);
      return { file, format: 'docx', text, links: usefulLinks(links) };
    }
    if (ext === '.md' || ext === '.txt') {
      const text = fs.readFileSync(full, 'utf8');
      return { file, format: ext === '.md' ? 'md' : 'txt', text, links: usefulLinks(urlsIn(text)) };
    }
    return { file, format: ext === '.pdf' ? 'pdf' : 'other', links: [] };
  } catch (error) {
    return { file, format: ext === '.docx' ? 'docx' : 'other', links: [], error: (error as Error).message };
  }
}

const urlsIn = (text: string) => Array.from(text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'()\]]+/gi), (m) => m[0].replace(/[.,;:]+$/, ''));

/** Links that could be the template's: not mail, not the course server or the student's own computer. */
function usefulLinks(links: string[]): string[] {
  return links.filter((l) => !/^(mailto:|tel:|file:|#)|proj\.ruppin\.ac\.il|localhost|127\.0\.0\.1/i.test(l.trim()));
}

/**
 * The README says no template was used (then a missing link is for the grader to judge): a line that
 * mentions a template together with a negation ("לא הורד ולא שולב טמפלייט", "No template was used"),
 * or says the site was built from scratch.
 */
export function saysNoTemplate(text: string): boolean {
  return text
    .split(/\n|(?<=[.!?])\s/)
    .some(
      (line) =>
        (/טמפלייט|טמפלט|תבנית|template/i.test(line) && /(^|[^\u0590-\u05FF])(לא|ללא|אין)(?=[^\u0590-\u05FF]|$)|\b(no|not|without|didn'?t)\b/i.test(line)) ||
        /מאפס|from\s+scratch/i.test(line),
    );
}

/**
 * The README says an AI tool wrote the code (a manual-review reason, spec 7c). AI help with other
 * things (drafting the texts, ideas) is allowed and not reported: the AI tool and the code must be in
 * the same sentence ("נעזרנו ב-ChatGPT לכתיבת הקוד", not cgroup57's "שימוש בסיוע כלי AI" for a draft).
 */
export function aiWroteCode(text: string): string | undefined {
  return text
    .split(/\n|(?<=[.!?;])\s/)
    .find(
      (sentence) =>
        /\bAI\b|ChatGPT|\bGPT|Claude|Gemini|Copilot|Cursor|בינה מלאכותית/i.test(sentence) &&
        /קוד|\bcode\b|HTML|CSS|תכנות|programming|בניית האתר|כתיבת האתר|built the site|wrote the site/i.test(sentence),
    )
    ?.trim();
}

/** The README's parts the exercise lists, each found by keywords in Hebrew or English. */
const SECTIONS: [string, RegExp][] = [
  ['תיאור הפרויקט', /תיאור|על\s+הפרויקט|אודות|מטרת|הפרויקט\s+(הוא|עוסק)|description|overview|about/i],
  ['סקירת דפים', /דפי\s|הדפים|דפים|עמודים|עמוד\s|סקירת|pages?\b|index\.html|גלרי|gallery/i],
  ['טכנולוגיות בשימוש', /טכנולוגי|technolog|\bHTML5?\b|\bCSS3?\b|flexbox|grid/i],
  ['תכונות נוספות', /תכונות|תוספות|פיצ'?רים|features?|אנימצי|animation|extras?|מעברים|transitions?/i],
];

export function missingSections(text: string): string[] {
  return SECTIONS.filter(([, re]) => !re.test(text)).map(([name]) => name);
}
