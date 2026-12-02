import fs from 'node:fs';
import path from 'node:path';
import { exercises } from '../exercises/registry';
import { applyEdits, loadEdits } from '../grader/edits';
import { gradeOf } from '../grader/grade';
import { groupsFile, manifestPath, manualDir, resultsDir, submissionsDir, workDir } from '../grader/paths';
import { manualFolderId } from '../grader/prepare';
import { findGroup } from '../grader/mail-parse';
import { studentRows, type StudentRow } from '../grader/output';
import { loadExerciseRoster, loadRoster, loadRosterFile, ROSTER_JSON, type Roster, type RosterStudent } from '../grader/roster';
import { membershipAt, rosterFromGroups, studentKey } from '../grader/roster-file';
import { exerciseOrder, loadSchedule } from '../grader/schedule';
import type { GroupRecord, StudentResult } from '../grader/types';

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
  // A grade run starts by writing the manifest of what it grades (results.json is also rewritten by every report rebuild).
  const graded = mtime(manifestPath(exercise));
  for (const folder of manualFolders(exercise)) {
    const dir = path.join(manual, folder);
    const zips = zipsIn(dir);
    if (!zips.length && fs.existsSync(path.join(dir, 'links.txt'))) {
      hints.push({ step: 'fetch', group: folder, reason: `הודבק links.txt ל-${folder}; רק הורדת המיילים מורידה את ה-zip` });
    }
    if (zips.some((z) => mtime(path.join(dir, z)) > graded)) {
      hints.push({ step: 'grade', group: folder, reason: `נוסף zip ידני ל-${folder} אחרי הבדיקה האחרונה` });
    }
  }
  const students = mtime(path.join(resultsDir(exercise), 'students.xlsx'));
  if (students && mtime(ROSTER_JSON) > students) hints.push({ step: 'report', reason: 'רשימת הקבוצות עודכנה אחרי הדוחות' });
  return hints;
}

export function readResults(exercise: string): StudentResult[] {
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

export interface GroupExercise {
  exercise: string;
  title: string;
  /** The group's students in this exercise (roster history and students graded apart applied). */
  members: RosterStudent[];
  /** The group's students in this exercise before group-members.json is applied: whom the "graded apart" fix can choose from. */
  baseMembers: RosterStudent[];
  /** The applied result (hand edits included). */
  result?: StudentResult;
  /** null: the submission has a result but no grade (not graded). */
  grade?: number | null;
  /** The group's record in .groups.json. */
  record?: GroupRecord;
  manual?: { zip?: string; links?: string };
  hasMail: boolean;
  /** URL of the graded copy, when there is one. */
  preview?: string;
  /** URL of the screenshot, when there is one. */
  screenshot?: string;
  /** group-members.json: the students who keep the group's submission. */
  keep?: string[];
  /** mail-groups.json addresses that point to this group. */
  senders: string[];
}

export interface GroupDetail {
  group: string;
  students: RosterStudent[];
  exercises: GroupExercise[];
}

const isStudentId = (text: string) => /^\d{8,9}$/.test(text);

/** A group name as `findGroup` writes it, or a student ID (a student graded apart is a group of their own). */
export const isGroupParam = (text: string) => findGroup(text) === text || isStudentId(text);

function newestZip(folder: string): string | undefined {
  return zipsIn(folder)
    .map((name) => ({ name, time: mtime(path.join(folder, name)) }))
    .sort((a, b) => b.time - a.time)[0]?.name;
}

function screenshotOf(exercise: string, id: string, result?: StudentResult): string | undefined {
  const dir = path.join(resultsDir(exercise), 'screenshots');
  let file = result?.screenshot && fs.existsSync(path.join(dir, result.screenshot)) ? result.screenshot : undefined;
  if (!file) {
    try {
      file = fs.readdirSync(dir).find((f) => f.startsWith(`${id}.`));
    } catch {
      /* no screenshots */
    }
  }
  return file && `/files/results/${encodeURIComponent(exercise)}/screenshots/${encodeURIComponent(file)}`;
}

/** The roster as the exercise has it before group-members.json is applied (roster.json's history; else groups.xlsx). */
export async function baseRoster(exercise: string): Promise<Roster | undefined> {
  const file = loadRosterFile();
  return file ? rosterFromGroups(membershipAt(file, exercise, exerciseOrder())) : loadRoster();
}

/** The group's students now: roster.json (else groups.xlsx); for a student ID, that student alone. */
async function currentStudents(group: string): Promise<RosterStudent[]> {
  const file = loadRosterFile();
  const groups = file ? file.groups.map((g) => [g.group, g.students] as const) : [...((await loadRoster())?.groups ?? [])];
  if (isStudentId(group)) return groups.flatMap(([, students]) => students).filter((s) => s.id === group);
  return [...(groups.find(([name]) => name === group)?.[1] ?? [])];
}

/** One group across every exercise: what came in, how it was graded and which fixes were made. */
export async function groupDetail(group: string): Promise<GroupDetail> {
  const exercisesOut: GroupExercise[] = [];
  for (const key of exerciseKeys()) {
    let members: RosterStudent[] = [];
    let baseMembers: RosterStudent[] = [];
    try {
      members = (await loadExerciseRoster(key, () => {}))?.groups.get(group) ?? [];
      baseMembers = (await baseRoster(key))?.groups.get(group) ?? [];
    } catch {
      /* unreadable roster or group-members.json: no members shown */
    }
    const result = readResults(key).find((r) => (r.group ?? r.id) === group);
    const record = readJson<Record<string, GroupRecord>>(groupsFile(key))?.[group];
    const folder = path.join(manualDir(key), group);
    const zip = newestZip(folder);
    let links: string | undefined;
    try {
      links = fs.readFileSync(path.join(folder, 'links.txt'), 'utf8');
    } catch {
      /* no links.txt */
    }
    const keep = readJson<Record<string, string[]>>(path.join(manualDir(key), 'group-members.json'))?.[group];
    const senders = Object.entries(readJson<Record<string, string>>(path.join(manualDir(key), 'mail-groups.json')) ?? {})
      .filter(([, g]) => g === group)
      .map(([address]) => address);
    exercisesOut.push({
      exercise: key,
      title: exercises[key]?.title ?? loadSchedule().find((e) => e.key === key)?.title ?? key,
      members,
      baseMembers,
      ...(result ? { result, grade: result.graded ? (gradeOf(result) ?? null) : null } : {}),
      ...(record ? { record } : {}),
      ...(zip || links !== undefined ? { manual: { ...(zip ? { zip } : {}), ...(links !== undefined ? { links } : {}) } } : {}),
      hasMail: fs.existsSync(path.join(submissionsDir(key), '.mail', `${group}.txt`)),
      ...(fs.existsSync(path.join(workDir(key), group)) ? { preview: `/preview/${encodeURIComponent(key)}/${encodeURIComponent(group)}/` } : {}),
      ...(screenshotOf(key, group, result) ? { screenshot: screenshotOf(key, group, result) } : {}),
      ...(Array.isArray(keep) ? { keep } : {}),
      senders,
    });
  }
  return { group, students: await currentStudents(group), exercises: exercisesOut };
}

export interface SubmissionRow {
  group: string;
  /** The mail record in .groups.json; none for a hand-added folder without a mail. */
  record?: GroupRecord;
  /** manual-submissions/<ex>/<group>/ exists. */
  manual: boolean;
}

/** One row per mail record, then the hand-added folders that have none. */
export function submissionRows(exercise: string): SubmissionRow[] {
  const records = readJson<Record<string, GroupRecord>>(groupsFile(exercise)) ?? {};
  const folders = new Set(manualFolders(exercise));
  const rows: SubmissionRow[] = Object.keys(records)
    .sort()
    .map((group) => ({ group, record: records[group], manual: folders.has(group) }));
  for (const group of [...folders].sort()) if (!(group in records)) rows.push({ group, manual: true });
  return rows;
}

export interface SemesterCell {
  grade: number | null;
  status: StudentRow['status'];
}

export interface SemesterRow {
  group: string;
  name: string;
  id: string;
  /** Exercise → the grade under that exercise's own membership; null when the exercise has no results (or the student was not in it). */
  cells: Record<string, SemesterCell | null>;
}

/** One row per current roster student; each exercise's cell is read from that exercise's own roster, so a moved student keeps the old group's grade. */
export async function semesterTable(): Promise<{ exercises: string[]; rows: SemesterRow[] }> {
  const keys = exerciseKeys();
  const file = loadRosterFile();
  const current = file ? file.groups.map((g) => [g.group, g.students] as const) : [...((await loadRoster())?.groups ?? [])];
  const rows: SemesterRow[] = current
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .flatMap(([group, students]) => students.map((s) => ({ group, name: s.name, id: s.id, cells: {} as SemesterRow['cells'] })));
  for (const key of keys) {
    let byKey: Map<string, SemesterCell> | undefined;
    try {
      const results = readResults(key);
      const roster = results.length ? await loadExerciseRoster(key, () => {}) : undefined;
      if (roster) {
        byKey = new Map();
        for (const r of studentRows(results, roster)) {
          const k = r.id || `name:${r.name}`;
          if (!byKey.has(k)) byKey.set(k, { grade: r.grade, status: r.status });
        }
      }
    } catch (error) {
      console.error(`semester column of ${key} failed:`, error); // one bad exercise leaves its column empty
    }
    for (const row of rows) row.cells[key] = byKey?.get(studentKey({ id: row.id, name: row.name, email: '' })) ?? null;
  }
  return { exercises: keys, rows };
}
