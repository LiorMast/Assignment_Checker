import ExcelJS from 'exceljs';
import type { ExerciseInfo } from '../exercises/registry';
import { applyEdits, editsProblem, type GradeEdits } from './apply-edits';
import type { Comment } from './comments';
import { gradeOf } from './grade';
import type { StudentResult } from './types';

/** Server-only: reads grades.xlsx after it was edited in Excel and turns the differences into hand edits. */

/**
 * Name of the hidden sheet in grades.xlsx: rows of [key, JSON chunk] (the chunks of one key joined in order) with
 * the data the visible sheets were written from: `meta`, `comments` (the exercise's table, before the edits),
 * `edits` and `result:<group or id>` (each automatic result). Written by this code and by the old grades-viewer page.
 */
export const DATA_SHEET = 'grader-data';

export interface ExcelGroupChange {
  name: string;
  removed: number[];
  added: number[];
  grade?: number;
}

export interface ExcelCommentChange {
  no: number;
  text?: string;
  points?: number;
}

export interface ExcelChanges {
  groups: ExcelGroupChange[];
  comments: ExcelCommentChange[];
  /** Hebrew, shown to the grader. */
  warnings: string[];
}

interface SheetRow {
  numbers: number[];
  grade: number | undefined;
}

/** A cell's plain value (rich text, formula results and hyperlinks reduced to text/number). */
function cellValue(cell: ExcelJS.Cell): string | number | undefined {
  let v = cell.value as unknown;
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'object') {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown };
    if (o.richText) v = o.richText.map((t) => t.text).join('');
    else if ('result' in o) v = o.result;
    else if (o.text !== undefined) v = o.text;
    else return undefined;
  }
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return v;
  return undefined;
}

const textOf = (cell: ExcelJS.Cell) => {
  const v = cellValue(cell);
  return v === undefined ? '' : String(v).trim();
};

const numberOf = (cell: ExcelJS.Cell): number | undefined => {
  const v = cellValue(cell);
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return undefined;
};

const sameNumbers = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/** What grades.xlsx was written from (its hidden sheet): the automatic results, the comments table and the edits. */
export interface WorkbookBase {
  automatic: StudentResult[];
  /** By comment key, as `ExerciseInfo.comments` (the table before the edits). */
  comments: Record<string, Comment>;
  edits: GradeEdits | undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isComment = (c: unknown): c is Comment => isObject(c) && typeof c.key === 'string' && typeof c.no === 'number' && typeof c.text === 'string' && typeof c.points === 'number';
const isResult = (r: unknown): r is StudentResult =>
  isObject(r) && typeof r.id === 'string' && typeof r.graded === 'boolean' && Array.isArray(r.review) && Array.isArray(r.flags) && r.flags.every((f) => isObject(f) && typeof f.no === 'number' && typeof f.points === 'number');

/**
 * The hidden sheet of a loaded grades.xlsx; undefined when it is missing, unreadable, or written for another exercise.
 * It is the merge base for telling what was changed in Excel: the visible sheet was written from it.
 */
export function workbookBase(workbook: ExcelJS.Workbook, exercise?: string): WorkbookBase | undefined {
  const data = workbook.getWorksheet(DATA_SHEET);
  if (!data) return undefined;
  const chunks = new Map<string, string>();
  data.eachRow((row) => {
    const key = cellValue(row.getCell(1));
    const chunk = cellValue(row.getCell(2));
    if (typeof key === 'string') chunks.set(key, (chunks.get(key) ?? '') + (chunk === undefined ? '' : String(chunk)));
  });
  try {
    const meta = JSON.parse(chunks.get('meta') ?? '{}') as unknown;
    if (exercise && isObject(meta) && meta.exercise !== undefined && meta.exercise !== exercise) return undefined;
    const comments = JSON.parse(chunks.get('comments') ?? 'null') as unknown;
    const edits = JSON.parse(chunks.get('edits') ?? 'null') as unknown;
    if (!Array.isArray(comments) || !comments.every(isComment) || editsProblem(edits)) return undefined;
    const automatic = [...chunks].filter(([key]) => key.startsWith('result:')).map(([, json]) => JSON.parse(json) as unknown);
    if (!automatic.every(isResult)) return undefined;
    return { automatic, comments: Object.fromEntries(comments.map((c) => [c.key, c])), edits: edits as GradeEdits };
  } catch {
    return undefined;
  }
}

/** The hidden sheet of grades.xlsx (see `workbookBase`). */
export async function readWorkbookBase(file: string, exercise?: string): Promise<WorkbookBase | undefined> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  return workbookBase(workbook, exercise);
}

/**
 * Lists what was changed in Excel: the visible sheet of grades.xlsx compared with what it was written from (the
 * hidden sheet), so a re-grade or an app edit made since is never taken for an Excel change. Only when the hidden
 * sheet is missing is the sheet compared with `automatic` and `edits` (the current data). The current data also
 * decide what can be applied: a change for a group that has no result now, or for a comment that is no longer in
 * the table, is a warning and skipped.
 */
export async function readExcelChanges(file: string, exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): Promise<ExcelChanges> {
  const warnings: string[] = [];
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = workbook.getWorksheet(exercise.sheetName);
  if (!sheet) return { groups: [], comments: [], warnings: [`הגיליון "${exercise.sheetName}" לא נמצא בקובץ`] };

  const cols: Record<string, number> = {};
  sheet.getRow(2).eachCell((cell, col) => {
    const t = textOf(cell);
    const find = (name: string, match: boolean) => match && cols[name] === undefined && (cols[name] = col);
    find('id', t === 'זהות');
    find('grade', t.startsWith('ציון'));
    find('numbers', t.startsWith('מספרי הערות'));
    find('group', t === 'קבוצה');
    find('no', t === 'מספר הערה');
    find('text', t === 'תוכן הערה');
    find('points', t === 'ניקוד להפחתה');
  });
  for (const [name, label] of [['id', 'זהות'], ['grade', 'ציון'], ['numbers', 'מספרי הערות']] as const) {
    if (!cols[name]) return { groups: [], comments: [], warnings: [`העמודה "${label}" לא נמצאה בקובץ`] };
  }
  const at = (row: ExcelJS.Row, name: string) => (cols[name] ? row.getCell(cols[name]) : undefined);

  const base = workbookBase(workbook, exercise.key) ?? { automatic, comments: exercise.comments, edits };
  const applied = applyEdits(base.automatic, base.comments, base.edits);
  const table = new Map(Object.values(applied.comments).map((c) => [c.no, c]));

  const rows = new Map<string, SheetRow>();
  const comments: ExcelCommentChange[] = [];
  for (let i = 3; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const key = (at(row, 'group') && textOf(at(row, 'group')!)) || textOf(at(row, 'id')!);
    if (key) {
      const raw = textOf(at(row, 'numbers')!);
      const numbers: number[] = [];
      for (const part of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
        const n = Number(part);
        if (Number.isInteger(n) && n > 0) numbers.push(n);
        else warnings.push(`${key}: "${part}" אינו מספר הערה תקין`);
      }
      const sorted = [...new Set(numbers)].sort((a, b) => a - b);
      const grade = numberOf(at(row, 'grade')!);
      const earlier = rows.get(key);
      if (!earlier) rows.set(key, { numbers: sorted, grade });
      else if (!sameNumbers(earlier.numbers, sorted) || earlier.grade !== grade) warnings.push(`${key}: שורות שונות לאותה קבוצה – נקראה רק הראשונה`);
    }
    const noCell = at(row, 'no');
    const commentNo = noCell ? numberOf(noCell) : undefined;
    const comment = commentNo === undefined ? undefined : table.get(commentNo);
    if (comment) {
      const change: ExcelCommentChange = { no: comment.no };
      const text = at(row, 'text') ? textOf(at(row, 'text')!) : '';
      if (text && text !== comment.text.trim()) change.text = text;
      const points = at(row, 'points') ? numberOf(at(row, 'points')!) : undefined;
      if (!comment.perUnit && points !== undefined && points !== comment.points) change.points = points;
      if (change.text !== undefined || change.points !== undefined) comments.push(change);
    }
  }

  const groups: ExcelGroupChange[] = [];
  for (const r of applied.results) {
    const name = r.group ?? r.id;
    const sheetRow = rows.get(name);
    if (!sheetRow) {
      warnings.push(`${name}: אין שורה בקובץ`);
      continue;
    }
    const have = new Set(r.flags.map((f) => f.no));
    const removed = [...have].filter((n) => !sheetRow.numbers.includes(n));
    const added: number[] = [];
    for (const n of sheetRow.numbers) {
      if (have.has(n)) continue;
      if (table.has(n)) added.push(n);
      else warnings.push(`${name}: הערה ${n} אינה בטבלת ההערות – דולגה`);
    }
    const change: ExcelGroupChange = { name, removed, added };
    // The grade those changes give; a typed grade is one that differs from both it and the current grade.
    const flags = [...r.flags.filter((f) => !removed.includes(f.no)), ...added.map((n) => ({ points: table.get(n)!.points }))];
    const computed = Math.max(0, 100 - flags.reduce((sum, f) => sum + f.points, 0));
    if (sheetRow.grade !== undefined && (!r.graded || (sheetRow.grade !== computed && sheetRow.grade !== gradeOf(r)))) {
      if (sheetRow.grade >= 0 && sheetRow.grade <= 100) change.grade = sheetRow.grade;
      else warnings.push(`${name}: הציון ${sheetRow.grade} מחוץ לטווח 0–100 – דולג`);
    }
    if (removed.length || added.length || change.grade !== undefined) groups.push(change);
  }

  // The changes go on top of the current data: what no longer exists there is skipped.
  const names = new Set(automatic.map((r) => r.group ?? r.id));
  const current = new Set(Object.values(applyEdits(automatic, exercise.comments, edits).comments).map((c) => c.no));
  const applicable: ExcelGroupChange[] = [];
  for (const change of groups) {
    if (!names.has(change.name)) {
      warnings.push(`${change.name}: אין לה תוצאה בבדיקה האחרונה – השינויים שלה ב-Excel דולגו`);
      continue;
    }
    const gone = change.added.filter((n) => !current.has(n));
    for (const n of gone) warnings.push(`${change.name}: הערה ${n} כבר אינה בטבלת ההערות – דולגה`);
    const kept = { ...change, added: change.added.filter((n) => current.has(n)) };
    if (kept.removed.length || kept.added.length || kept.grade !== undefined) applicable.push(kept);
  }
  for (const change of comments) if (!current.has(change.no)) warnings.push(`הערה ${change.no} כבר אינה בטבלת ההערות – השינוי בה דולג`);
  return { groups: applicable, comments: comments.filter((c) => current.has(c.no)).sort((a, b) => a.no - b.no), warnings };
}

export const isEmptyChanges = (c: ExcelChanges) => c.groups.length === 0 && c.comments.length === 0;

/**
 * The changes as hand edits on top of the current ones (which are not modified). `automatic` are the current
 * automatic results: a removed comment that is automatic now is switched off (null), a hand-added one is dropped.
 */
export function excelChangesToEdits(changes: ExcelChanges, edits: GradeEdits | undefined, automatic: StudentResult[]): GradeEdits {
  const result: GradeEdits = structuredClone(edits ?? { version: 1 });
  const byName = new Map(automatic.map((r) => [r.group ?? r.id, new Set(r.flags.map((f) => f.no))]));
  for (const change of changes.groups) {
    const group = ((result.groups ??= {})[change.name] ??= {});
    const automaticNumbers = byName.get(change.name) ?? new Set<number>();
    for (const no of change.removed) {
      const flags = (group.flags ??= {});
      // A hand-added flag is simply dropped; an automatic one is switched off.
      if (automaticNumbers.has(no)) flags[no] = null;
      else delete flags[no];
    }
    for (const no of change.added) {
      const flags = (group.flags ??= {});
      // A switched-off automatic flag is switched on again; an automatic one that applies needs nothing.
      if (flags[no] === null) delete flags[no];
      else if (!automaticNumbers.has(no)) flags[no] ??= {};
    }
    if (change.grade !== undefined) group.grade = change.grade;
  }
  for (const change of changes.comments) {
    const edit = ((result.comments ??= {})[change.no] ??= {});
    if (change.text !== undefined) edit.text = change.text;
    if (change.points !== undefined) edit.points = change.points;
  }
  const problem = editsProblem(result);
  if (problem) throw new Error(`the Excel changes give invalid edits: ${problem}`);
  return result;
}
