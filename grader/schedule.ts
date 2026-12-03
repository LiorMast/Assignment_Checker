import fs from 'node:fs';
import path from 'node:path';
import { parseDeadline, parseIsraelTime } from './mail-parse';
import { ROOT } from './paths';
import { scheduleRows } from './schedule-text';

/** One row of exercises/schedule.md. */
export interface ScheduleEntry {
  /** ex1, ex5a, ... */
  key: string;
  /** The number used in the mails (tar5 for both ex5a and ex5b). */
  number: number;
  title: string;
  /** Publish day, 00:00 Israel time. */
  publish: Date;
  /** Mails from this moment on are late: the day after the due date, 00:00 Israel time. */
  due: Date;
}

/** exercises/schedule.md; GRADER_SCHEDULE_FILE (tests only) points at a copy the control panel's tests may change. */
export const SCHEDULE_FILE = process.env.GRADER_SCHEDULE_FILE ? path.resolve(process.env.GRADER_SCHEDULE_FILE) : path.join(ROOT, 'exercises', 'schedule.md');

export const exerciseNumber = (key: string) => Number.parseInt(key.replace(/^ex/i, ''), 10);

/** Rows of the Markdown table whose second column is an exercise key. */
export function loadSchedule(file = SCHEDULE_FILE): ScheduleEntry[] {
  if (!fs.existsSync(file)) return [];
  return scheduleRows(fs.readFileSync(file, 'utf8')).map((r) => ({
    key: r.key,
    number: exerciseNumber(r.key),
    title: r.title,
    publish: parseIsraelTime(`${r.publish} 00:00`),
    due: parseDeadline(r.due),
  }));
}

/**
 * The exercise key a mail belongs to: among the entries with this number, the one published most
 * recently before the mail (so ex5b takes number-5 mails from its publish date on).
 */
export function exerciseKeyFor(schedule: ScheduleEntry[], number: number, date: Date): string {
  const parts = schedule.filter((e) => e.number === number).sort((a, b) => a.publish.getTime() - b.publish.getTime());
  if (!parts.length) return `ex${number}`;
  return (parts.filter((e) => e.publish <= date).pop() ?? parts[0]).key;
}

/**
 * The exercise a mail belongs to, from the number it claims (tarN in the subject) and its date.
 * The claimed number is used when that exercise was already published at the mail's date (this
 * covers late mails and the overlap day between exercises); otherwise the date decides: the
 * latest exercise published by then. Without a schedule row before the date, the claim is used.
 */
export function resolveExercise(
  schedule: ScheduleEntry[],
  hint: number | undefined,
  date: Date,
): { key?: string; number?: number; conflict: boolean } {
  const published = schedule.filter((e) => e.publish <= date).sort((a, b) => a.publish.getTime() - b.publish.getTime());
  const hintPlausible = hint !== undefined && published.some((e) => e.number === hint);
  const number = hintPlausible || !published.length ? hint : published[published.length - 1].number;
  if (number === undefined) return { conflict: false };
  return { key: exerciseKeyFor(schedule, number, date), number, conflict: hint !== undefined && hint !== number };
}

/** The schedule's exercise keys, oldest publish date first. */
export function exerciseOrder(file = SCHEDULE_FILE): string[] {
  return loadSchedule(file)
    .sort((a, b) => a.publish.getTime() - b.publish.getTime())
    .map((e) => e.key);
}
