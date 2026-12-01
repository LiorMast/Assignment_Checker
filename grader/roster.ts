import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import fs from 'node:fs';
import path from 'node:path';
import { findGroup } from './mail-parse';
import { writeFileAtomic } from './files';
import { DATA_ROOT, manualDir, ROOT } from './paths';
import { membershipAt, rosterFileProblem, rosterFromGroups, type RosterFile } from './roster-file';
import { exerciseOrder } from './schedule';

/**
 * The course roster, groups.xlsx (edited every semester; student data, git-ignored): one row per
 * group with up to three students (name, ID, email). It decides which students a group's grade
 * goes to, and helps tell which group a mail or zip belongs to. The group password column is
 * never read.
 */
export const ROSTER_FILE = path.join(DATA_ROOT, 'groups.xlsx');

/** The roster the app owns (git-ignored): groups plus the moves that changed membership. Read instead of groups.xlsx when it exists. */
export const ROSTER_JSON = path.join(DATA_ROOT, 'roster.json');

/** Which roster file the pipeline reads: roster.json when it exists, else groups.xlsx, else none. */
export function rosterSource(): 'roster.json' | 'groups.xlsx' | undefined {
  return fs.existsSync(ROSTER_JSON) ? 'roster.json' : fs.existsSync(ROSTER_FILE) ? 'groups.xlsx' : undefined;
}

/** Reads roster.json (validated); undefined when it doesn't exist. Throws an English message naming the file when it is unreadable or invalid. */
export function loadRosterFile(): RosterFile | undefined {
  if (!fs.existsSync(ROSTER_JSON)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(ROSTER_JSON, 'utf8'));
  } catch (error) {
    throw new Error(`roster.json: not valid JSON (${(error as Error).message})`);
  }
  const problem = rosterFileProblem(data, exerciseOrder());
  if (problem) throw new Error(`roster.json: ${problem}`);
  return data as RosterFile;
}

/** Validates and writes roster.json atomically (2-space JSON). */
export function saveRosterFile(file: RosterFile): void {
  const problem = rosterFileProblem(file, exerciseOrder());
  if (problem) throw new Error(`roster.json: ${problem}`);
  writeFileAtomic(ROSTER_JSON, JSON.stringify(file, null, 2) + '\n');
}

export interface RosterStudent {
  name: string;
  id: string;
  /** Lower case. */
  email: string;
}

export interface Roster {
  /** cgroupNN → its students (groups without students are left out). */
  groups: Map<string, RosterStudent[]>;
  /** Student ID → group. */
  byId: Map<string, string>;
  /** Email (lower case) → group. */
  byEmail: Map<string, string>;
  /**
   * Students graded apart from their roster group in one exercise (`applyGroupMembers`): student ID →
   * the roster group. Such a student is a group of their own in `groups`, keyed by the student ID.
   */
  splitFrom?: Map<string, string>;
}

/** manual-submissions/<exercise>/group-members.json: { "cgroupNN": ["student ID", ...] }. */
export const groupMembersFile = (exercise: string) => path.join(manualDir(exercise), 'group-members.json');

/**
 * The roster as it stands for one exercise: roster.json's membership at that exercise (else groups.xlsx), with manual-submissions/<exercise>/group-members.json
 * applied (a group whose students were allowed to submit apart for this exercise only).
 */
export async function loadExerciseRoster(exercise: string, warn: (message: string) => void = console.warn): Promise<Roster | undefined> {
  const rosterFile = loadRosterFile();
  const roster = rosterFile ? rosterFromGroups(membershipAt(rosterFile, exercise, exerciseOrder())) : await loadRoster();
  const file = groupMembersFile(exercise);
  if (!roster || !fs.existsSync(file)) return roster;
  const members = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string[]>;
  return applyGroupMembers(roster, members, (m) => warn(`${path.relative(ROOT, file)}: ${m}`));
}

/**
 * For each group in `members`, keeps only the listed students (IDs) in the group. Every roster
 * student left out becomes a group of their own, keyed by their student ID: their submission is the
 * one named by that ID (a mail from them, or manual-submissions/<exercise>/<ID>/*.zip), and their
 * row in students.xlsx gets its grade (none submitted: 0). Pure; the roster passed in is not changed.
 */
export function applyGroupMembers(roster: Roster, members: Record<string, string[]>, warn: (message: string) => void = () => {}): Roster {
  const result: Roster = { groups: new Map(roster.groups), byId: new Map(roster.byId), byEmail: new Map(roster.byEmail), splitFrom: new Map(roster.splitFrom) };
  for (const [key, ids] of Object.entries(members)) {
    const group = findGroup(key);
    const students = group && roster.groups.get(group);
    if (!students) {
      warn(`"${key}" is not a group in the roster, ignored`);
      continue;
    }
    const keep = new Set(ids.map((id) => String(id).replace(/\D/g, '')));
    for (const id of keep) if (!students.some((s) => s.id === id)) warn(`${id} is not a student of ${group}, ignored`);
    result.groups.set(group, students.filter((s) => keep.has(s.id)));
    for (const s of students.filter((s) => !keep.has(s.id) && s.id)) {
      result.groups.set(s.id, [s]);
      result.byId.set(s.id, s.id);
      if (s.email) result.byEmail.set(s.email, s.id);
      result.splitFrom!.set(s.id, group);
    }
  }
  return result;
}

/** Reads the roster: the given xlsx; without one, roster.json when it exists, else groups.xlsx. Undefined when the file doesn't exist. */
export async function loadRoster(file?: string): Promise<Roster | undefined> {
  if (file === undefined) {
    const rosterFile = loadRosterFile();
    if (rosterFile) return rosterFromGroups(rosterFile.groups);
    file = ROSTER_FILE;
  }
  if (!fs.existsSync(file)) return undefined;
  // ExcelJS can't parse some table filters Excel writes (e.g. a color filter): drop the tables' autoFilter.
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  for (const name of Object.keys(zip.files).filter((n) => /^xl\/tables\/[^/]+\.xml$/i.test(n))) {
    const xml = await zip.file(name)!.async('string');
    zip.file(name, xml.replace(/<autoFilter\b[^>]*\/>|<autoFilter\b[\s\S]*?<\/autoFilter>/g, ''));
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await zip.generateAsync({ type: 'nodebuffer' })) as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return rosterFromRows([]);
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) cells.push(row.getCell(c).text.trim());
    rows.push(cells);
  });
  return rosterFromRows(rows);
}

/**
 * Builds the roster from the sheet's rows (the first row holds the headers). Columns are found by
 * their headers: "שם קבוצה", and "שם / ת.ז. / איימל סטודנט N" for each student N.
 */
export function rosterFromRows(rows: string[][]): Roster {
  const roster: Roster = { groups: new Map(), byId: new Map(), byEmail: new Map() };
  const headerAt = rows.findIndex((r) => r.some((h) => /שם\s*(ה)?קבוצה/.test(h)));
  if (headerAt < 0) return roster;
  const headers = rows[headerAt];
  const groupCol = headers.findIndex((h) => /שם\s*(ה)?קבוצה/.test(h));
  const studentCols = new Map<number, { name?: number; id?: number; email?: number }>();
  headers.forEach((h, col) => {
    const n = Number(h.match(/סטודנט\s*(\d+)/)?.[1]);
    if (!n) return;
    const entry = studentCols.get(n) ?? {};
    if (/ת\.?\s*ז/.test(h) || /\bid\b/i.test(h)) entry.id = col;
    else if (/מייל|אימייל|איימל|e-?mail/i.test(h)) entry.email = col;
    else if (/^שם/.test(h)) entry.name = col;
    studentCols.set(n, entry);
  });

  for (const row of rows.slice(headerAt + 1)) {
    const group = findGroup(row[groupCol] ?? '');
    if (!group) continue;
    const students: RosterStudent[] = [];
    for (const [, cols] of [...studentCols].sort(([a], [b]) => a - b)) {
      const id = (cols.id === undefined ? '' : row[cols.id] ?? '').replace(/\D/g, '');
      const name = cols.name === undefined ? '' : (row[cols.name] ?? '');
      const email = (cols.email === undefined ? '' : (row[cols.email] ?? '')).toLowerCase();
      if (!id && !name) continue;
      students.push({ name, id, email });
      if (id) roster.byId.set(id, group);
      if (email) roster.byEmail.set(email, group);
    }
    if (students.length) roster.groups.set(group, students);
  }
  return roster;
}
