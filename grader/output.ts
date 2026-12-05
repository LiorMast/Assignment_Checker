import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import type { ExerciseInfo } from '../exercises/registry';
import { pointsLabel, type Comment } from './comments';
import { gradeOf, feedbackText } from './grade';
import { applyEdits, loadEdits, type AppliedEdits, type GradeEdits } from './edits';
import { writeFileAtomic, sha256 } from './files';
import { DATA_SHEET, readExcelChanges } from './excel-import';
import { isEmptyChanges } from './sheet-changes';
import { loadExerciseRoster, rosterSource, type Roster } from './roster';
import type { StudentResult } from './types';

export { gradeOf };

/**
 * Writes results.json (the automatic results, as graded) and, with the grader's hand edits
 * (manual-submissions/<ex>/grade-edits.json) applied, grades.xlsx, feedback/<id>.txt,
 * summary.html and (with a roster) students.xlsx into `dir`.
 */
export interface OutputReport extends AppliedEdits {
  /** Outputs that could not be written (English: file name and message); the others were still written. */
  failed: string[];
  excelBlocked?: 'open' | 'changed';
}

/** Holds the hash of the last grades.xlsx this code wrote, to tell whether it was changed in Excel since. */
export const GRADES_HASH_FILE = '.grades-xlsx.sha256';

/**
 * Writes grades.xlsx unless it is open in Excel (`~$grades.xlsx` next to it) or was changed in Excel
 * since the last write and those changes are not imported yet. `overwriteExcel` writes anyway.
 */
export async function writeGradesWorkbook(
  dir: string,
  exercise: ExerciseInfo,
  automatic: StudentResult[],
  edits: GradeEdits | undefined,
  overwriteExcel: boolean,
): Promise<{ written: boolean; reason?: 'open' | 'changed' }> {
  const file = path.join(dir, 'grades.xlsx');
  const hashFile = path.join(dir, GRADES_HASH_FILE);
  if (!overwriteExcel) {
    if (fs.existsSync(path.join(dir, '~$grades.xlsx'))) return { written: false, reason: 'open' };
    if (fs.existsSync(file)) {
      const known = fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : undefined;
      if (known !== sha256(fs.readFileSync(file)) && !isEmptyChanges(await readExcelChanges(file, exercise, automatic, edits))) {
        return { written: false, reason: 'changed' };
      }
    }
  }
  const buffer = await workbookBuffer(exercise, automatic, edits);
  writeFileAtomic(file, buffer);
  writeFileAtomic(hashFile, sha256(buffer));
  return { written: true };
}

export async function writeOutputs(
  dir: string,
  exercise: ExerciseInfo,
  results: StudentResult[],
  options: { overwriteExcel?: boolean } = {},
): Promise<OutputReport> {
  const failed: string[] = [];
  const attempt = async <T>(name: string, run: () => T | Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (error) {
      failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };
  await attempt('results.json', () => writeFileAtomic(path.join(dir, 'results.json'), JSON.stringify(results, null, 2)));
  const edits = loadEdits(exercise.key);
  const applied = applyEdits(results, exercise.comments, edits);
  const edited: ExerciseInfo = { ...exercise, comments: applied.comments };
  for (const r of applied.results) await attempt(`feedback/${r.id}.txt`, () => writeFileAtomic(path.join(dir, 'feedback', `${r.id}.txt`), feedback(edited, r)));
  let excelBlocked: OutputReport['excelBlocked'];
  await attempt('grades.xlsx', async () => {
    excelBlocked = (await writeGradesWorkbook(dir, exercise, results, edits, options.overwriteExcel ?? false)).reason;
  });
  await attempt('summary.html', () => writeFileAtomic(path.join(dir, 'summary.html'), summaryHtml(edited, applied.results)));
  await attempt('students.xlsx', async () => {
    const roster = await loadExerciseRoster(exercise.key);
    const students = path.join(dir, 'students.xlsx');
    if (roster) await writeStudentsReport(students, edited, applied.results, roster);
    else fs.rmSync(students, { force: true });
  });
  return { ...applied, failed, ...(excelBlocked ? { excelBlocked } : {}) };
}

/** The console summary after the reports are written. */
export function printSummary(dir: string, applied: OutputReport) {
  const results = applied.results;
  const grades = results.map(gradeOf).filter((g): g is number => g !== undefined);
  const average = grades.length ? (grades.reduce((a, b) => a + b, 0) / grades.length).toFixed(1) : '-';
  const review = results.filter((r) => r.review.length || !r.graded).length;
  const rel = (p: string) => path.relative(process.cwd(), p);
  const groups = results.filter((r) => r.group).length;
  const edited = results.filter((r) => r.edited).length;
  console.log(`\n${results.length} submission(s)${groups ? ` (${groups} group(s))` : ''} · average ${average} · ${review} need manual review`);
  const checked = results.filter((r) => r.checked).length;
  if (edited || checked) console.log(`  ${edited} with hand edits, ${checked} marked as checked (grade-edits.json)`);
  for (const warning of applied.warnings) console.warn(`  ! grade-edits.json: ${warning}`);
  if (applied.excelBlocked === 'changed') console.warn('  ! grades.xlsx was not rewritten: it was changed in Excel (import the changes in the GUI, ציונים tab)');
  else if (applied.excelBlocked === 'open') console.warn('  ! grades.xlsx was not rewritten: it is open in Excel');
  for (const failure of applied.failed) console.warn(`  ! failed to write ${failure}`);
  console.log(`  ${rel(path.join(dir, 'grades.xlsx'))}`);
  if (fs.existsSync(path.join(dir, 'students.xlsx'))) console.log(`  ${rel(path.join(dir, 'students.xlsx'))}   (every student in the roster)`);
  console.log(`  ${rel(path.join(dir, 'summary.html'))}`);
  console.log(`  ${rel(path.join(dir, 'feedback'))}/<id>.txt\n`);
}

/** A student's line in students.xlsx. */
export interface StudentRow {
  group: string;
  name: string;
  id: string;
  email: string;
  grade: number | null;
  comments: string;
  status: 'נבדק' | 'לבדיקה ידנית' | 'לא הוגש';
  review: string;
}

/**
 * One row per student of the roster (roster.json or groups.xlsx), with the grade of the student's group: groups
 * without a submission get 0 ("לא הוגש"); submissions that couldn't be graded get no grade. Graded
 * submissions whose group isn't in the roster come last, so no grade is lost.
 */
export function studentRows(results: StudentResult[], roster: Pick<Roster, 'groups' | 'splitFrom'>): StudentRow[] {
  const byGroup = new Map(results.map((r) => [r.group ?? r.id, r]));
  const row = (group: string, name: string, id: string, email: string, r?: StudentResult): StudentRow => {
    const grade = r ? gradeOf(r) : 0;
    const status = !r ? 'לא הוגש' : grade === undefined || r.review.length ? 'לבדיקה ידנית' : 'נבדק';
    const comments = r?.flags.map((f) => f.no).join(',') ?? '';
    return { group, name, id, email, grade: grade ?? null, comments, status, review: r?.review.join('\n') ?? '' };
  };
  // A student graded apart from the roster group (group-members.json) is listed under that group, marked.
  const label = (group: string) => (roster.splitFrom?.has(group) ? `${roster.splitFrom.get(group)} (בנפרד)` : group);
  const sorted = [...roster.groups].sort(([a], [b]) => label(a).localeCompare(label(b), undefined, { numeric: true }));
  const rows = sorted.flatMap(([group, students]) => students.map((s) => row(label(group), s.name, s.id, s.email, byGroup.get(group))));
  for (const r of results) {
    if (roster.groups.has(r.group ?? r.id)) continue;
    const ids = r.students?.length ? r.students : [r.group ? '' : r.id];
    rows.push(...ids.map((id) => row(r.group ?? '', '', id, '', r)));
  }
  return rows;
}

async function writeStudentsReport(file: string, exercise: ExerciseInfo, results: StudentResult[], roster: Roster) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(exercise.sheetName, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'קבוצה', width: 11 },
    { header: 'שם', width: 20 },
    { header: 'ת"ז', width: 12 },
    { header: 'מייל', width: 30 },
    { header: exercise.gradeHeader, width: 12 },
    { header: 'מספרי הערות', width: 30 },
    { header: 'מצב', width: 13 },
    { header: 'הערות לבודק', width: 80 },
  ];
  sheet.getRow(1).font = { bold: true };
  const colors: Record<StudentRow['status'], string | undefined> = { נבדק: undefined, 'לבדיקה ידנית': 'FFFEF3C7', 'לא הוגש': 'FFFECACA' };
  for (const s of studentRows(results, roster)) {
    const row = sheet.addRow([s.group, s.name || null, idCell(s.id), s.email || null, s.grade, s.comments || null, s.status, s.review || null]);
    row.alignment = { vertical: 'top', wrapText: true };
    const color = colors[s.status];
    if (color) row.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }));
  }
  sheet.addRow([]);
  sheet.addRow([`נוצר מרשימת הקבוצות (${rosterSource() ?? 'groups.xlsx'}), גרסת טבלת ההערות ${exercise.commentsVersion}`]);
  writeFileAtomic(file, (await workbook.xlsx.writeBuffer()) as unknown as Uint8Array);
}

/** Keeps IDs numeric like in the course workbook, unless that would drop a leading zero. */
const idCell = (id: string) => (/^[1-9]\d*$/.test(id) ? Number(id) : id);

interface GradeRow {
  id: string;
  group?: string;
  review: string[];
}

/** grades.xlsx rows of a result: one per student of a group (a group without IDs keeps one row under its name). */
function gradeRows(r: StudentResult): GradeRow[] {
  if (!r.group) return [{ id: r.id, review: r.review }];
  if (!r.students?.length) return [{ id: r.group, group: r.group, review: r.review }];
  return r.students.map((id) => ({ id, group: r.group, review: r.review }));
}

/**
 * The hidden sheet of grades.xlsx (automatic results, comments table and edits): the merge base for detecting
 * changes made in Excel (`readExcelChanges` compares the visible sheet with what it was written from).
 */
export { DATA_SHEET };
/** Excel holds up to 32767 characters in a cell; longer values continue in the next rows under the same key. */
const CHUNK = 30000;

/**
 * Same layout as the course's grades workbook: students in A–D, comments table in G–I, with the
 * hand edits applied. A hidden sheet (DATA_SHEET) holds the automatic results, the comments table and the
 * edits it was written from, the merge base for detecting changes made in Excel; keep writing it.
 */
export async function writeWorkbook(file: string, exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits) {
  writeFileAtomic(file, await workbookBuffer(exercise, automatic, edits));
}

async function workbookBuffer(exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): Promise<Uint8Array> {
  const applied = applyEdits(automatic, exercise.comments, edits);
  return writeVisibleSheets({ ...exercise, comments: applied.comments }, applied.results, (workbook) => {
    const data = workbook.addWorksheet(DATA_SHEET, { state: 'hidden' });
    const comments: Comment[] = Object.values(exercise.comments);
    const meta = { format: 1, exercise: exercise.key, title: exercise.title, sheetName: exercise.sheetName, gradeHeader: exercise.gradeHeader, commentsVersion: exercise.commentsVersion };
    const values: [string, unknown][] = [
      ['meta', meta],
      ['comments', comments],
      ['edits', edits ?? { version: 1 }],
      ...automatic.map((r): [string, unknown] => [`result:${r.group ?? r.id}`, { ...r, screenshot: undefined }]),
    ];
    for (const [key, value] of values) {
      const json = JSON.stringify(value);
      for (let at = 0; at < json.length || at === 0; at += CHUNK) data.addRow([key, json.slice(at, at + CHUNK)]);
    }
  });
}

async function writeVisibleSheets(exercise: ExerciseInfo, results: StudentResult[], addMore: (workbook: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(exercise.sheetName, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }] });
  const hasGroups = results.some((r) => r.group);
  sheet.columns = [14, 12, 30, 50, hasGroups ? 11 : 4, 4, 11, 95, 18].map((width) => ({ width }));
  sheet.mergeCells('A1:C1');
  sheet.getCell('A1').value = exercise.title;
  sheet.mergeCells('G1:I1');
  sheet.getCell('G1').value = `טבלת הערות – גרסה ${exercise.commentsVersion}`;
  const headers: [string, string][] = [
    ['A2', 'זהות'],
    ['B2', exercise.gradeHeader],
    ['C2', 'מספרי הערות  (מתוך טבלת הערות בצד שמאל)'],
    ['D2', 'לבדיקה ידנית'],
    ...(hasGroups ? ([['E2', 'קבוצה']] as [string, string][]) : []),
    ['G2', 'מספר הערה'],
    ['H2', 'תוכן הערה'],
    ['I2', 'ניקוד להפחתה'],
  ];
  for (const [cell, text] of headers) sheet.getCell(cell).value = text;
  sheet.getRow(1).font = { bold: true, size: 12 };
  sheet.getRow(2).font = { bold: true };

  const rows = results.flatMap((r) => gradeRows(r).map((g) => ({ r, g })));
  rows.forEach(({ r, g }, i) => {
    const row = sheet.getRow(3 + i);
    const numbers = r.flags.map((f) => f.no);
    row.getCell(1).value = idCell(g.id);
    row.getCell(2).value = gradeOf(r) ?? null;
    row.getCell(3).value = numbers.length === 1 ? numbers[0] : numbers.join(',') || null;
    row.getCell(4).value = g.review.join('; ') || null;
    row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
    if (g.group) row.getCell(5).value = g.group;
  });
  Object.values(exercise.comments).forEach((c, i) => {
    const row = sheet.getRow(3 + i);
    row.getCell(7).value = c.no;
    row.getCell(8).value = c.text;
    row.getCell(9).value = pointsLabel(c);
  });

  const details = workbook.addWorksheet('פירוט', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  details.columns = [
    { header: 'זהות', width: 14 },
    { header: 'מספר הערה', width: 11 },
    { header: 'תוכן הערה', width: 70 },
    { header: 'ניקוד להפחתה', width: 13 },
    { header: 'פירוט', width: 90 },
    ...(hasGroups ? [{ header: 'קבוצה', width: 11 }] : []),
  ];
  details.getRow(1).font = { bold: true };
  for (const { r, g } of rows) {
    const group = g.group ? [g.group] : [];
    for (const f of r.flags) details.addRow([idCell(g.id), f.no, f.text, f.points, f.detail ?? null, ...group]);
    for (const reason of g.review) details.addRow([idCell(g.id), null, 'לבדיקה ידנית', null, reason, ...group]);
  }
  addMore(workbook);
  return (await workbook.xlsx.writeBuffer()) as unknown as Uint8Array;
}

/** What the publish edition shows: one row per student ID, and the comments some student got (after the hand edits). */
export interface PublishGrid {
  title: string;
  gradeHeader: string;
  /** [ID, grade (null: not graded; text only in rows kept from the online sheet), comment numbers (one number, "1,2,3", or null)]. */
  rows: [number | string, number | string | null, number | string | null][];
  /** [number, text, points label]; numbers are kept, so gaps are expected. */
  table: [number, string, number | string][];
}

/** Header texts of the publish edition (row 2), as in the course's workbook. */
export const PUBLISH_HEADERS = { id: 'זהות', numbers: 'מספרי הערות  (מתוך טבלת הערות בצד שמאל)', pool: 'טבלת הערות', no: 'מספר הערה', text: 'תוכן הערה', points: 'ניקוד להפחתה' };

/** The content of the publish edition (publish.xlsx and the online sheet's tab). Nothing internal goes in it. */
export function publishGrid(exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): PublishGrid {
  const applied = applyEdits(automatic, exercise.comments, edits);
  const rows = applied.results.flatMap((r) =>
    gradeRows(r).map((g): PublishGrid['rows'][number] => {
      const numbers = r.flags.map((f) => f.no).sort((a, b) => a - b);
      return [idCell(g.id), gradeOf(r) ?? null, numbers.length === 1 ? numbers[0] : numbers.join(',') || null];
    }),
  );
  const used = new Set(applied.results.flatMap((r) => r.flags.map((f) => f.no)));
  const table = Object.values(applied.comments)
    .filter((c) => used.has(c.no))
    .map((c): PublishGrid['table'][number] => [c.no, c.text, pointsLabel(c)]);
  return { title: exercise.title, gradeHeader: exercise.gradeHeader, rows, table };
}

/** Colours of the publish edition (ARGB), as in the course's workbook. */
export const PUBLISH_COLORS = { title: 'FFD9D2E9', poolTitle: 'FFF4CCCC', head: 'FFFFF2CC', poolHead: 'FFFCE5CD' };

/**
 * The publish edition for the students (grades_publish_template.xlsx): only the grades sheet, without the
 * manual-review and group columns, styled like the course workbook (`publishGrid`).
 */
export async function publishWorkbook(exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): Promise<Buffer> {
  const grid = publishGrid(exercise, automatic, edits);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(exercise.sheetName, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }] });
  sheet.columns = [14, 12, 57.86, 17.14, 17.14, 95, 18].map((width) => ({ width }));

  const font = (size: number, bold = false): Partial<ExcelJS.Font> => ({ name: 'Arial', family: 2, size, bold });
  const solid = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const side: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FF000000' } };
  const border: Partial<ExcelJS.Borders> = { left: side, right: side, top: side, bottom: side };
  const centered: Partial<ExcelJS.Alignment> = { horizontal: 'center', vertical: 'middle', wrapText: true };
  const style = {
    title: { font: font(16, true), fill: solid(PUBLISH_COLORS.title), alignment: centered },
    poolTitle: { font: font(16, true), fill: solid(PUBLISH_COLORS.poolTitle), alignment: centered },
    head: { font: font(12, true), fill: solid(PUBLISH_COLORS.head), alignment: centered },
    poolHead: { font: font(11, true), fill: solid(PUBLISH_COLORS.poolHead), alignment: centered },
    center: { font: font(11), alignment: { horizontal: 'center' } as Partial<ExcelJS.Alignment> },
    centerWrap: { font: font(11), alignment: { horizontal: 'center', wrapText: true } as Partial<ExcelJS.Alignment> },
    right: { font: font(11), alignment: { horizontal: 'right' } as Partial<ExcelJS.Alignment> },
    rightWrap: { font: font(11), alignment: { horizontal: 'right', wrapText: true } as Partial<ExcelJS.Alignment> },
  };
  const set = (row: number, col: number, value: ExcelJS.CellValue, s: { font: Partial<ExcelJS.Font>; fill?: ExcelJS.Fill; alignment: Partial<ExcelJS.Alignment> }) => {
    const cell = sheet.getCell(row, col);
    cell.value = value;
    cell.font = s.font;
    if (s.fill) cell.fill = s.fill;
    cell.alignment = s.alignment;
    cell.border = border;
  };

  set(1, 1, grid.title, style.title);
  set(1, 2, null, style.title);
  set(1, 3, null, style.title);
  set(1, 5, PUBLISH_HEADERS.pool, style.poolTitle);
  set(1, 6, null, style.poolTitle);
  set(1, 7, null, style.poolTitle);
  sheet.mergeCells('A1:C1');
  sheet.mergeCells('E1:G1');
  set(2, 1, PUBLISH_HEADERS.id, style.head);
  set(2, 2, grid.gradeHeader, style.head);
  set(2, 3, PUBLISH_HEADERS.numbers, style.head);
  set(2, 5, PUBLISH_HEADERS.no, style.poolHead);
  set(2, 6, PUBLISH_HEADERS.text, style.poolHead);
  set(2, 7, PUBLISH_HEADERS.points, style.poolHead);
  grid.rows.forEach(([id, grade, numbers], i) => {
    set(3 + i, 1, id, style.center);
    set(3 + i, 2, grade, style.center);
    set(3 + i, 3, numbers, style.centerWrap);
  });
  grid.table.forEach(([no, text, points], i) => {
    set(3 + i, 5, no, style.right);
    set(3 + i, 6, text, style.rightWrap);
    set(3 + i, 7, points, style.right);
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Feedback text for the student. Manual-review reasons are for the grader and are left out. */
function feedback(exercise: ExerciseInfo, r: StudentResult): string {
  return feedbackText(exercise.title, r);
}

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** One card per student (screenshot, grade, comments) for a fast visual check of the auto-grade. */
function summaryHtml(exercise: ExerciseInfo, results: StudentResult[]): string {
  const grades = results.map(gradeOf).filter((g): g is number => g !== undefined);
  const average = grades.length ? (grades.reduce((a, b) => a + b, 0) / grades.length).toFixed(1) : '–';
  const reviewCount = results.filter((r) => r.review.length).length;
  const cards = results.map((r) => {
    const grade = gradeOf(r);
    const shot = r.screenshot
      ? `<a href="screenshots/${encodeURIComponent(r.screenshot)}" target="_blank"><img src="screenshots/${encodeURIComponent(r.screenshot)}" alt="צילום מסך" loading="lazy"></a>`
      : '<div class="no-shot">אין צילום מסך</div>';
    const flags = r.flags
      .map(
        (f) =>
          `<li class="${f.points ? 'deduct' : 'note'}"><span class="no">${f.no}</span><span class="text">${escapeHtml(f.text)}` +
          `${f.detail ? `<small>${escapeHtml(f.detail)}</small>` : ''}</span><span class="pts">${f.points ? `−${f.points}` : '0'}</span></li>`,
      )
      .join('');
    const review = r.review.map((reason) => `<p class="review">לבדיקה ידנית: ${escapeHtml(reason)}</p>`).join('');
    return `<article class="card${r.review.length ? ' needs-review' : ''}">
  ${shot}
  <div class="body">
    <header><h2>${escapeHtml(r.id)}${r.students?.length ? `<small>${r.students.map(escapeHtml).join(', ')}</small>` : ''}</h2><span class="grade">${grade ?? '–'}</span></header>
    ${r.edited || r.checked ? `<p class="edited">${[r.checked ? 'נבדק' : '', r.edited ? 'נערך ידנית' : '', r.manualGrade !== undefined ? 'ציון ידני' : ''].filter(Boolean).join(' · ')}</p>` : ''}
    ${review}
    ${flags ? `<ul>${flags}</ul>` : grade === undefined ? '' : '<p class="ok">ללא הערות</p>'}
    <a class="feedback" href="feedback/${encodeURIComponent(r.id)}.txt">משוב לסטודנט</a>
  </div>
</article>`;
  });

  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(exercise.title)} – סיכום</title>
<style>
  :root { --bg: #f5f5f4; --card: #fff; --text: #1c1917; --muted: #78716c; --line: #e7e5e4; --bad: #b91c1c; --warn: #b45309; --good: #15803d; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font-family: system-ui, "Segoe UI", Arial, sans-serif; background: var(--bg); color: var(--text); }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .stats { margin: 0 0 20px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
  .card.needs-review { border-color: var(--warn); box-shadow: 0 0 0 2px #fde68a; }
  .card img, .no-shot { display: block; width: 100%; height: 190px; object-fit: cover; object-position: top; border-bottom: 1px solid var(--line); }
  .no-shot { display: grid; place-items: center; color: var(--muted); }
  .body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
  header { display: flex; justify-content: space-between; align-items: baseline; }
  h2 { margin: 0; font-size: 17px; font-variant-numeric: tabular-nums; }
  .grade { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  li { display: grid; grid-template-columns: 28px 1fr auto; gap: 8px; font-size: 14px; line-height: 1.4; }
  .no { color: var(--muted); font-variant-numeric: tabular-nums; }
  .pts { font-weight: 600; white-space: nowrap; }
  li.deduct .pts { color: var(--bad); }
  li.note { color: var(--muted); }
  small { display: block; color: var(--muted); font-size: 12px; word-break: break-word; }
  .review { margin: 0; color: var(--warn); font-size: 14px; }
  .ok { margin: 0; color: var(--good); }
  .edited { margin: 0; font-size: 13px; font-weight: 600; color: #1d4ed8; }
  .feedback { margin-top: auto; font-size: 13px; color: #1d4ed8; }
</style>
</head>
<body>
<h1>${escapeHtml(exercise.title)}</h1>
<p class="stats">${results.some((r) => r.edited) ? `${results.filter((r) => r.edited).length} נערכו ידנית · ` : ''}${results.length} הגשות${results.some((r) => r.group) ? ` (${results.reduce((n, r) => n + (r.students?.length || 1), 0)} סטודנטים)` : ''} · ממוצע ${average} · ${reviewCount} לבדיקה ידנית · טבלת הערות גרסה ${exercise.commentsVersion}</p>
<main class="grid">
${cards.join('\n')}
</main>
</body>
</html>
`;
}
