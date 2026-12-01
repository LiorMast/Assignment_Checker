import fs from 'node:fs';
import path from 'node:path';
import { exercises } from '../exercises/registry';
import { applyEdits, loadEdits } from '../grader/edits';
import { gradeOf } from '../grader/grade';
import { groupsFile, manualDir, resultsDir, submissionsDir } from '../grader/paths';
import { manualFolderId } from '../grader/prepare';
import { ROSTER_JSON } from '../grader/roster';
import { loadSchedule } from '../grader/schedule';
import type { StudentResult } from '../grader/types';

/** Why a step should be run again (Hebrew, shown on the exercise's card). */
export interface Hint {
  step: 'fetch' | 'grade' | 'report';
  group?: string;
  reason: string;
}

export interface ExerciseOverview {
  key: string;
  title: string;
  number: number;
  /** YYYY-MM-DD (Israel time). */
  publish: string;
  /** The last day to submit, YYYY-MM-DD. */
  due: string;
  /** false: the exercise has no rubric yet (not in the registry). */
  hasGrader: boolean;
  /** submissions/<ex>/.manual.json exists (the calibration step is offered). */
  hasManual: boolean;
  submitted: number;
  graded: number;
  /** Results that need the grader's eye and are not marked checked. */
  review: number;
  checked: number;
  next: 'fetch' | 'grade' | 'review' | 'publish' | 'none';
  hints: Hint[];
  /** Set (in Hebrew) when this exercise's data could not be read; the other fields are then empty. */
  error?: string;
}

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The schedule's exercises in order, then registry keys the schedule doesn't have. */
export function exerciseKeys(): string[] {
  let keys: string[] = [];
  try {
    keys = loadSchedule()
      .sort((a, b) => a.publish.getTime() - b.publish.getTime())
      .map((e) => e.key);
  } catch (error) {
    console.error('reading exercises/schedule.md failed:', error);
  }
  return [...keys, ...Object.keys(exercises).filter((k) => !keys.includes(k))];
}

const mtime = (file: string): number => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** Folders in manual-submissions/<ex>/ that hold a hand-added submission (cgroupNN or a student ID). */
function manualFolders(exercise: string): string[] {
  const dir = manualDir(exercise);
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && manualFolderId(e.name))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

const zipsIn = (folder: string): string[] => {
  try {
    return fs.readdirSync(folder).filter((f) => f.toLowerCase().endsWith('.zip'));
  } catch {
    return [];
  }
};

/** What should be run again, from file times (the table in the design's "Needs re-run" section). */
export function rerunHints(exercise: string): Hint[] {
  const hints: Hint[] = [];
  const groups = mtime(groupsFile(exercise));
  const manual = manualDir(exercise);
  if (groups) {
    for (const [name, label] of [
      ['mail-groups.json', 'תיקון שיוך מיילים לקבוצות'],
      ['group-members.json', 'שינוי חברי קבוצות'],
    ] as const) {
      if (mtime(path.join(manual, name)) > groups) hints.push({ step: 'fetch', reason: `${label} עודכן אחרי הורדת המיילים` });
    }
  }
  const results = mtime(path.join(resultsDir(exercise), 'results.json'));
  for (const folder of manualFolders(exercise)) {
    const dir = path.join(manual, folder);
    const zips = zipsIn(dir);
    if (!zips.length && fs.existsSync(path.join(dir, 'links.txt'))) {
      hints.push({ step: 'fetch', group: folder, reason: `הודבק links.txt ל-${folder}; רק הורדת המיילים מורידה את ה-zip` });
    }
    if (results && zips.some((z) => mtime(path.join(dir, z)) > results)) {
      hints.push({ step: 'grade', group: folder, reason: `נוסף zip ידני ל-${folder} אחרי הבדיקה האחרונה` });
    }
  }
  const students = mtime(path.join(resultsDir(exercise), 'students.xlsx'));
  if (students && mtime(ROSTER_JSON) > students) hints.push({ step: 'report', reason: 'רשימת הקבוצות עודכנה אחרי הדוחות' });
  return hints;
}

function readResults(exercise: string): StudentResult[] {
  const results = readJson<StudentResult[]>(path.join(resultsDir(exercise), 'results.json'));
  if (!Array.isArray(results)) return [];
  // A damaged row (null, no id) is dropped; missing lists count as empty.
  const sound = results
    .filter((r): r is StudentResult => !!r && typeof r === 'object' && typeof r.id === 'string')
    .map((r) => ({ ...r, flags: Array.isArray(r.flags) ? r.flags : [], review: Array.isArray(r.review) ? r.review : [], graded: r.graded === true }));
  return withEdits(exercise, sound);
}

function withEdits(exercise: string, results: StudentResult[]): StudentResult[] {
  const info = exercises[exercise];
  if (!info) return results;
  try {
    return applyEdits(results, info.comments, loadEdits(exercise)).results;
  } catch {
    return results; // unreadable edits: the counts come from the automatic results
  }
}

function exerciseOverviewUnsafe(key: string): ExerciseOverview {
  const entry = loadSchedule().find((e) => e.key === key);
  const info = exercises[key];
  const records = readJson<Record<string, unknown>>(groupsFile(key)) ?? {};
  const submittedIds = new Set([...Object.keys(records), ...manualFolders(key)]);
  const results = readResults(key);
  const graded = results.filter((r) => r.graded && gradeOf(r) !== undefined).length;
  const checked = results.filter((r) => r.checked).length;
  const review = results.filter((r) => !r.checked && (!r.graded || r.review.length > 0)).length;
  const hasGrader = !!info;
  let next: ExerciseOverview['next'];
  const hasResult = (id: string) => results.some((r) => (r.group ?? r.id) === id);
  if (!submittedIds.size && !results.length) next = 'fetch';
  else if (hasGrader && (!results.length || [...submittedIds].some((id) => !hasResult(id)))) next = 'grade';
  else if (review > 0) next = 'review';
  else if (results.length) next = 'publish';
  else next = 'none';
  const dueDay = entry ? day.format(new Date(entry.due.getTime() - 60_000)) : '';
  return {
    key,
    title: info?.title ?? entry?.title ?? key,
    number: entry?.number ?? (Number.parseInt(key.replace(/^ex/, ''), 10) || 0),
    publish: entry ? day.format(entry.publish) : '',
    due: dueDay,
    hasGrader,
    hasManual: fs.existsSync(path.join(submissionsDir(key), '.manual.json')),
    submitted: submittedIds.size,
    graded,
    review,
    checked,
    next,
    hints: rerunHints(key),
  };
}

/** One exercise's overview; a failure becomes a card with an error instead of breaking the page. */
export function exerciseOverview(key: string): ExerciseOverview {
  try {
    return exerciseOverviewUnsafe(key);
  } catch (error) {
    console.error(`overview of ${key} failed:`, error);
    return {
      key,
      title: exercises[key]?.title ?? key,
      number: Number.parseInt(key.replace(/^ex/, ''), 10) || 0,
      publish: '',
      due: '',
      hasGrader: !!exercises[key],
      hasManual: false,
      submitted: 0,
      graded: 0,
      review: 0,
      checked: 0,
      next: 'none',
      hints: [],
      error: 'לא ניתן לקרוא את נתוני התרגיל',
    };
  }
}

export const overview = (): ExerciseOverview[] => exerciseKeys().map(exerciseOverview);
