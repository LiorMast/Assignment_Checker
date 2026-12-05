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
import { ex1Results, makeDataRoot, rosterFixture, writeGroupsXlsx } from './test-fixtures';
import { startTestServer, type TestServer } from './test-server';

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

/** Another device's save: grade-edits.json written whole (temp file, then rename, as the server does). */
function writeEdits(root: string, edits: GradeEdits): void {
  const file = editsFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(edits, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** Records every toast the page shows (each disappears after 2.6 s); call before page.goto. */
async function recordToasts(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { toasts: string[] }).toasts = []);
    new MutationObserver((records) => {
      for (const r of records) {
        if ((r.target as Element).id === 'toast' && r.addedNodes.length) seen.push(r.addedNodes[0].textContent ?? '');
      }
    }).observe(document, { subtree: true, childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { toasts: string[] }).toasts);
}
const fromAnotherDevice = (toasts: string[]) => toasts.filter((t) => t.includes('במכשיר אחר'));

test.describe('grades tab', () => {
  // A test that times out never reaches its own `finally`: the servers it started are stopped here too.
  const servers: TestServer[] = [];
  const startServer = async (root: string) => {
    const server = await startTestServer(root);
    servers.push(server);
    return server;
  };
  test.afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  test('edits made in the page are saved and applied', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    // The screenshot the fixture writes, named on the result as the reporter does.
    const results = ex1Results();
    results[0].screenshot = 'cgroup01.jpg';
    writeResults(root, results);
    const server = await startServer(root);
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
      // Several numbers, separated by commas: exactly those comments.
      await fill(page.locator('#pool-search'), `${no('NO_HEADER')}, #201,`);
      await expect(page.locator('#pool-rows tr')).toHaveCount(2);
      await expect(page.locator(`#pool-rows [data-k="ct-${no('NO_HEADER')}"]`)).toBeVisible();
      await expect(page.locator('#pool-rows [data-k="ct-201"]')).toBeVisible();
      await fill(page.locator('#pool-search'), '');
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
    const server = await startServer(root);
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
    const server = await startServer(root);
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

  test('while grades.xlsx is open in Excel, import and discard wait until it is closed', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const file = path.join(root, 'results', 'ex1', 'grades.xlsx');
    await writeWorkbook(file, ex, ex1Results());
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet(ex.sheetName)!;
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      if (String(row.getCell(5).value ?? '') === 'cgroup01') row.getCell(3).value = `${no('NO_HEADER')},${no('FEW_BOXES')}`;
    }
    await workbook.xlsx.writeFile(file);
    const lock = path.join(root, 'results', 'ex1', '~$grades.xlsx');
    fs.writeFileSync(lock, '');
    const server = await startServer(root);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${server.url}/#/ex/ex1/grades`);
    const banner = page.locator('#excel');
    await expect(banner).toContainText('פתוח ב-Excel');
    const importButton = banner.getByRole('button', { name: 'ייבוא השינויים' });
    const discardButton = banner.getByRole('button', { name: 'ביטול השינויים ב-Excel' });
    await expect(importButton).toBeDisabled();
    await expect(discardButton).toBeDisabled();
    // Excel closed: the banner is read again and the buttons work.
    fs.rmSync(lock);
    await expect(banner).not.toContainText('פתוח ב-Excel', { timeout: 10_000 });
    await expect(importButton).toBeEnabled();
    await expect(discardButton).toBeEnabled();
    await importButton.click();
    await expect(banner).toBeHidden();
    expect(readEdits(root)?.groups?.cgroup01?.flags?.[no('BOX_NO_LIST')]).toBeNull();
    expect(errors).toEqual([]);
  });

  test('an edit saved on another device is loaded, and the undo history is cleared', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startServer(root);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const toasts = await recordToasts(page);
      const { item, change } = gradesTab(page);
      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      await change('cgroup01', 'grade', '88');
      await expect.poll(() => readEdits(root)?.groups?.cgroup01?.grade, { timeout: 10_000 }).toBe(88);
      await expect(page.locator('#undo')).toBeEnabled();

      // Another device gives 444444442 a grade; the file watcher reports it.
      writeEdits(root, { ...readEdits(root)!, groups: { ...readEdits(root)!.groups, '444444442': { grade: 70 } } });
      await expect(item('444444442').locator('.grade')).toHaveText('70', { timeout: 10_000 });
      await expect(item('cgroup01').locator('.grade')).toHaveText('88');
      // Undoing would put the value from before the load back: the history is gone, and the toast says so.
      await expect(page.locator('#undo')).toBeDisabled();
      expect(fromAnotherDevice(await toasts())).toEqual(['444444442 שונתה במכשיר אחר – נטענה מחדש · אי אפשר לבטל שינויים מלפני הטעינה']);
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  test('a refused save: the server value wins for that group, the other changes are saved', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startServer(root);
    let release = () => {};
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const toasts = await recordToasts(page);
      const { item, change } = gradesTab(page);
      // The first save is held on its way, so another device's save of the same group gets there first.
      const released = new Promise<void>((resolve) => (release = resolve));
      const bodies: { patch: GradeEdits; base: GradeEdits }[] = [];
      await page.route('**/api/exercises/ex1/edits', async (route) => {
        bodies.push(route.request().postDataJSON());
        if (bodies.length === 1) await released;
        await route.continue();
      });

      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      await change('cgroup01', 'grade', '88');
      await expect.poll(() => bodies.length).toBe(1);
      await item('444444442').locator('.head').click();
      await change('444444442', 'grade', '77');
      writeEdits(root, { version: 1, groups: { cgroup01: { grade: 60 } } });
      // The watcher reports the file while this page's save is pending: nothing is loaded over the change.
      await sleep(3000);
      await expect(item('cgroup01').locator('.grade')).toHaveText('88');

      release();
      // The server refuses the patch (409): its cgroup01 wins, and 444444442 is sent again and saved.
      await expect(item('cgroup01').locator('.grade')).toHaveText('60', { timeout: 10_000 });
      await expect.poll(() => readEdits(root), { timeout: 10_000 }).toEqual({ version: 1, groups: { cgroup01: { grade: 60 }, '444444442': { grade: 77 } } });
      expect(bodies[0].patch.groups).toEqual({ cgroup01: { grade: 88 } });
      expect(bodies.at(-1)!.patch.groups).toEqual({ '444444442': { grade: 77 } });
      await expect(item('444444442').locator('.grade')).toHaveText('77');
      await expect(page.locator('#undo')).toBeDisabled();
      await expect(page.locator('#status')).toContainText('נשמר');
      // The echoes that follow (the watcher, the reload after the save) bring no second notice.
      await sleep(2500);
      expect(fromAnotherDevice(await toasts())).toEqual(['cgroup01 שונתה במכשיר אחר – נטענה מחדש · אי אפשר לבטל שינויים מלפני הטעינה']);
      expect(errors).toEqual([]);
    } finally {
      release();
      await server.stop();
    }
  });

  test("the echo of the page's own save is no change: undo still works", async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startServer(root);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const toasts = await recordToasts(page);
      const { item, change } = gradesTab(page);
      // Every load gets the saved edits in another stored form with the same meaning: keys in reverse order,
      // empty lists, and an entry for an automatic comment that changes nothing.
      let loads = 0;
      let reshaped = 0;
      await page.route('**/api/exercises/ex1/grades', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const group = body.edits.groups?.cgroup01;
        if (group) {
          body.edits.groups.cgroup01 = Object.fromEntries(
            Object.entries({ ...group, dismissed: [], notes: [], flags: { ...group.flags, [no('NO_HEADER')]: {} } }).reverse(),
          );
          reshaped++;
        }
        loads++;
        await route.fulfill({ response, json: body });
      });

      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      const before = await item('cgroup01').locator('.grade').textContent();
      const loadsBefore = loads;
      await change('cgroup01', 'grade', '88');
      await expect(page.locator('#status')).toContainText('נשמר');
      // The echoes of the save: the server's own change event, then the file watcher's.
      await expect.poll(() => loads - loadsBefore, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      await sleep(500);
      expect(reshaped).toBeGreaterThan(0);
      await expect(item('cgroup01').locator('.grade')).toHaveText('88');

      await page.click('#undo');
      await expect(item('cgroup01').locator('.grade')).toHaveText(before!);
      await expect.poll(() => readEdits(root)?.groups?.cgroup01, { timeout: 10_000 }).toBeUndefined();
      expect(fromAnotherDevice(await toasts())).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  test('a save that failed is retried', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startServer(root);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const { change } = gradesTab(page);
      let attempts = 0;
      await page.route('**/api/exercises/ex1/edits', async (route) => {
        if (attempts++ === 0) await route.abort('failed');
        else await route.continue();
      });
      await page.goto(`${server.url}/#/ex/ex1/grades/cgroup01`);
      await change('cgroup01', 'grade', '88');
      await expect(page.locator('#status')).toContainText('ננסה שוב');
      await expect(page.locator('#status')).toHaveClass(/error/);
      await expect(page.locator('#status')).toContainText('נשמר', { timeout: 10_000 });
      expect(readEdits(root)?.groups?.cgroup01).toEqual({ grade: 88 });
      expect(attempts).toBe(2);
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});

test.describe('groups page', () => {
  const servers: TestServer[] = [];
  test.afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  test('import and move a student', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'), { roster: false });
    await writeGroupsXlsx(path.join(root, 'groups.xlsx'), rosterFixture().groups);
    const server = await startTestServer(root);
    servers.push(server);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${server.url}/#/groups`);
    await expect(page.getByText('רשימת הקבוצות נקראת מ-groups.xlsx')).toBeVisible();
    await page.locator('#import-card').getByRole('button', { name: 'ייבוא', exact: true }).click();
    const dialog = page.locator('dialog.import-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'ייבוא', exact: true }).click();
    // The list also shows before the import (read from the xlsx): the card going away means the import is done.
    await expect(page.locator('#import-card')).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-group="cgroup01"]')).toContainText('בר ברק');
    expect(fs.existsSync(path.join(root, 'roster.json'))).toBe(true);

    // Search narrows the list.
    await page.getByRole('searchbox').fill('gal.golan');
    await expect(page.locator('[data-group]')).toHaveCount(1);
    await page.getByRole('searchbox').fill('');
    await expect(page.locator('[data-group]')).toHaveCount(2);

    await page.locator('[data-group="cgroup01"] h2 a').click();
    const card = page.locator('article[data-id="222222226"]');
    await card.locator('select[name="to"]').selectOption('cgroup02');
    await card.locator('select[name="exercise"]').selectOption('ex2');
    await card.getByRole('button', { name: 'העבר' }).click();
    await expect(page.locator('article[data-id="222222226"]')).toHaveCount(0);

    await page.goto(`${server.url}/#/groups`);
    await expect(page.locator('[data-group="cgroup02"] li[data-id="222222226"]')).toBeVisible();
    await expect(page.locator('[data-group="cgroup01"] li[data-id="222222226"]')).toHaveCount(0);
    const saved = JSON.parse(fs.readFileSync(path.join(root, 'roster.json'), 'utf8'));
    expect(saved.moves).toHaveLength(1);
    expect(saved.moves[0]).toMatchObject({ exercise: 'ex2', from: 'cgroup01', to: 'cgroup02' });
    expect(errors).toEqual([]);
  });

  test('a newer groups.xlsx shows the warning and the import dialog lists the differences', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const groups = rosterFixture().groups;
    await writeGroupsXlsx(path.join(root, 'groups.xlsx'), [groups[0], { group: 'cgroup02', students: [] }]);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(root, 'groups.xlsx'), later, later);
    const server = await startTestServer(root);
    servers.push(server);
    await page.goto(`${server.url}/#/groups`);
    await expect(page.locator('.warning')).toContainText('groups.xlsx');
    await page.getByRole('button', { name: 'ייבוא מ-groups.xlsx' }).click();
    const dialog = page.locator('dialog.import-dialog');
    await expect(dialog.locator('input[type=checkbox]')).toHaveCount(1);
    await expect(dialog).toContainText('עוזב/ת');
    await expect(dialog.locator('select[name="exercise"]')).toHaveValue('ex2');
  });
});

test.describe('group page', () => {
  const servers: TestServer[] = [];
  test.afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  test('hand-added zip', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startTestServer(root);
    servers.push(server);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${server.url}/#/groups/cgroup01`);
    const block = page.locator('[data-ex="ex1"]');
    await expect(block).toBeVisible();
    // What came in: the grade, the late mark and the violation, the students, the comments, the screenshot.
    await expect(block).toContainText('הוגש באיחור');
    await expect(block.locator('[data-role="grade"]')).toHaveText(/\d/);
    await expect(page.getByText('אביב אלון').first()).toBeVisible();
    await expect(block.locator('img[src="/files/results/ex1/screenshots/cgroup01.jpg"]')).toHaveCount(1);
    await block.locator('details.mail summary').click();
    await expect(block.locator('details.mail pre')).toContainText('מצורפת ההגשה של cgroup01');
    await expect(block.getByRole('link', { name: 'עריכה בציונים' })).toHaveAttribute('href', '#/ex/ex1/grades/cgroup01');

    // Upload a zip with a Hebrew name through the file input.
    await block.locator('input[type=file][name="zip"]').setInputFiles({
      name: 'הגשה סופית (1).zip',
      mimeType: 'application/zip',
      buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('zip body')]),
    });
    await expect(block.locator('[data-role="manual-zip"]')).toHaveText('הגשה_סופית__1_.zip');
    await expect(block.getByRole('button', { name: 'בדיקה של cgroup01' })).toBeVisible();
    expect(fs.existsSync(path.join(root, 'manual-submissions', 'ex1', 'cgroup01', 'הגשה_סופית__1_.zip'))).toBe(true);

    // Students graded apart (the saved file and the mark on the block), then a mail sender.
    await block.locator('input[data-keep="222222226"]').uncheck();
    await block.getByRole('button', { name: 'שמירת חברי הקבוצה' }).click();
    await expect(block.getByText('שונים מהרשימה הנוכחית')).toBeVisible();
    expect(JSON.parse(fs.readFileSync(path.join(root, 'manual-submissions', 'ex1', 'group-members.json'), 'utf8'))).toEqual({ cgroup01: ['111111118'] });
    await block.locator('input[name="sender"]').fill('Someone@Example.com');
    await block.getByRole('button', { name: 'הוספת שולח' }).click();
    await expect(block.locator('[data-sender="someone@example.com"]')).toBeVisible();

    // Delete the hand-added submission.
    page.once('dialog', (d) => void d.accept());
    await block.getByRole('button', { name: 'מחיקת ההגשה הידנית' }).click();
    await expect(block.locator('[data-role="manual-zip"]')).toHaveCount(0);
    expect(fs.existsSync(path.join(root, 'manual-submissions', 'ex1', 'cgroup01'))).toBe(false);
    expect(errors).toEqual([]);
  });

  test("each exercise's block offers that exercise's own members; saving it unchanged keeps the split", async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    // D was in cgroup01 in ex1 (and graded apart there) and moved to cgroup02 from ex2.
    const roster = rosterFixture();
    const d = { name: 'דנה דגן', id: '555555552', email: 'dana.dagan@example.com' };
    roster.groups[1].students.push(d);
    roster.moves.push({ student: d, from: 'cgroup01', to: 'cgroup02', exercise: 'ex2', at: '2026-11-20T10:00:00.000Z' });
    fs.writeFileSync(path.join(root, 'roster.json'), JSON.stringify(roster, null, 2));
    const members = path.join(root, 'manual-submissions', 'ex1', 'group-members.json');
    fs.mkdirSync(path.dirname(members), { recursive: true });
    fs.writeFileSync(members, JSON.stringify({ cgroup01: ['111111118', '222222226'] }));
    const server = await startTestServer(root);
    servers.push(server);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    // Each exercise's membership before group-members.json is applied.
    const detail = await (await fetch(`${server.url}/api/groups/cgroup01`)).json();
    const base = (ex: string) => detail.exercises.find((e: { exercise: string }) => e.exercise === ex).baseMembers.map((s: { id: string }) => s.id);
    expect(base('ex1')).toEqual(['111111118', '222222226', '555555552']);
    expect(base('ex2')).toEqual(['111111118', '222222226']);

    await page.goto(`${server.url}/#/groups/cgroup01`);
    const ex1 = page.locator('[data-ex="ex1"]');
    await expect(ex1.locator('input[data-keep]')).toHaveCount(3);
    await expect(ex1.locator('input[data-keep="111111118"]')).toBeChecked();
    await expect(ex1.locator('input[data-keep="222222226"]')).toBeChecked();
    await expect(ex1.locator('input[data-keep="555555552"]')).not.toBeChecked();
    await expect(page.locator('[data-ex="ex2"] input[data-keep]')).toHaveCount(2);
    // Saving ex1 as it is keeps D graded apart there.
    const saved = page.waitForResponse((r) => r.url().includes('/api/exercises/ex1/group-members'));
    await ex1.getByRole('button', { name: 'שמירת חברי הקבוצה' }).click();
    expect((await saved).status()).toBe(200);
    expect(JSON.parse(fs.readFileSync(members, 'utf8'))).toEqual({ cgroup01: ['111111118', '222222226'] });

    // cgroup02 had one student in ex1 (D joined it later): nothing to split there.
    await page.goto(`${server.url}/#/groups/cgroup02`);
    await expect(page.locator('[data-ex="ex2"] input[data-keep]')).toHaveCount(2);
    await expect(page.locator('[data-ex="ex1"] input[data-keep]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('the roster editor edits, adds and removes students', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const server = await startTestServer(root);
    servers.push(server);
    await page.goto(`${server.url}/#/groups/cgroup02`);
    const roster = () => JSON.parse(fs.readFileSync(path.join(root, 'roster.json'), 'utf8')).groups.find((g: { group: string }) => g.group === 'cgroup02').students;
    const card = page.locator('article[data-id="333333334"]');
    await card.locator('input[name="email"]').fill('New@Example.com');
    await card.getByRole('button', { name: 'שמירת פרטים' }).click();
    await expect.poll(() => roster()[0].email).toBe('new@example.com');
    // The page redraws after the save: typing into the add form before that would be wiped.
    await expect(card.locator('p').first()).toContainText('new@example.com');
    const add = page.locator('[data-role="add-student"]');
    await add.locator('input[name="name"]').fill('דנה דגן');
    await add.locator('input[name="id"]').fill('555555552');
    await add.getByRole('button', { name: 'הוספת סטודנט' }).click();
    await expect(page.locator('article[data-id="555555552"]')).toBeVisible();
    page.once('dialog', (d) => void d.accept());
    await page.locator('article[data-id="555555552"]').getByRole('button', { name: 'הסרה' }).click();
    await expect(page.locator('article[data-id="555555552"]')).toHaveCount(0);
    expect(roster().map((s: { id: string }) => s.id)).toEqual(['333333334']);
  });

  test('the submissions tab lists the groups', async ({ page }, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    fs.mkdirSync(path.join(root, 'manual-submissions', 'ex1', 'cgroup05'), { recursive: true });
    const server = await startTestServer(root);
    servers.push(server);
    await page.goto(`${server.url}/#/ex/ex1/submissions`);
    const row = page.locator('tr[data-group="cgroup01"]');
    await expect(row).toContainText('באיחור');
    await expect(row).toContainText('הוגש באיחור (06.11.2026, 11:30)');
    await row.getByRole('link', { name: 'cgroup01' }).click();
    await expect(page).toHaveURL(/#\/groups\/cgroup01$/);
    await page.goBack();
    await expect(page.locator('tr[data-group="cgroup05"]')).toContainText('ידנית');
  });
});
