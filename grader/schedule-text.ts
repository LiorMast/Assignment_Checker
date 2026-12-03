/**
 * The table of exercises/schedule.md as text: reading its rows, checking a new table (added,
 * edited and removed exercises) and writing it back into the file. Pure (no `node:` imports), so the
 * control panel's page checks with the same code as the server.
 */
import { parseDeadline, parseIsraelTime } from './mail-parse';

/** One row of the schedule table, the dates as written in the file. */
export interface ScheduleRow {
  /** ex1, ex5a, ... (lower case) */
  key: string;
  title: string;
  /** YYYY-MM-DD: the publish day (from 00:00 Israel time). */
  publish: string;
  /** YYYY-MM-DD (the whole day counts) or "YYYY-MM-DD HH:mm" (that minute still counts). */
  due: string;
}

/** Exercises that already have something attached (a grader, data, roster moves), with the reason in Hebrew. */
export type InUse = Record<string, string>;

export const EXERCISE_KEY = /^ex\d+[a-z]?$/i;

/** The table cells of a line (`| a | b |` → ['a', 'b']); a line that isn't a table row gives []. */
const cellsOf = (line: string) => line.replace(/\r$/, '').split('|').slice(1, -1).map((c) => c.trim());

const isExerciseLine = (cells: string[]) => cells.length >= 4 && EXERCISE_KEY.test(cells[1]);

/** Rows of the Markdown table whose second column is an exercise key, in file order. */
export function scheduleRows(text: string): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (const line of text.split('\n')) {
    const cells = cellsOf(line);
    if (!isExerciseLine(cells)) continue;
    const [title, key, publish, due] = cells;
    rows.push({ key: key.toLowerCase(), title, publish, due });
  }
  return rows;
}

/** A real calendar day as YYYY-MM-DD (2026-02-30 is not). */
export function isDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return !!m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === text;
}

/** A due date: a day, or a day and a time ("2026-11-04 18:00"). */
export function isDue(text: string): boolean {
  const m = /^(\S+)(?: (\d{2}):(\d{2}))?$/.exec(text);
  return !!m && isDay(m[1]) && (m[2] === undefined || (+m[2] < 24 && +m[3] < 60));
}

/** The row as it is stored: key in lower case, spaces trimmed and collapsed. */
export function normalizeRow(r: ScheduleRow): ScheduleRow {
  const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
  return { key: clean(r.key).toLowerCase(), title: clean(r.title), publish: clean(r.publish), due: clean(r.due) };
}

/** What is wrong with one row, in Hebrew, or undefined. `name` names the row in the message. */
function rowProblem(r: ScheduleRow): string | undefined {
  const name = r.key || r.title || 'תרגיל חדש';
  if (!EXERCISE_KEY.test(r.key) || Number.parseInt(r.key.slice(2), 10) < 1) return `${name}: המפתח צריך להיות ex ומספר, ואפשר גם אות לחלק (ex6, ex5b)`;
  if (!r.title) return `${r.key}: חסר שם לתרגיל`;
  if (/[|\\]/.test(r.title)) return `${r.key}: השם לא יכול להכיל | או \\`;
  if (!isDay(r.publish)) return `${r.key}: תאריך הפרסום "${r.publish}" אינו תאריך תקין`;
  if (!isDue(r.due)) return `${r.key}: מועד ההגשה "${r.due}" אינו תקין (YYYY-MM-DD, ואפשר גם שעה HH:mm)`;
  if (parseDeadline(r.due) <= parseIsraelTime(`${r.publish} 00:00`)) return `${r.key}: מועד ההגשה לפני תאריך הפרסום`;
  return undefined;
}

/**
 * The table to write when the grader asks for `next` instead of `old`: the rows sorted by publish
 * date, or the problem (in Hebrew). Each row must be valid, keys unique and publish days distinct
 * (the exercises' order comes from them). An exercise in `inUse` may not be removed (nor its key
 * changed, which is the same thing here), and those exercises keep their order among themselves:
 * the roster's history and "the previous exercise" depend on it. Other exercises may move freely.
 */
export function planSchedule(old: ScheduleRow[], next: ScheduleRow[], inUse: InUse = {}): { rows: ScheduleRow[] } | { problem: string } {
  const rows = next.map(normalizeRow);
  for (const r of rows) {
    const problem = rowProblem(r);
    if (problem) return { problem };
  }
  const keys = new Set<string>();
  for (const r of rows) {
    if (keys.has(r.key)) return { problem: `המפתח ${r.key} מופיע פעמיים` };
    keys.add(r.key);
  }
  for (const r of old) {
    if (inUse[r.key] && !keys.has(r.key)) return { problem: `אי אפשר למחוק את ${r.key} או לשנות את המפתח שלו: ${inUse[r.key]}` };
  }
  const sorted = [...rows].sort((a, b) => (a.publish < b.publish ? -1 : a.publish > b.publish ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].publish === sorted[i - 1].publish) return { problem: `${sorted[i - 1].key} ו-${sorted[i].key} מתפרסמים באותו יום: לכל תרגיל יום פרסום משלו` };
  }
  const position = new Map(sorted.map((r, i) => [r.key, i]));
  const used = old.filter((r) => inUse[r.key]).map((r) => r.key);
  for (let i = 1; i < used.length; i++) {
    if (position.get(used[i - 1])! > position.get(used[i])!) return { problem: `${used[i - 1]} צריך להתפרסם לפני ${used[i]}: סדר התרגילים שכבר בשימוש נשאר כמו שהוא` };
  }
  return { rows: sorted };
}

const tableLine = (cells: string[]) => `| ${cells.join(' | ')} |`;

/**
 * The file's text with its exercise rows replaced by `rows` (in this order). A row that didn't change
 * keeps its line as it was, a changed one keeps its extra columns; the text around the table and the
 * line endings are kept. A file without exercise rows gets them after its table's header, or a new
 * table at the end.
 */
export function writeScheduleText(text: string, rows: ScheduleRow[]): string {
  const eol = text.includes('\r\n') ? '\r' : '';
  const lines = text.split('\n');
  const oldLines = new Map<string, { line: string; cells: string[] }>();
  const at: number[] = [];
  lines.forEach((line, i) => {
    const cells = cellsOf(line);
    if (!isExerciseLine(cells)) return;
    at.push(i);
    oldLines.set(cells[1].toLowerCase(), { line, cells });
  });
  const rendered = rows.map((r) => {
    const old = oldLines.get(r.key);
    if (!old) return tableLine([r.title, r.key, r.publish, r.due]) + eol;
    const [title, key, publish, due, ...extra] = old.cells;
    if (title === r.title && key.toLowerCase() === r.key && publish === r.publish && due === r.due) return old.line;
    return tableLine([r.title, r.key, r.publish, r.due, ...extra]) + eol;
  });
  if (at.length) {
    // Other lines between the exercise rows (unusual) stay, after the rows.
    const between = lines.slice(at[0], at.at(-1)! + 1).filter((_, i) => !at.includes(at[0] + i));
    lines.splice(at[0], at.at(-1)! - at[0] + 1, ...rendered, ...between);
    return lines.join('\n');
  }
  const separator = lines.findIndex((line) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line.replace(/\r$/, '')));
  if (separator >= 0) {
    lines.splice(separator + 1, 0, ...rendered);
    return lines.join('\n');
  }
  const table = [tableLine(['תרגיל', 'מפתח', 'פרסום (בבוקר)', 'הגשה (בחצות)']) + eol, '|---|---|---|---|' + eol, ...rendered];
  const body = text.replace(/\s*$/, '');
  return `${body}${body ? `${eol}\n${eol}\n` : ''}${table.join('\n')}${eol}\n`;
}

/** The moment a mail becomes late, as Israel-time text "06.11.2026 00:00" (for showing the cut-off). */
export function lateFromText(due: string): string {
  if (!isDue(due)) return '';
  const [day, time = ''] = due.split(' ');
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  // A day alone: from 00:00 of the next day; with a time: from the next minute.
  const at = new Date(time ? Date.UTC(y, m - 1, d, h, mi + 1) : Date.UTC(y, m - 1, d + 1));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getUTCDate())}.${pad(at.getUTCMonth() + 1)}.${at.getUTCFullYear()} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
}

/** Dates for a new exercise after `last`: published on its due day (or the day after its publish day), due two weeks later. */
export function nextExerciseDates(last: ScheduleRow | undefined, today: string): Pick<ScheduleRow, 'publish' | 'due'> {
  const shift = (day: string, days: number) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  };
  const lastDue = last && isDue(last.due) ? last.due.split(' ')[0] : undefined;
  let publish = lastDue ?? today;
  if (last && isDay(last.publish) && publish <= last.publish) publish = shift(last.publish, 1);
  return { publish, due: shift(publish, 13) };
}
