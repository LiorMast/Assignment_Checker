import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import path from 'node:path';
import { C } from '../exercises/ex1/comments';
import { exercises } from '../exercises/registry';
import { applyEdits } from '../grader/apply-edits';
import { excelChangesToEdits, isEmptyChanges, readExcelChanges } from '../grader/excel-import';
import { gradeOf } from '../grader/grade';
import fs from 'node:fs';
import { sha256 } from '../grader/files';
import { GRADES_HASH_FILE, publishWorkbook, writeGradesWorkbook, writeWorkbook } from '../grader/output';
import type { GradeEdits } from '../grader/edits';
import type { StudentResult } from '../grader/types';
import { ex1Results } from './test-fixtures';

const ex = exercises.ex1;
const no = (key: keyof typeof C) => C[key].no;

/** The rows (from 3) whose column A or E equals the key (a group has one per student). */
function rowsOf(sheet: ExcelJS.Worksheet, key: string): ExcelJS.Row[] {
  const rows = [];
  for (let i = 3; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    if (String(row.getCell(5).value ?? '') === key || String(row.getCell(1).value ?? '') === key) rows.push(row);
  }
  if (!rows.length) throw new Error(`no row for ${key}`);
  return rows;
}
const setCell = (sheet: ExcelJS.Worksheet, key: string, col: number, value: ExcelJS.CellValue) => rowsOf(sheet, key).forEach((r) => (r.getCell(col).value = value));

async function workbookFile(name: string, edit?: (sheet: ExcelJS.Worksheet) => void) {
  const file = path.join(test.info().outputPath(), name);
  await writeWorkbook(file, ex, ex1Results());
  if (edit) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    edit(workbook.getWorksheet(ex.sheetName)!);
    await workbook.xlsx.writeFile(file);
  }
  return file;
}

const editedFile = () =>
  workbookFile('edited.xlsx', (sheet) => {
    setCell(sheet, 'cgroup01', 3, `${no('NO_HEADER')},${no('FEW_BOXES')}`);
    setCell(sheet, '444444442', 3, `${no('NO_RTL')}`);
    setCell(sheet, 'cgroup02', 2, 77);
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      if (row.getCell(7).value === no('NO_HEADER')) row.getCell(8).value = 'נוסח מ-Excel';
    }
  });

test.describe('excel import', () => {
  test('reads the differences', async () => {
    const changes = await readExcelChanges(await editedFile(), ex, ex1Results());
    expect(changes.warnings).toEqual([]);
    expect(changes.groups).toEqual([
      { name: 'cgroup01', removed: [no('BOX_NO_LIST')], added: [] },
      { name: 'cgroup02', removed: [], added: [], grade: 77 },
      { name: '444444442', removed: [], added: [no('NO_RTL')] },
    ]);
    expect(changes.comments).toEqual([{ no: no('NO_HEADER'), text: 'נוסח מ-Excel' }]);
  });

  test('the edits reproduce the sheet', async () => {
    const results = ex1Results();
    const changes = await readExcelChanges(await editedFile(), ex, results);
    const edits = excelChangesToEdits(changes, undefined, results);
    const applied = applyEdits(results, ex.comments, edits);
    const numbers = Object.fromEntries(applied.results.map((r) => [r.group ?? r.id, r.flags.map((f) => f.no)]));
    expect(numbers).toEqual({
      cgroup01: [no('NO_HEADER'), no('FEW_BOXES')],
      cgroup02: [no('NO_RTL')],
      '444444442': [no('NO_RTL')],
    });
    expect(gradeOf(applied.results.find((r) => r.group === 'cgroup02')!)).toBe(77);
    expect(applied.comments.NO_HEADER.text).toBe('נוסח מ-Excel');
  });

  test('a file written by the pipeline has no changes', async () => {
    const changes = await readExcelChanges(await workbookFile('plain.xlsx'), ex, ex1Results());
    expect(changes.warnings).toEqual([]);
    expect(isEmptyChanges(changes)).toBe(true);
  });

  test('unknown comment numbers are warnings', async () => {
    const file = await workbookFile('unknown.xlsx', (sheet) => {
      setCell(sheet, '444444442', 3, 999);
    });
    const changes = await readExcelChanges(file, ex, ex1Results());
    expect(changes.warnings.some((w) => w.includes('999'))).toBe(true);
    expect(changes.groups).toEqual([]);
  });

  test('a restored automatic comment removes the earlier null', () => {
    const results = ex1Results();
    const before = { version: 1 as const, groups: { cgroup01: { flags: { [no('BOX_NO_LIST')]: null } } } };
    const edits = excelChangesToEdits({ groups: [{ name: 'cgroup01', removed: [], added: [no('BOX_NO_LIST')] }], comments: [], warnings: [] }, before, results);
    expect(edits.groups!.cgroup01.flags).toEqual({});
    expect(before.groups.cgroup01.flags[no('BOX_NO_LIST')]).toBeNull();
  });

  test('a grade typed for an ungraded group counts even when it equals the computed grade', async () => {
    const results = ex1Results();
    const computed = 100 - C.NO_RTL.points;
    const file = await workbookFile('ungraded.xlsx', (sheet) => setCell(sheet, 'cgroup02', 2, computed));
    const changes = await readExcelChanges(file, ex, results);
    expect(changes.groups).toEqual([{ name: 'cgroup02', removed: [], added: [], grade: computed }]);
    const applied = applyEdits(results, ex.comments, excelChangesToEdits(changes, undefined, results));
    expect(gradeOf(applied.results.find((r) => r.group === 'cgroup02')!)).toBe(computed);
  });
});

test.describe('excel guard', () => {
  const setup = () => {
    const dir = test.info().outputPath();
    return { dir, file: path.join(dir, 'grades.xlsx'), hashFile: path.join(dir, GRADES_HASH_FILE) };
  };

  test('writes and records the hash', async () => {
    const { dir, file, hashFile } = setup();
    expect(await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false)).toEqual({ written: true });
    expect(fs.readFileSync(hashFile, 'utf8').trim()).toBe(sha256(fs.readFileSync(file)));
  });

  test('an unchanged file without a hash file is overwritten', async () => {
    const { dir, hashFile } = setup();
    await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false);
    fs.rmSync(hashFile);
    expect((await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false)).written).toBe(true);
  });

  test('a file changed in Excel is kept', async () => {
    const { dir, file } = setup();
    await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    workbook.getWorksheet(ex.sheetName)!.getCell('C3').value = null;
    await workbook.xlsx.writeFile(file);
    const before = fs.readFileSync(file);
    expect(await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false)).toEqual({ written: false, reason: 'changed' });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  test('an open file is kept', async () => {
    const { dir } = setup();
    fs.writeFileSync(path.join(dir, '~$grades.xlsx'), '');
    expect(await writeGradesWorkbook(dir, ex, ex1Results(), undefined, false)).toEqual({ written: false, reason: 'open' });
  });

  test('overwriteExcel writes anyway', async () => {
    const { dir, file } = setup();
    fs.writeFileSync(path.join(dir, '~$grades.xlsx'), '');
    expect(await writeGradesWorkbook(dir, ex, ex1Results(), undefined, true)).toEqual({ written: true });
    expect(fs.existsSync(file)).toBe(true);
  });
});

test.describe('publish workbook', () => {
  test('the publish download has only the grades and the used comments', async () => {
    const results = ex1Results();
    const comments = ex.comments;
    // Edits that change which comments are used: one is removed everywhere, one hand-added comment is given, one isn't.
    const edits: GradeEdits = {
      version: 1,
      comments: { [no('NO_HEADER')]: { points: 4 }, 201: { text: 'הערה ידנית', points: 3 }, 202: { text: 'לא בשימוש', points: 2 } },
      groups: { cgroup01: { flags: { [no('BOX_NO_LIST')]: null } }, '444444442': { flags: { 201: {} } } },
    };
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await publishWorkbook(ex, results, edits)) as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual([ex.sheetName]); // nothing internal
    const sheet = workbook.worksheets[0];
    const cell = (row: number, col: number) => sheet.getRow(row).getCell(col).value ?? null;
    const column = (col: number) => {
      const values: unknown[] = [];
      for (let row = 3; row <= sheet.rowCount; row++) if (cell(row, col) !== null) values.push(cell(row, col));
      return values;
    };

    // The grades: one row per student, with the edits applied.
    const applied = applyEdits(results, comments, edits);
    const [g1, g2, solo] = applied.results;
    const nos = (r: StudentResult) => {
      const list = r.flags.map((f) => f.no);
      return list.length === 1 ? list[0] : list.join(',');
    };
    expect(column(2)).toEqual([gradeOf(g1), gradeOf(g1), ...(gradeOf(g2) === undefined ? [] : [gradeOf(g2)]), gradeOf(solo)]);
    expect([cell(3, 3), cell(4, 3), cell(5, 3), cell(6, 3)]).toEqual([nos(g1), nos(g1), nos(g2), nos(solo)]);

    // The comments table: only the comments some student got, in table order, with their (edited) numbers and points.
    const used = [no('NO_HEADER'), no('FEW_BOXES'), no('NO_RTL'), 201].sort((a, b) => a - b);
    expect(column(5)).toEqual(used);
    expect(column(5)).not.toContain(no('BOX_NO_LIST'));
    expect(column(5)).not.toContain(202);
    const row = (n: number) => 3 + used.indexOf(n);
    expect([cell(row(no('NO_HEADER')), 6), cell(row(no('NO_HEADER')), 7)]).toEqual([C.NO_HEADER.text, 4]);
    expect([cell(row(201), 6), cell(row(201), 7)]).toEqual(['הערה ידנית', 3]);

    // Layout: RTL, frozen rows, merges, headers, widths, fills, fonts, borders.
    expect(sheet.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: 2 });
    expect(Object.keys((sheet as unknown as { _merges: object })._merges).sort()).toEqual(['A1', 'E1']);
    expect(sheet.getCell('A1').isMerged && sheet.getCell('C1').isMerged && sheet.getCell('G1').isMerged).toBe(true);
    expect(sheet.getCell('A1').value).toBe(ex.title);
    expect(sheet.getCell('E1').value).toBe('טבלת הערות');
    expect([1, 2, 3, 5, 6, 7].map((c) => sheet.getCell(2, c).value)).toEqual(['זהות', ex.gradeHeader, 'מספרי הערות  (מתוך טבלת הערות בצד שמאל)', 'מספר הערה', 'תוכן הערה', 'ניקוד להפחתה']);
    expect([1, 2, 3, 4, 5, 6, 7].map((c) => sheet.getColumn(c).width)).toEqual([14, 12, 57.86, 17.14, 17.14, 95, 18]);
    const fill = (ref: string) => (sheet.getCell(ref).fill as ExcelJS.FillPattern).fgColor?.argb;
    expect([fill('A1'), fill('E1'), fill('A2'), fill('E2')]).toEqual(['FFD9D2E9', 'FFF4CCCC', 'FFFFF2CC', 'FFFCE5CD']);
    expect(sheet.getCell('A1').font).toMatchObject({ name: 'Arial', size: 16, bold: true });
    expect(sheet.getCell('A2').font).toMatchObject({ name: 'Arial', size: 12, bold: true });
    expect(sheet.getCell('E2').font).toMatchObject({ name: 'Arial', size: 11, bold: true });
    expect(sheet.getCell('A3').font).toMatchObject({ name: 'Arial', size: 11 });
    expect(sheet.getCell('A3').border).toMatchObject({ left: { style: 'thin' }, right: { style: 'thin' }, top: { style: 'thin' }, bottom: { style: 'thin' } });
    expect(sheet.getCell('A3').alignment).toMatchObject({ horizontal: 'center' });
    expect(sheet.getCell('F3').alignment).toMatchObject({ horizontal: 'right', wrapText: true });
  });
});
