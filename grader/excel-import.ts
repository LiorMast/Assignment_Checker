import ExcelJS from 'exceljs';
import type { ExerciseInfo } from '../exercises/registry';
import { applyEdits, editsProblem, type GradeEdits } from './apply-edits';
import { gradeOf } from './grade';
import type { StudentResult } from './types';

/** Server-only: reads grades.xlsx after it was edited in Excel and turns the differences into hand edits. */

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

/** Compares the sheet of grades.xlsx with the results (with the hand edits so far); lists what Excel changed. */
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

  const applied = applyEdits(automatic, exercise.comments, edits);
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
      if (text && text !== comment.text) change.text = text;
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
  return { groups, comments: comments.sort((a, b) => a.no - b.no), warnings };
}

export const isEmptyChanges = (c: ExcelChanges) => c.groups.length === 0 && c.comments.length === 0;

/** The changes as hand edits on top of the existing ones (which are not modified). */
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
      if (flags[no] === null) delete flags[no];
      else flags[no] = {};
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
