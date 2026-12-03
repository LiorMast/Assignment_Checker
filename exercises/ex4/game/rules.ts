/**
 * The lotto game's rules and the pure parsing the game driver needs (no browser): prizes, what the
 * money should be, amounts and runs of numbers in page text, and a line diff.
 */

export const START_MONEY = 1000;
export const TICKET_PRICE = 300;

export interface Picks {
  six: number[];
  strong: number[];
}

export interface Draw {
  six: number[];
  strong?: number;
}

/**
 * The prizes the exercise allows for a ticket: 6 + strong = 1000, 6 = 600, 4 + strong = 400,
 * anything else 0. Five numbers and the strong is ambiguous in the document ("four numbers and the
 * strong"), so both 400 and 0 are accepted.
 */
export function prizesFor(hits: number, strongHit: boolean): number[] {
  if (hits === 6) return [strongHit ? 1000 : 600];
  if (hits === 5 && strongHit) return [400, 0];
  if (hits === 4 && strongHit) return [400];
  return [0];
}

export function hitsOf(picks: Picks, draw: Draw): { hits: number; strongHit: boolean } {
  const drawn = new Set(draw.six);
  return { hits: new Set(picks.six.filter((n) => drawn.has(n))).size, strongHit: draw.strong !== undefined && picks.strong.includes(draw.strong) };
}

export type MoneyVerdict =
  /** As the exercise asks: money − 300 + prize. */
  | 'ok'
  /** The money was set to the prize instead of adding it. */
  | 'set'
  /** The prize was added but the ticket was not paid for. */
  | 'no-cost'
  /** No prize was given (only the ticket was paid for). */
  | 'no-prize'
  | 'wrong'
  /** The money could not be read. */
  | 'unknown';

/** Compares the money after one ticket with what the exercise asks for. */
export function diagnoseMoney(before: number, observed: number | undefined, prizes: number[]): MoneyVerdict {
  if (observed === undefined) return 'unknown';
  if (prizes.some((p) => observed === before - TICKET_PRICE + p)) return 'ok';
  const prize = Math.max(...prizes);
  if (prize > 0 && observed === prize) return 'set';
  if (prize > 0 && observed === before + prize) return 'no-cost';
  if (prize > 0 && observed === before - TICKET_PRICE) return 'no-prize';
  return 'wrong';
}

/** Whole numbers in a text, with or without thousands separators: "₪1,700", "1700 ש\"ח", "-200". */
export function parseAmounts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?<![\d.,])(-?)(\d{1,3}(?:,\d{3})+|\d+)(?![\d]|[.,]\d)/g)) {
    const value = Number(m[2].replace(/,/g, ''));
    if (Number.isFinite(value)) out.push(m[1] ? -value : value);
  }
  return out;
}

/**
 * Maximal runs of numbers separated only by spaces, line breaks or punctuation (no letters): the
 * balls of a draw ("5\n12\n19"), a list ("5, 12, 19, 23, 30, 36") or a line ("5 - 12 - 19").
 * Words and amounts (3 digits or more, e.g. the money) end a run.
 */
export function extractRuns(text: string): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  // Tokens: numbers, or anything with a letter (which ends a run). Separators between numbers are ignored.
  for (const m of text.matchAll(/\d+|[\p{L}]+/gu)) {
    if (/^\d+$/.test(m[0]) && m[0].length <= 2) run.push(Number(m[0]));
    else if (m[0] === 'ו' || m[0] === 'and') continue; // "5, 12 ו-36"
    else {
      if (run.length) runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

/** Longer runs of numbers are the board (1..37), not a result. */
export const MAX_RUN = 30;

const sameSet = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((n, i) => n === [...b].sort((x, y) => x - y)[i]);
const distinctInRange = (xs: number[], max: number) => new Set(xs).size === xs.length && xs.every((n) => n >= 1 && n <= max);

/**
 * Draws that a text could be showing: windows of 6 different numbers 1..37 inside runs of 6–30
 * numbers (a run of 7 may be the six and the strong), other than the player's own picks. Longer runs
 * (the board itself, 1..37) are not results.
 */
export function drawCandidates(text: string, picks?: number[][]): Draw[] {
  const out: Draw[] = [];
  const add = (d: Draw) => {
    if (picks?.some((p) => sameSet(p, d.six))) return;
    if (!out.some((o) => sameSet(o.six, d.six) && o.strong === d.strong)) out.push(d);
  };
  for (const run of extractRuns(text)) {
    if (run.length < 6 || run.length > MAX_RUN) continue;
    // Exactly seven: the six and the strong.
    if (run.length === 7 && distinctInRange(run.slice(0, 6), 37) && run[6] >= 1 && run[6] <= 7) {
      add({ six: run.slice(0, 6), strong: run[6] });
      continue;
    }
    for (let i = 0; i + 6 <= run.length; i++) {
      const six = run.slice(i, i + 6);
      if (distinctInRange(six, 37)) add({ six });
    }
  }
  return out;
}

/** A window of 6 numbers inside a run of a text. */
export interface Window {
  run: number[];
  at: number;
  six: number[];
}

/** The 6-windows of a text's runs (not the board's long run) that `match` accepts. */
export function windowsOf(text: string, match: (six: number[]) => boolean): Window[] {
  const out: Window[] = [];
  for (const run of extractRuns(text)) {
    if (run.length < 6 || run.length > MAX_RUN) continue;
    for (let at = 0; at + 6 <= run.length; at++) {
      const six = run.slice(at, at + 6);
      if (match(six)) out.push({ run, at, six });
    }
  }
  return out;
}

/** Where a page shows the drawn strong number, relative to the drawn six. */
export type StrongAt = 'after' | 'label' | 'before';
export const STRONG_LABEL = /(?:חזק|strong|power|bonus|בונוס)\D{0,25}?(\d{1,2})(?!\d)/gi;

/** Numbers that could be the drawn strong: right after / before the six in their run, or after a "strong" label. */
export function strongAround(text: string, windows: Window[]): Record<StrongAt, number[]> {
  const after = new Set<number>();
  const before = new Set<number>();
  for (const w of windows) {
    if (w.at + 6 < w.run.length) after.add(w.run[w.at + 6]);
    if (w.at > 0) before.add(w.run[w.at - 1]);
  }
  const label = new Set<number>();
  for (const m of text.matchAll(STRONG_LABEL)) label.add(Number(m[1]));
  return { after: [...after], before: [...before], label: [...label] };
}

/**
 * The drawn strong from two probes with different picks: a 1..7 number found at the same place in
 * both (the player's own strong differs between them, so it drops out).
 */
export function commonStrong(a: Record<StrongAt, number[]>, b: Record<StrongAt, number[]>): { strong: number; at: StrongAt } | undefined {
  const valid = (xs: number[]) => xs.filter((n) => n >= 1 && n <= 7);
  for (const at of ['after', 'label', 'before'] as const) {
    const common = valid(a[at]).filter((n) => b[at].includes(n));
    if (common.length === 1) return { strong: common[0], at };
  }
  return undefined;
}

/**
 * The range test's draw: Math.random returns HI (or LO), then the centres of the buckets of 6, 11,
 * 17, 23 and 30, then HI (or LO) again. Whatever the formula (floor·37+1, ceil, round·36+1, ·38…) the
 * five centres come out within 1 of those numbers, far from both ends and from the probe ticket's
 * numbers; the sixth number is what HI (LO) gave.
 */
export const RANGE_MIDDLES = [6, 11, 17, 23, 30];
export const RANGE_HI = 1 - 1e-7;
export const RANGE_LO = 1e-7;
export const rangeScript = (edge: number) => [edge, ...RANGE_MIDDLES.map((k) => (k - 0.5) / 37), edge];

/** The number that is not one of the five centres, in a window that has the other five (each within 1). */
export function rangeExtra(six: number[]): number | undefined {
  if (new Set(six).size !== 6 || six.some((n) => n > 99)) return undefined;
  const left = [...six];
  for (const m of RANGE_MIDDLES) {
    let best = -1;
    for (let i = 0; i < left.length; i++) if (Math.abs(left[i] - m) <= 1 && (best < 0 || Math.abs(left[i] - m) < Math.abs(left[best] - m))) best = i;
    if (best < 0) return undefined;
    left.splice(best, 1);
  }
  return left[0];
}

export type RangeProblem = 'out' | 'no-top' | undefined;
/** HI must give 37 (strong 7), LO must give 1; 0 / 38+ is out of range, 36 (strong 6) for HI means 37 (7) is never drawn. */
export function rangeVerdict(edge: 'hi' | 'lo', value: number, max: 37 | 7): RangeProblem {
  if (value < 1 || value > max) return 'out';
  if (edge === 'hi' && value === max - 1) return 'no-top';
  return undefined;
}

export const sameDraw = (a: Draw, b: Draw) => sameSet(a.six, b.six) && (a.strong === undefined || b.strong === undefined || a.strong === b.strong);
export { sameSet };

/** The lines of `after` that are not in `before` (longest common subsequence), in order. */
export function insertedLines(before: string[], after: string[]): string[] {
  const n = before.length;
  const m = after.length;
  // Keep the table small for long pages: trim the common head and tail first.
  let head = 0;
  while (head < n && head < m && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < n - head && tail < m - head && before[n - 1 - tail] === after[m - 1 - tail]) tail++;
  const a = before.slice(head, n - tail);
  const b = after.slice(head, m - tail);
  if (!a.length) return b;
  if (!b.length) return [];
  const rows = a.length + 1;
  const cols = b.length + 1;
  const lcs = new Uint16Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * cols + j] = a[i] === b[j] ? lcs[(i + 1) * cols + j + 1] + 1 : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
    }
  }
  const inserted: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) i++;
    else inserted.push(b[j++]);
  }
  while (j < b.length) inserted.push(b[j++]);
  return inserted;
}

/** Words that say a ticket lost (the outcome indication), for pages without a win to compare with. */
export const LOSS_WORDS = /לא\s*זכית|לא\s*זכיתם|הפסד|הפסדת|לא\s*הצלח|נכשל|כישלון|אין\s*זכי|לא\s*ניחשת|בפעם\s*הבאה|לצערנו|לא\s*היה\s*לך\s*מזל|מזל\s*בפעם|נסה\s*שוב|נסו\s*שוב|lose|lost|no\s*win|try\s*again/i;
/** Words of a game-over or out-of-money message. */
export const END_WORDS = /הסתיי?ם|נגמר|סיום|סוף\s*המשחק|אין\s*(?:לך|לכם|מספיק)|לא\s*נשאר|אין\s*מספיק|מספיק\s*כסף|יתרה\s*לא|game\s*over|finished|ended/i;

/** Text without digits and spaces, to compare two outcome messages ("זכית ב-400" vs "זכית ב-1000"). */
export const withoutDigits = (lines: string[]) => lines.join('\n').replace(/[\d\s.,:₪$-]+/g, ' ').trim();
