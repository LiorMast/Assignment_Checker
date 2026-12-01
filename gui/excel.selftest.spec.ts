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
import { GRADES_HASH_FILE, writeGradesWorkbook, writeWorkbook } from '../grader/output';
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
