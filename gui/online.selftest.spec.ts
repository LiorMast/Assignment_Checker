import { test, expect } from '@playwright/test';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { C } from '../exercises/ex1/comments';
import { exercises } from '../exercises/registry';
import type { GradeEdits } from '../grader/apply-edits';
import { shownValue } from '../grader/google-sheets';
import { keepOnlineRows, newTabIndex, normalizeGrid, publishDiff, publishedValues, publishRequests } from '../grader/online-sheet';
import { publishGrid } from '../grader/output';
import { spreadsheetIdOf } from '../grader/settings';
import { compareSheet, type Grid } from '../grader/sheet-changes';
import { ex1Results, makeDataRoot } from './test-fixtures';
import { startTestServer, type TestServer } from './test-server';
import { startFakeSheets, type FakeSheets } from './test-sheets';

const ex = exercises.ex1;
const no = (key: keyof typeof C) => C[key].no;
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const TAB = ex.sheetName;
const EMAIL = 'grader@course-test.iam.gserviceaccount.com';
const GRADER = { 'X-Grader': '1', 'Content-Type': 'application/json' };

test.describe('online sheet (pure parts)', () => {
  test('a spreadsheet link or a bare ID gives the ID', () => {
    expect(spreadsheetIdOf(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=255010993#gid=255010993`)).toBe(SHEET_ID);
    expect(spreadsheetIdOf(SHEET_ID)).toBe(SHEET_ID);
    expect(spreadsheetIdOf('https://example.com/spreadsheets')).toBeUndefined();
    expect(spreadsheetIdOf('')).toBeUndefined();
  });

  test('cells are read as shown: "205,105" stays two comments, plain numbers become numbers', () => {
    expect(shownValue('205,105')).toBe('205,105');
    expect(shownValue(' 92 ')).toBe(92);
    expect(shownValue('92.5')).toBe(92.5);
    expect(shownValue('5 לכל פריט (עד 10)')).toBe('5 לכל פריט (עד 10)');
    expect(shownValue('')).toBeUndefined();
  });

  test('a new tab goes after the exercise before it, else before the next one', () => {
    const tab = (title: string, index: number) => ({ title, index, sheetId: index, rowCount: 1000 });
    const tabs = [tab('ציוני מטלה 1', 0), tab(' ציוני מטלה 3', 1), tab('סהכ מטלות', 2)];
    expect(newTabIndex(tabs, 'ציוני מטלה 2')).toBe(1);
    expect(newTabIndex(tabs, 'ציוני מטלה 4')).toBe(2);
    expect(newTabIndex([tab('ציוני מטלה 3', 0)], 'ציוני מטלה 1')).toBe(0);
    expect(newTabIndex([tab('סהכ', 0)], 'ציוני מטלה 1')).toBe(1);
  });

  test('publishing clears the rows the tab had below the new data, and never column D', () => {
    const grid = publishGrid(ex, ex1Results());
    const requests = publishRequests(grid, { existing: { sheetId: 7, title: TAB, index: 0, rowCount: 1000 }, oldRows: 40 }) as { updateCells?: { range: Record<string, number>; rows: unknown[] } }[];
    const ranges = requests.filter((r) => r.updateCells).map((r) => r.updateCells!.range);
    expect(ranges).toEqual([
      { sheetId: 7, startRowIndex: 0, endRowIndex: 40, startColumnIndex: 0, endColumnIndex: 3 },
      { sheetId: 7, startRowIndex: 0, endRowIndex: 40, startColumnIndex: 4, endColumnIndex: 7 },
    ]);
  });

  test('per-student rows: a group is read from its students, and students that differ block', () => {
    const results = ex1Results();
    const sheet = publishedValues(publishGrid(ex, results));
    const base = { automatic: results, comments: ex.comments, edits: undefined };
    expect(compareSheet(sheet, ex, base, base)).toEqual({ groups: [], comments: [], warnings: [] });
    sheet[2][2] = `${no('NO_HEADER')}`; // 111111118 only, 222222226 keeps the group's comments
    const changes = compareSheet(sheet, ex, base, base);
    expect(changes.groups).toEqual([]);
    expect(changes.blocking).toHaveLength(1);
    expect(changes.blocking![0]).toContain('cgroup01');
  });

  test("online, the sheet's grade wins even when only a comment was changed there", () => {
    const results = ex1Results();
    const sheet = publishedValues(publishGrid(ex, results));
    for (const row of [2, 3]) sheet[row][2] = `${no('NO_HEADER')},${no('FEW_BOXES')}`; // cgroup01's grade cell left as it was
    const base = { automatic: results, comments: ex.comments, edits: undefined };
    const grade = 100 - C.NO_HEADER.points - 3 - 6;
    expect(compareSheet(sheet, ex, base, base).groups).toEqual([{ name: 'cgroup01', removed: [no('BOX_NO_LIST')], added: [] }]);
    expect(compareSheet(sheet, ex, base, base, { sheetGrades: true }).groups).toEqual([{ name: 'cgroup01', removed: [no('BOX_NO_LIST')], added: [], grade }]);
  });

  test("a comment's points changed in the sheet's table count in the grade the comments give", () => {
    const results = ex1Results();
    const base = { automatic: results, comments: ex.comments, edits: undefined };
    const sheet = publishedValues(publishGrid(ex, results));
    // The table online gives NO_HEADER 1 point more; cgroup01's grade cell follows that table.
    const at = sheet.findIndex((row) => row[4] === no('NO_HEADER'));
    sheet[at][6] = C.NO_HEADER.points + 1;
    for (const row of [2, 3]) sheet[row][1] = (sheet[row][1] as number) - 1;
    const changes = compareSheet(sheet, ex, base, base, { sheetGrades: true });
    expect(changes.comments).toEqual([{ no: no('NO_HEADER'), points: C.NO_HEADER.points + 1 }]);
    expect(changes.groups).toEqual([]);
  });

  test("a group's student without a row in the sheet is a warning (publishing adds the row)", () => {
    const results = ex1Results();
    const base = { automatic: results, comments: ex.comments, edits: undefined };
    const sheet = publishedValues(publishGrid(ex, results)).filter((row) => row[0] !== 222222226);
    const changes = compareSheet(sheet, ex, base, base, { sheetGrades: true });
    expect(changes.groups).toEqual([]);
    expect(changes.blocking).toBeUndefined();
    expect(changes.warnings).toEqual([expect.stringContaining('222222226')]);
  });

  test('comments the tab lists but no student has are dropped by a publish', () => {
    const grid = publishGrid(ex, ex1Results());
    const online: Grid = [...publishedValues(grid), [undefined, undefined, undefined, undefined, 1, 'הערה ישנה', 2]];
    expect(keepOnlineRows(grid, online).table).toEqual(grid.table);
  });

  test('rows added online are kept by a publish, with the comments they use', () => {
    const grid = publishGrid(ex, ex1Results());
    const online: Grid = [...publishedValues(grid), [555555556, 'לא הוגש', '201', undefined, 201, 'הערה מהגיליון', 0]];
    const kept = keepOnlineRows(grid, online);
    expect(kept.rows.at(-1)).toEqual([555555556, 'לא הוגש', '201']);
    expect(kept.table.at(-1)).toEqual([201, 'הערה מהגיליון', 0]);
  });

  test("a publish's preview lists only what it would change", () => {
    const grid = publishGrid(ex, ex1Results());
    expect(publishDiff(publishedValues(grid), grid)).toEqual({ newTab: false, rows: [], comments: [] });
    const fresh = publishDiff(undefined, grid);
    expect(fresh.newTab).toBe(true);
    expect(fresh.rows.every((r) => r.added)).toBe(true);
    expect(fresh.rows).toHaveLength(grid.rows.length);

    // Online: one grade and one comment's points changed, numbers written in another order, a row and a comment more.
    const online = publishedValues(grid);
    const [id, grade] = grid.rows[0];
    online[2] = [id, Number(grade) - 5, online[2][2], undefined, ...online[2].slice(4)];
    online[3][6] = 9;
    const listed = online.findIndex((r) => String(r[2] ?? '').includes(','));
    if (listed > 0) online[listed][2] = String(online[listed][2]).split(',').reverse().join(',');
    online.push([555555556, 90, '', undefined, 299, 'הערה ישנה', 1]);
    const diff = publishDiff(online, grid);
    expect(diff.rows).toEqual([
      { id: String(id), grade: [String(Number(grade) - 5), String(grade)] },
      { id: '555555556', removed: true, grade: ['90', ''] },
    ]);
    expect(diff.comments).toEqual([
      { no: grid.table[1][0], points: ['9', String(grid.table[1][2])] },
      { no: 299, removed: true, text: ['הערה ישנה', ''], points: ['1', ''] },
    ]);
  });
});

test.describe('online sheet (control panel)', () => {
  test.describe.configure({ mode: 'serial' });
  let fake: FakeSheets;
  let server: TestServer;
  let dataRoot: string;

  const call = async <T = Record<string, any>>(method: string, route: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await fetch(`${server.url}${route}`, { method, headers: GRADER, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as T };
  };
  const edits = (): GradeEdits => JSON.parse(fs.readFileSync(path.join(dataRoot, 'manual-submissions/ex1/grade-edits.json'), 'utf8'));
  /** The online tab's row of a student (0-based row index). */
  const rowOf = (id: number) => fake.values(TAB).findIndex((row) => row[0] === id);

  test.beforeAll(async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    fs.writeFileSync(path.join(dataRoot, 'google-service-account.json'), JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: privateKey }));
    fake = await startFakeSheets({ publicKey, spreadsheetId: SHEET_ID, title: 'ציוני הקורס', tabs: [{ title: 'ציוני מטלה 2', grid: [['תרגיל 2']] }, { title: 'סהכ מטלות' }] });
    server = await startTestServer(dataRoot, { GRADER_SHEETS_API: fake.url, GRADER_GOOGLE_TOKEN_URL: fake.tokenUrl });
  });
  test.afterAll(async () => {
    await server?.stop();
    await fake?.close();
  });

  test('settings: the key, the links and the connection check', async () => {
    let s = await call('GET', '/api/settings');
    expect(s.body.online).toEqual({ sheet: null, lastYearSheet: null, key: { present: true, email: EMAIL } });
    expect((await call('GET', '/api/exercises/ex1/online')).body).toEqual({ configured: false });
    expect((await call('POST', '/api/exercises/ex1/online/publish')).status).toBe(400);

    const bad = await call('PUT', '/api/settings', { onlineSheet: 'https://example.com/grades' });
    expect(bad.status).toBe(400);
    const link = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`;
    expect((await call('PUT', '/api/settings', { onlineSheet: link })).status).toBe(200);
    s = await call('GET', '/api/settings');
    expect(s.body.online.sheet).toBe(link);
    expect(JSON.parse(fs.readFileSync(path.join(dataRoot, 'settings.json'), 'utf8'))).toEqual({ onlineSheet: link });

    const check = await call('POST', '/api/settings/online-check', {});
    expect(check.body).toEqual({ title: 'ציוני הקורס', tabs: ['ציוני מטלה 2', 'סהכ מטלות'] });
    fake.forbidden = true;
    const denied = await call('POST', '/api/settings/online-check', {});
    fake.forbidden = false;
    expect(denied.status).toBe(403);
    expect(denied.body.error).toContain(EMAIL);
  });

  test('publish adds the exercise tab before the next exercise, styled, with the publish edition', async () => {
    const res = await call('POST', '/api/exercises/ex1/online/publish');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: true, rows: 4, kept: 0 });
    expect(res.body.url).toMatch(new RegExp(`/spreadsheets/d/${SHEET_ID}/edit#gid=\\d+$`));
    expect(fake.tabTitles()).toEqual([TAB, 'ציוני מטלה 2', 'סהכ מטלות']);
    expect(normalizeGrid(fake.values(TAB))).toEqual(normalizeGrid(publishedValues(publishGrid(ex, ex1Results()))));
    expect(fake.format(TAB, 0, 0)).toMatchObject({ backgroundColor: { red: 0xd9 / 255 }, textFormat: { bold: true, fontSize: 16 } });
    const state = await call('GET', '/api/exercises/ex1/online');
    expect(state.body).toMatchObject({ configured: true, tabExists: true, changedOnline: false, changes: { groups: [], comments: [] } });
  });

  test("a publish leaves column D and the columns after G alone", async () => {
    fake.set(TAB, 2, 3, 'הערת צוות');
    fake.set(TAB, 2, 8, 'עמודה I');
    expect((await call('POST', '/api/exercises/ex1/online/publish')).status).toBe(200);
    expect(fake.values(TAB)[2][3]).toBe('הערת צוות');
    expect(fake.values(TAB)[2][8]).toBe('עמודה I');
  });

  test('a publish is refused while the tab holds changes made online', async () => {
    for (const id of [111111118, 222222226]) {
      fake.set(TAB, rowOf(id), 2, `${no('NO_HEADER')},${no('FEW_BOXES')}`);
      fake.set(TAB, rowOf(id), 1, 100 - C.NO_HEADER.points - 6);
    }
    fake.set(TAB, rowOf(444444442), 1, 77);
    const res = await call('POST', '/api/exercises/ex1/online/publish');
    expect(res.status).toBe(409);
    expect(res.body.changedOnline).toBe(true);
    expect(res.body.changes.groups).toEqual([
      { name: 'cgroup01', removed: [no('BOX_NO_LIST')], added: [] },
      { name: '444444442', removed: [], added: [], grade: 77 },
    ]);
    // The preview says the same; forced, it lists what would be written over the changes made online.
    expect((await call('GET', '/api/exercises/ex1/online/publish')).body.changedOnline).toBe(true);
    const forced = await call('GET', '/api/exercises/ex1/online/publish?force=1');
    expect(forced.body.changedOnline).toBe(false);
    expect(forced.body.diff.rows).toContainEqual(expect.objectContaining({ id: '444444442', grade: ['77', expect.any(String)] }));
  });

  test('sync makes the local grades follow the sheet, and then publishing is allowed', async () => {
    const res = await call('POST', '/api/exercises/ex1/online/sync');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ groups: 2, blocked: false });
    expect(edits().groups?.cgroup01?.flags).toEqual({ [no('BOX_NO_LIST')]: null });
    expect(edits().groups?.['444444442']?.grade).toBe(77);
    expect((await call('GET', '/api/exercises/ex1/online')).body).toMatchObject({ changedOnline: false, changes: { groups: [], comments: [] } });
    // A rebuild of the reports running at the same moment (after a save) is waited for, not a "busy" refusal.
    const [rebuild, publish] = await Promise.all([call('POST', '/api/exercises/ex1/rebuild', {}), call('POST', '/api/exercises/ex1/online/publish')]);
    expect(rebuild.status).toBe(200);
    expect(publish.status).toBe(200);
  });

  test('a comment added online, a grade back to the deductions and a row the app has no data for', async () => {
    const table = fake.values(TAB).filter((row) => typeof row[4] === 'number').length;
    fake.set(TAB, 2 + table, 4, 201);
    fake.set(TAB, 2 + table, 5, 'הערה מהגיליון');
    fake.set(TAB, 2 + table, 6, 4);
    const cgroup01 = 100 - C.NO_HEADER.points - 6 - 4;
    for (const id of [111111118, 222222226]) {
      fake.set(TAB, rowOf(id), 2, `${no('NO_HEADER')},${no('FEW_BOXES')},201`);
      fake.set(TAB, rowOf(id), 1, cgroup01);
    }
    fake.set(TAB, rowOf(444444442), 1, 100);
    const extra = fake.values(TAB).length;
    fake.set(TAB, extra, 0, 555555556);
    fake.set(TAB, extra, 1, 90);

    const preview = await call('GET', '/api/exercises/ex1/online');
    expect(preview.body.changes.comments).toEqual([{ no: 201, text: 'הערה מהגיליון', points: 4, added: true }]);
    expect(preview.body.changes.groups).toEqual([
      { name: 'cgroup01', removed: [], added: [201] },
      { name: '444444442', removed: [], added: [], clearGrade: true },
    ]);
    expect(preview.body.changes.warnings.join('\n')).toContain('555555556');
    expect(preview.body.changes.blocking).toBeUndefined();

    expect((await call('POST', '/api/exercises/ex1/online/sync')).body.blocked).toBe(false);
    expect(edits().comments?.['201']).toEqual({ text: 'הערה מהגיליון', points: 4 });
    expect(edits().groups?.cgroup01?.flags?.['201']).toEqual({});
    expect(edits().groups?.['444444442']?.grade).toBeUndefined();

    const published = await call('POST', '/api/exercises/ex1/online/publish');
    expect(published.body).toMatchObject({ kept: 1, rows: 5 });
    const values = fake.values(TAB);
    expect(values.find((row) => row[0] === 555555556)?.slice(0, 2)).toEqual([555555556, 90]);
    expect(values.filter((row) => row[4] === 201)).toHaveLength(1);
    expect(values[rowOf(111111118)].slice(0, 3)).toEqual([111111118, cgroup01, `${no('NO_HEADER')},${no('FEW_BOXES')},201`]);
  });

  test("students of a group graded differently online keep publishing refused after a sync", async () => {
    fake.set(TAB, rowOf(111111118), 2, `${no('NO_HEADER')}`);
    const sync = await call('POST', '/api/exercises/ex1/online/sync');
    expect(sync.body.blocked).toBe(true);
    const res = await call('POST', '/api/exercises/ex1/online/publish');
    expect(res.status).toBe(409);
    expect(res.body.changes.blocking.join('\n')).toContain('cgroup01');
  });
});

test.describe('online sheet (pages)', () => {
  test.describe.configure({ mode: 'serial' });
  let fake: FakeSheets;
  let server: TestServer;

  test.beforeAll(async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const dataRoot = makeDataRoot(test.info().outputPath('data'));
    fs.writeFileSync(path.join(dataRoot, 'google-service-account.json'), JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: privateKey }));
    fake = await startFakeSheets({ publicKey, spreadsheetId: SHEET_ID, title: 'ציוני הקורס', tabs: [] });
    server = await startTestServer(dataRoot, { GRADER_SHEETS_API: fake.url, GRADER_GOOGLE_TOKEN_URL: fake.tokenUrl });
  });
  test.afterAll(async () => {
    await server?.stop();
    await fake?.close();
  });

  test('settings: set the link and check the connection', async ({ page }) => {
    await page.goto(`${server.url}/#/settings`);
    const card = page.locator('[data-section="online"]');
    await expect(card).toContainText(EMAIL);
    await card.locator('[data-k="onlineSheet"]').fill(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`);
    await card.locator('[data-k="onlineSheet-save"]').click();
    await expect(card.locator('[data-k="onlineSheet-result"]')).toHaveText('נשמר');
    await card.locator('[data-k="onlineSheet-check"]').click();
    await expect(card.locator('[data-k="onlineSheet-result"]')).toContainText('ציוני הקורס');
  });

  test('grades tab: publish, then a change online is shown and synced', async ({ page }) => {
    await page.goto(`${server.url}/#/ex/ex1/grades`);
    const publish = page.locator('#publish-online');
    await expect(publish).toBeEnabled();
    // The dialog first shows what the publish would write: here a new tab.
    await publish.click();
    const dialog = page.locator('#publish-dialog');
    await expect(dialog).toContainText('היא תתווסף');
    await dialog.locator('[data-k="publish-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => fake.tabTitles()).toEqual([TAB]);
    // The result stays, with a link to the tab.
    const box = page.locator('#online');
    await expect(box).toContainText('נוספה לשונית');
    await expect(box.locator('[data-k="online-link"]')).toHaveAttribute('href', /#gid=\d+$/);
    await box.locator('[data-k="online-close"]').click();
    await expect(box).toBeHidden();

    const row = fake.values(TAB).findIndex((r) => r[0] === 444444442);
    fake.set(TAB, row, 1, 77);
    await publish.click();
    await expect(box).toContainText('שינויים שלא סונכרנו');
    await expect(box.locator('[data-group="444444442"]')).toContainText('ציון 77');
    await box.locator('[data-k="online-apply"]').click();
    await expect(box).toBeHidden();
    const item = page.locator('.item').filter({ has: page.locator('.name', { hasText: '444444442' }) });
    await item.locator('.head').click();
    await expect(item.locator('[data-k="grade"]')).toHaveValue('77');

    // A grade changed here: the dialog lists it before it is written.
    await item.locator('[data-k="grade"]').fill('80');
    await item.locator('[data-k="grade"]').press('Tab');
    await publish.click();
    await expect(dialog.locator('[data-k="publish-rows"] tr[data-id="444444442"]')).toContainText('77');
    await expect(dialog.locator('[data-k="publish-rows"] tr[data-id="444444442"]')).toContainText('80');
    await dialog.locator('[data-k="publish-confirm"]').click();
    await expect(box).toContainText('עודכנה');
    expect(fake.values(TAB)[row][1]).toBe(80);

    // Changed online again: the refused publish offers to write over it, and the dialog warns what is lost.
    fake.set(TAB, row, 1, 60);
    await publish.click();
    await expect(box).toContainText('שינויים שלא סונכרנו');
    await box.locator('[data-k="online-force"]').click();
    await expect(dialog.locator('[data-k="publish-force"]')).toBeVisible();
    await expect(dialog.locator('[data-k="publish-rows"] tr[data-id="444444442"]')).toContainText('60');
    await dialog.locator('[data-k="publish-confirm"]').click();
    await expect(box).toContainText('עודכנה');
    expect(fake.values(TAB)[row][1]).toBe(80);
    // Written over: the next publish is not refused.
    await publish.click();
    await expect(dialog.locator('[data-k="publish-force"]')).toHaveCount(0);
    await expect(dialog).toContainText('כבר מציגה');
    await dialog.getByRole('button', { name: 'ביטול' }).click();
  });
});
