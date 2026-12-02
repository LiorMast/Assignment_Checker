import { test, expect, type Locator, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { C } from '../exercises/ex1/comments';
import { exercises } from '../exercises/registry';
import { applyEdits, type GradeEdits } from '../grader/apply-edits';
import { gradeOf } from '../grader/grade';
import { writeWorkbook } from '../grader/output';
import type { StudentResult } from '../grader/types';
import { ex1Results, makeDataRoot } from './test-fixtures';
import { startTestServer } from './test-server';

const ex = exercises.ex1;
const no = (key: keyof typeof C) => C[key].no;
const fmt = (n: number | undefined) => (n === undefined ? '–' : String(Math.round(n * 100) / 100));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A group's row and a field in it, by data-k: the selectors of the standalone viewer's test, which this replaces. */
function gradesTab(page: Page) {
  const item = (name: string) => page.locator('.item').filter({ has: page.locator('.name', { hasText: name }) });
  const field = (name: string, k: string) => item(name).locator(`[data-k="${k}"]`);
  // The page redraws a tick after a change (scheduleRender). A person never types within that tick; the test
  // waits for it, so a redraw never lands between filling a field and leaving it.
  const settle = () => page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve)));
  const fill = async (locator: Locator, value: string) => {
    await settle();
    await locator.fill(value);
  };
  const change = async (name: string, k: string, value: string) => {
    await fill(field(name, k), value);
    await field(name, k).press('Tab');
  };
  return { item, field, change, fill };
}

const editsFile = (root: string) => path.join(root, 'manual-submissions', 'ex1', 'grade-edits.json');
function readEdits(root: string): GradeEdits | undefined {
  try {
    return JSON.parse(fs.readFileSync(editsFile(root), 'utf8')) as GradeEdits;
  } catch {
    return undefined;
  }
}
const writeResults = (root: string, results: StudentResult[]) => fs.writeFileSync(path.join(root, 'results', 'ex1', 'results.json'), JSON.stringify(results, null, 2));

test.describe('grades tab', () => {
  test('edits made in the page are saved and applied', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    // The screenshot the fixture writes, named on the result as the reporter does.
    const results = ex1Results();
    results[0].screenshot = 'cgroup01.jpg';
    writeResults(root, results);
    const server = await startTestServer(root);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('dialog', (d) => d.accept());
      const { item, field, change, fill } = gradesTab(page);

      // A deep link opens that group.
      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup02`);
      await expect(item('cgroup02')).toHaveClass(/open/);
      await expect(page.locator('.item.open')).toHaveCount(1);
      await expect(page.locator('#download')).toHaveAttribute('href', '/api/exercises/ex1/grades.xlsx');
      await expect(page.locator('#download-publish')).toHaveAttribute('href', '/api/exercises/ex1/publish.xlsx');

      // The mail's view link is in the row's header; a result without one has none.
      await expect(field('cgroup01', 'view')).toHaveAttribute('href', results[0].viewUrl!);
      await expect(field('cgroup01', 'view')).toHaveAttribute('target', '_blank');
      await expect(field('cgroup02', 'view')).toHaveCount(0);

      await item('cgroup01').locator('.head').click();
      await expect(page).toHaveURL(/#\/ex\/ex1\/grades\/cgroup01$/);
      // The group body: the screenshot, the graded copy and the group page.
      await expect(field('cgroup01', 'shot').locator('img')).toHaveAttribute('src', '/files/results/ex1/screenshots/cgroup01.jpg');
      await expect(field('cgroup01', 'preview')).toHaveAttribute('href', `/preview/ex1/${results[0].id}/`);
      await expect(field('cgroup01', 'group-page')).toHaveAttribute('href', '#/groups/cgroup01');

      await change('cgroup01', `pts-${no('NO_HEADER')}`, '4');
      await change('cgroup01', `detail-${no('FEW_BOXES')}`, 'חסרה 1');
      await field('cgroup01', `toggle-${no('BOX_NO_LIST')}`).click();
      await fill(field('cgroup01', 'add'), String(no('NO_RTL')));
      await field('cgroup01', 'add').press('Enter');
      await expect(field('cgroup01', `pts-${no('NO_RTL')}`)).toBeVisible();
      // Clicking a comment's text in a group opens the comments table on that comment alone: the edit applies to everyone.
      await field('cgroup01', `ce-${no('NO_RTL')}`).click();
      await expect(page.locator('#pool-rows tr')).toHaveCount(1);
      await expect(page.locator(`#pool [data-k="ct-${no('NO_RTL')}"]`)).toBeFocused();
      await fill(page.locator(`#pool [data-k="ct-${no('NO_RTL')}"]`), 'נוסח חדש');
      await page.locator(`#pool [data-k="ct-${no('NO_RTL')}"]`).press('Tab');
      await page.click('#pool-close');
      await expect(item('cgroup01').getByText('נוסח חדש')).toBeVisible();

      // Only one row is open at a time; "checked and next" opens the next unchecked group.
      await field('cgroup01', 'check-next').click();
      await expect(item('cgroup01')).not.toHaveClass(/open/);
      await expect(item('cgroup02')).toHaveClass(/open/);
      await expect(field('cgroup01', 'check')).toHaveAttribute('aria-pressed', 'true');
      await item('cgroup02').locator('.head').click();
      await item('cgroup02').locator('.head').click();
      await field('cgroup02', 'rv-0').click();
      await field('cgroup02', 'graded').click();
      await fill(field('cgroup02', 'note'), 'לבדוק שוב');
      await field('cgroup02', 'note').press('Enter');
      await expect(item('cgroup02').getByText('לבדוק שוב')).toBeVisible();

      await item('444444442').locator('.head').click();
      await expect(page.locator('.item.open')).toHaveCount(1);
      await change('444444442', 'grade', '95');

      await page.click('#open-pool');
      await fill(page.locator('#pool-new-text'), 'הערה ידנית');
      await fill(page.locator('#pool-new-points'), '3');
      await page.click('#pool-add button[type=submit]');
      await fill(page.locator(`#pool [data-k="cp-${no('NO_HEADER')}"]`), '6');
      await page.locator(`#pool [data-k="cp-${no('NO_HEADER')}"]`).press('Tab');
      // Sorting the comments table: by number descending puts the new comment (201) first; by use, a used one.
      await page.click('#pool th[data-sort=no] button');
      await expect(page.locator('#pool-rows .c-no').first()).toHaveText('201');
      await page.click('#pool th[data-sort=uses] button');
      await expect(page.locator('#pool th[data-sort=uses]')).toHaveAttribute('aria-sort', 'descending');
      await expect(page.locator('#pool-rows .uses').first()).toContainText('קבוצ');
      await page.click('#pool-close');
      await fill(field('444444442', 'add'), '201');
      await field('444444442', 'add').press('Enter');
      await expect(field('444444442', 'pts-201')).toBeVisible();

      // Undo and redo the last step.
      await page.click('#undo');
      await expect(field('444444442', 'pts-201')).toHaveCount(0);
      await page.click('#redo');
      await expect(field('444444442', 'pts-201')).toBeVisible();

      // Every change is saved by itself: the file ends up with all of them.
      const expected: GradeEdits = {
        version: 1,
        groups: {
          cgroup01: { flags: { [no('NO_HEADER')]: { points: 4 }, [no('FEW_BOXES')]: { detail: 'חסרה 1' }, [no('BOX_NO_LIST')]: null, [no('NO_RTL')]: {} }, checked: true },
          cgroup02: { dismissed: ['הבדיקה האוטומטית לא הושלמה: timeout'], graded: true, notes: ['לבדוק שוב'] },
          '444444442': { grade: 95, flags: { 201: {} } },
        },
        comments: { [no('NO_HEADER')]: { points: 6 }, [no('NO_RTL')]: { text: 'נוסח חדש' }, 201: { text: 'הערה ידנית', points: 3 } },
      };
      await expect.poll(() => readEdits(root), { timeout: 15_000 }).toEqual(expected);
      await expect(page.locator('#status')).toContainText('נשמר');

      // The page shows what the pipeline computes from the saved file.
      const applied = applyEdits(ex1Results(), ex.comments, readEdits(root)!);
      expect(applied.results.map((r) => fmt(gradeOf(r)))).toEqual([100 - 4 - 6 - C.NO_RTL.points, 100 - C.NO_RTL.points, 95].map(fmt));
      const grades = Object.fromEntries(applied.results.map((r) => [r.group ?? r.id, fmt(gradeOf(r))]));
      const shown = await page.locator('.item').evaluateAll((items) =>
        Object.fromEntries(items.map((i) => [i.querySelector('.name > span')!.textContent, i.querySelector('.grade')!.textContent])),
      );
      expect(shown).toEqual(grades);
      // The reports are rebuilt from the saved edits.
      await expect(page.locator('#status')).toContainText('הדוחות עודכנו', { timeout: 15_000 });
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  test("new results don't discard changes not yet saved", async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startTestServer(root);
    let release = () => {};
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const { item, change } = gradesTab(page);
      // The save is held on its way to the server.
      const released = new Promise<void>((resolve) => (release = resolve));
      const bodies: { patch: GradeEdits }[] = [];
      await page.route('**/api/exercises/ex1/edits', async (route) => {
        bodies.push(route.request().postDataJSON());
        await released;
        await route.continue();
      });

      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      await change('cgroup01', 'grade', '88');
      await expect.poll(() => bodies.length).toBe(1);

      // New automatic results: 444444442 now has a comment.
      const results = ex1Results();
      results[2].flags.push({ key: 'NO_RTL', no: no('NO_RTL'), text: C.NO_RTL.text, points: C.NO_RTL.points });
      writeResults(root, results);
      await expect(page.locator('#results-banner')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#results-banner')).toContainText('תוצאות בדיקה חדשות');
      // Until the refresh, the page keeps the results it had, and the typed grade.
      await expect(item('444444442').locator('.grade')).toHaveText('100');
      await expect(item('cgroup01').locator('.grade')).toHaveText('88');

      release();
      expect(bodies[0].patch.groups?.cgroup01?.grade).toBe(88);
      await expect.poll(() => readEdits(root)?.groups?.cgroup01?.grade, { timeout: 10_000 }).toBe(88);
      await page.locator('#results-banner').getByRole('button', { name: 'רענון' }).click();
      await expect(page.locator('#results-banner')).toBeHidden();
      await expect(item('444444442').locator('.grade')).toHaveText(fmt(100 - C.NO_RTL.points));
      await expect(item('cgroup01').locator('.grade')).toHaveText('88');

      // Once the tab is left, its event listeners are gone: new results don't reach it.
      await page.goto(`${server.url}/#/ex/ex1/steps`);
      await expect(page.locator('[data-step=fetch]')).toBeVisible();
      const loads: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/api/exercises/ex1/grades')) loads.push(r.url());
      });
      results[2].review.push('סיבה חדשה');
      writeResults(root, results);
      await sleep(3500);
      expect(loads).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      release();
      await server.stop();
    }
  });

  test('Excel changes banner imports them', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    // grades.xlsx changed in Excel: BOX_NO_LIST taken out of cgroup01's numbers.
    const file = path.join(root, 'results', 'ex1', 'grades.xlsx');
    await writeWorkbook(file, ex, ex1Results());
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet(ex.sheetName)!;
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      if (String(row.getCell(5).value ?? '') === 'cgroup01' || String(row.getCell(1).value ?? '') === 'cgroup01') row.getCell(3).value = `${no('NO_HEADER')},${no('FEW_BOXES')}`;
    }
    await workbook.xlsx.writeFile(file);
    const server = await startTestServer(root);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('dialog', (d) => d.accept());
      const { field } = gradesTab(page);

      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      const banner = page.locator('#excel');
      await expect(banner).toContainText('בקובץ grades.xlsx יש שינויים שנעשו ב-Excel');
      await expect(banner).toContainText('cgroup01');
      await expect(banner).toContainText(String(no('BOX_NO_LIST')));
      await expect(field('cgroup01', `pts-${no('BOX_NO_LIST')}`)).toBeVisible();

      await banner.getByRole('button', { name: 'ייבוא השינויים' }).click();
      await expect(banner).toBeHidden();
      await expect(field('cgroup01', `pts-${no('BOX_NO_LIST')}`)).toHaveCount(0);
      await expect(field('cgroup01', `toggle-${no('BOX_NO_LIST')}`)).toHaveText('החזרה');
      expect(readEdits(root)?.groups?.cgroup01?.flags?.[no('BOX_NO_LIST')]).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});
