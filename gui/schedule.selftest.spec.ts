import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '../grader/files';
import { loadSchedule } from '../grader/schedule';
import { lateFromText, nextExerciseDates, planSchedule, scheduleRows, writeScheduleText, type ScheduleRow } from '../grader/schedule-text';
import { makeDataRoot, rosterFixture } from './test-fixtures';
import { startTestServer, type TestServer } from './test-server';

const SCHEDULE = `# לוח זמנים

Text above the table | with a pipe.

| תרגיל | מפתח | פרסום (בבוקר) | הגשה (בחצות) |
|---|---|---|---|
| 1 | ex1 | 2026-10-29 | 2026-11-05 |
| 2 | ex2 | 2026-11-05 | 2026-11-16 |
| 5 חלק א׳ | ex5a | 2026-12-24 | 2027-01-06 18:00 |

Text below the table.
`;

const rows = () => scheduleRows(SCHEDULE);
const EX6: ScheduleRow = { key: 'ex6', title: '6', publish: '2027-01-14', due: '2027-01-27' };
const EX4: ScheduleRow = { key: 'ex4', title: '4', publish: '2026-12-03', due: '2026-12-16' };
/** The lines of `after` that are not the same line of `before`. */
const changedLines = (before: string, after: string) => {
  const old = before.split('\n');
  return after.split('\n').filter((line, i) => line !== old[i]);
};
const plan = (next: ScheduleRow[], inUse = {}) => planSchedule(rows(), next, inUse);
const problemOf = (next: ScheduleRow[], inUse = {}) => {
  const p = plan(next, inUse);
  return 'problem' in p ? p.problem : undefined;
};
const edit = (key: string, change: Partial<ScheduleRow>) => rows().map((r) => (r.key === key ? { ...r, ...change } : r));

test.describe('schedule text', () => {
  test('reads the rows as written', () => {
    expect(rows()).toEqual([
      { key: 'ex1', title: '1', publish: '2026-10-29', due: '2026-11-05' },
      { key: 'ex2', title: '2', publish: '2026-11-05', due: '2026-11-16' },
      { key: 'ex5a', title: '5 חלק א׳', publish: '2026-12-24', due: '2027-01-06 18:00' },
    ]);
  });

  test('loadSchedule reads the same file as before', () => {
    const file = path.join(test.info().outputPath(), 'schedule.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SCHEDULE.replace(/\n/g, '\r\n'));
    const [ex1, , ex5a] = loadSchedule(file);
    expect(ex1).toMatchObject({ key: 'ex1', number: 1, title: '1' });
    expect(ex1.publish.toISOString()).toBe('2026-10-28T22:00:00.000Z'); // 29.10 00:00 Israel (winter time)
    expect(ex1.due.toISOString()).toBe('2026-11-05T22:00:00.000Z'); // late from 06.11 00:00
    expect(ex5a.number).toBe(5);
    expect(ex5a.due.toISOString()).toBe('2027-01-06T16:01:00.000Z'); // 18:00 still counts
  });

  test('writing an edit rewrites only that row', () => {
    const next = writeScheduleText(SCHEDULE, edit('ex2', { title: 'תרגיל 2', publish: '2026-11-06', due: '2026-11-18 12:00' }));
    expect(changedLines(SCHEDULE, next)).toEqual(['| תרגיל 2 | ex2 | 2026-11-06 | 2026-11-18 12:00 |']);
  });

  test('added exercises go in the given order, removed ones go, the text around the table stays', () => {
    const [ex1, ex2, ex5a] = rows();
    const next = writeScheduleText(SCHEDULE, [ex1, ex2, EX4, ex5a, EX6]);
    expect(scheduleRows(next)).toEqual([ex1, ex2, EX4, ex5a, EX6]);
    expect(next).toContain('| 4 | ex4 | 2026-12-03 | 2026-12-16 |\n| 5 חלק א׳ | ex5a |');
    expect(next.startsWith(SCHEDULE.split('| 1 | ex1')[0])).toBe(true);
    expect(next.endsWith('|\n\nText below the table.\n')).toBe(true);
    expect(scheduleRows(writeScheduleText(next, [ex1, ex5a]))).toEqual([ex1, ex5a]);
  });

  test('Windows line endings are kept, also on added rows', () => {
    const crlf = SCHEDULE.replace(/\n/g, '\r\n');
    const next = writeScheduleText(crlf, [...rows(), EX6]);
    expect(next.replace(/\r\n/g, '')).not.toContain('\n');
    expect(next).toContain('| 6 | ex6 | 2027-01-14 | 2027-01-27 |\r\n');
  });

  test('extra columns of an edited row are kept', () => {
    const text = '| a | b | c | d | e |\n|---|---|---|---|---|\n| 1 | ex1 | 2026-10-29 | 2026-11-05 | note |\n';
    expect(writeScheduleText(text, [{ key: 'ex1', title: '1', publish: '2026-10-28', due: '2026-11-05' }])).toContain('| 1 | ex1 | 2026-10-28 | 2026-11-05 | note |');
  });

  test('a table without exercises gets them after its header; a file without a table gets one', () => {
    const header = '# x\n\n| תרגיל | מפתח | פרסום | הגשה |\n|---|---|---|---|\n\nafter\n';
    expect(writeScheduleText(header, [EX6])).toBe('# x\n\n| תרגיל | מפתח | פרסום | הגשה |\n|---|---|---|---|\n| 6 | ex6 | 2027-01-14 | 2027-01-27 |\n\nafter\n');
    const made = writeScheduleText('# x\n', [EX6]);
    expect(made.startsWith('# x\n\n| תרגיל | מפתח |')).toBe(true);
    expect(scheduleRows(made)).toEqual([EX6]);
    expect(scheduleRows(writeScheduleText('', [EX6]))).toEqual([EX6]);
  });

  test('the plan sorts by publish date and normalizes the rows', () => {
    const p = plan([{ key: ' EX6 ', title: ' 6  ', publish: EX6.publish, due: EX6.due }, ...rows(), EX4]);
    expect('rows' in p && p.rows.map((r) => r.key)).toEqual(['ex1', 'ex2', 'ex4', 'ex5a', 'ex6']);
    expect('rows' in p && p.rows.at(-1)).toEqual(EX6);
  });

  test('problems: keys, titles and dates', () => {
    expect(problemOf(rows())).toBeUndefined();
    expect(problemOf(edit('ex2', { key: 'tar2' }))).toContain('המפתח צריך להיות ex ומספר');
    expect(problemOf(edit('ex2', { key: 'ex0' }))).toContain('המפתח צריך להיות ex ומספר');
    expect(problemOf(edit('ex2', { key: 'ex1' }))).toBe('המפתח ex1 מופיע פעמיים');
    expect(problemOf(edit('ex2', { title: ' ' }))).toBe('ex2: חסר שם לתרגיל');
    expect(problemOf(edit('ex2', { title: 'a | b' }))).toContain('ex2: השם לא יכול להכיל');
    expect(problemOf(edit('ex1', { publish: '2026-02-30' }))).toContain('ex1: תאריך הפרסום');
    expect(problemOf(edit('ex1', { publish: '' }))).toContain('ex1: תאריך הפרסום');
    expect(problemOf(edit('ex1', { due: '2026-11-05 24:00' }))).toContain('ex1: מועד ההגשה');
    expect(problemOf(edit('ex1', { due: '05/11/2026' }))).toContain('ex1: מועד ההגשה');
    expect(problemOf(edit('ex2', { due: '2026-11-04' }))).toBe('ex2: מועד ההגשה לפני תאריך הפרסום');
    // Due the day it is published: fine (the whole day counts).
    expect(problemOf(edit('ex2', { due: '2026-11-05' }))).toBeUndefined();
    expect(problemOf([...rows(), { ...EX6, publish: '2026-11-05' }])).toContain('מתפרסמים באותו יום');
  });

  test('exercises in use keep their key and their order; the others may move, change key or go', () => {
    const used = { ex1: 'יש לו בודק אוטומטי', ex2: 'יש לו כבר הגשות או תוצאות' };
    expect(problemOf(rows().filter((r) => r.key !== 'ex1'), used)).toBe('אי אפשר למחוק את ex1 או לשנות את המפתח שלו: יש לו בודק אוטומטי');
    expect(problemOf(edit('ex2', { key: 'ex3' }), used)).toContain('אי אפשר למחוק את ex2');
    expect(problemOf(edit('ex2', { publish: '2026-10-01' }), used)).toBe('ex1 צריך להתפרסם לפני ex2: סדר התרגילים שכבר בשימוש נשאר כמו שהוא');
    expect(problemOf(edit('ex1', { publish: '2026-11-10', due: '2026-11-20' }), used)).toBe('ex1 צריך להתפרסם לפני ex2: סדר התרגילים שכבר בשימוש נשאר כמו שהוא');
    // ex5a is not in use: it may move before ex2, get another key, or be removed.
    const moved = plan(edit('ex5a', { key: 'ex5', publish: '2026-11-01', due: '2026-11-03' }), used);
    expect('rows' in moved && moved.rows.map((r) => r.key)).toEqual(['ex1', 'ex5', 'ex2']);
    expect(problemOf(rows().slice(0, 2), used)).toBeUndefined();
  });

  test('the cut-off shown for a due date', () => {
    expect(lateFromText('2026-11-05')).toBe('06.11.2026 00:00');
    expect(lateFromText('2026-12-31')).toBe('01.01.2027 00:00');
    expect(lateFromText('2027-01-06 18:00')).toBe('06.01.2027 18:01');
    expect(lateFromText('2027-01-06 23:59')).toBe('07.01.2027 00:00');
    expect(lateFromText('nope')).toBe('');
  });

  test("a new exercise's dates: published on the last one's due day, due 13 days later", () => {
    expect(nextExerciseDates(rows()[2], '2026-12-03')).toEqual({ publish: '2027-01-06', due: '2027-01-19' });
    expect(nextExerciseDates({ ...EX6, due: EX6.publish }, '2026-12-03')).toEqual({ publish: '2027-01-15', due: '2027-01-28' });
    expect(nextExerciseDates(undefined, '2026-12-03')).toEqual({ publish: '2026-12-03', due: '2026-12-16' });
  });
});

test.describe('schedule API and page', () => {
  const servers: TestServer[] = [];
  test.afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  /** A data root with ex1's results and roster.json, and a copy of SCHEDULE (ex1 and ex2 have graders, ex5a is free). */
  async function start(info: ReturnType<typeof test.info>, schedule = SCHEDULE) {
    const root = makeDataRoot(info.outputPath('data'));
    const file = path.join(root, 'schedule.md');
    fs.writeFileSync(file, schedule);
    const server = await startTestServer(root, { GRADER_SCHEDULE_FILE: file });
    servers.push(server);
    return { server, file, root };
  }

  const JSON_HEADERS = { 'X-Grader': '1', 'Content-Type': 'application/json' };

  test('GET, a stale save, a refused save and good ones', async ({}, info) => {
    const { server, file } = await start(info);
    const put = (body: unknown) => fetch(`${server.url}/api/schedule`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body) });

    const got = await (await fetch(`${server.url}/api/schedule`)).json();
    expect(got).toEqual({ rows: rows(), inUse: { ex1: 'יש לו בודק אוטומטי', ex2: 'יש לו בודק אוטומטי' }, version: sha256(SCHEDULE) });

    expect((await put({ base: sha256('older'), rows: [...rows(), EX6] })).status).toBe(409);
    const removeUsed = await put({ base: got.version, rows: rows().slice(1) });
    expect(removeUsed.status).toBe(400);
    expect((await removeUsed.json()).error).toContain('אי אפשר למחוק את ex1');
    expect((await put({ base: got.version, rows: edit('ex2', { publish: '2026-10-01' }) })).status).toBe(400);
    expect((await put({ base: got.version, rows: 'nope' })).status).toBe(400);
    expect((await put({ base: got.version, rows: [{ key: 'ex1' }] })).status).toBe(400);
    // Changes need the X-Grader header.
    expect((await fetch(`${server.url}/api/schedule`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect(fs.readFileSync(file, 'utf8')).toBe(SCHEDULE);

    // Add ex4 and ex6 (sent in any order), edit ex2.
    const ok = await put({ base: got.version, rows: [EX6, ...edit('ex2', { due: '2026-11-18' }), EX4] });
    expect(ok.status).toBe(200);
    const text = fs.readFileSync(file, 'utf8');
    expect(scheduleRows(text).map((r) => r.key)).toEqual(['ex1', 'ex2', 'ex4', 'ex5a', 'ex6']);
    expect(changedLines(SCHEDULE, text).slice(0, 3)).toEqual(['| 2 | ex2 | 2026-11-05 | 2026-11-18 |', '| 4 | ex4 | 2026-12-03 | 2026-12-16 |', '| 5 חלק א׳ | ex5a | 2026-12-24 | 2027-01-06 18:00 |']);
    const saved = await ok.json();
    expect(saved.version).toBe(sha256(text));
    // The rest of the panel sees the new exercises.
    const { exercises } = await (await fetch(`${server.url}/api/overview`)).json();
    expect(exercises.map((e: { key: string }) => e.key)).toEqual(['ex1', 'ex2', 'ex4', 'ex5a', 'ex6', 'ex3']);
    expect(exercises.find((e: { key: string }) => e.key === 'ex6')).toMatchObject({ title: '6', publish: '2027-01-14', due: '2027-01-27' });
    const job = await fetch(`${server.url}/api/jobs`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ kind: 'fetch', exercise: 'ex7' }) });
    expect(job.status).toBe(400); // not in the schedule

    // ex6 has nothing yet: it can be removed again.
    expect((await put({ base: saved.version, rows: saved.rows.filter((r: ScheduleRow) => r.key !== 'ex6') })).status).toBe(200);
    expect(scheduleRows(fs.readFileSync(file, 'utf8')).map((r) => r.key)).toEqual(['ex1', 'ex2', 'ex4', 'ex5a']);
  });

  test('exercises with data or roster moves are in use', async ({}, info) => {
    const { server, root } = await start(info);
    fs.mkdirSync(path.join(root, 'manual-submissions', 'ex5a'), { recursive: true });
    const roster = rosterFixture();
    roster.moves.push({ student: roster.groups[0].students[1], from: 'cgroup01', to: 'cgroup02', exercise: 'ex5a', at: '2026-12-01T10:00:00.000Z' });
    let { inUse } = await (await fetch(`${server.url}/api/schedule`)).json();
    expect(inUse.ex5a).toBe('יש לו כבר הגשות או תוצאות');
    fs.rmSync(path.join(root, 'manual-submissions', 'ex5a'), { recursive: true });
    fs.writeFileSync(path.join(root, 'roster.json'), JSON.stringify(roster, null, 2));
    ({ inUse } = await (await fetch(`${server.url}/api/schedule`)).json());
    expect(inUse.ex5a).toBe('שינויי ההרכב ברשימת הקבוצות מפנים אליו');
  });

  test('the page adds, edits and removes exercises, and refuses what it must', async ({ page }, info) => {
    const { server, file } = await start(info);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${server.url}/#/schedule`);
    await expect(page.locator('.nav a[aria-current=page]')).toHaveText('לוח זמנים');
    const save = page.locator('#schedule-save');
    const problem = page.locator('#schedule-problem');
    const row = (id: string) => page.locator(`tr[data-ex="${id}"]`);
    const field = (k: string) => page.locator(`[data-k="${k}"]`);
    await expect(field('time:ex5a')).toHaveValue('18:00');
    await expect(row('ex1')).toContainText('באיחור מ־06.11.2026 00:00');
    await expect(save).toBeDisabled();
    // In use: the key is fixed and there is no delete button. Free: both.
    await expect(field('key:ex1')).toHaveCount(0);
    await expect(row('ex1').locator('code')).toHaveText('ex1');
    await expect(field('remove:ex1')).toHaveCount(0);
    await expect(field('key:ex5a')).toHaveValue('ex5a');
    await expect(field('remove:ex5a')).toBeVisible();

    // Publishing ex2 before ex1 is shown and can't be saved.
    await field('publish:ex2').fill('2026-10-01');
    await expect(problem).toContainText('ex1 צריך להתפרסם לפני ex2');
    await expect(save).toBeDisabled();
    await page.locator('#schedule-revert').click();
    await expect(field('publish:ex2')).toHaveValue('2026-11-05');
    await expect(problem).toBeHidden();

    // A new exercise: the next number, published on ex5a's due day.
    await page.locator('#schedule-add').click();
    await expect(field('key:new1')).toHaveValue('ex6');
    await expect(field('title:new1')).toBeFocused();
    await expect(field('publish:new1')).toHaveValue('2027-01-06');
    await expect(field('due:new1')).toHaveValue('2027-01-19');
    await field('key:new1').fill('ex1');
    await expect(problem).toHaveText('המפתח ex1 מופיע פעמיים');
    await field('key:new1').fill('ex6');
    await field('title:new1').fill('תרגיל 6');
    // ...and an edit of an existing one, and ex5a renamed.
    await field('title:ex2').fill('תרגיל 2');
    await field('due:ex2').fill('2026-11-18');
    await field('time:ex2').fill('12:00');
    await field('key:ex5a').fill('ex5');
    await expect(row('ex2')).toHaveClass(/changed/);
    await expect(row('ex2')).toContainText('באיחור מ־18.11.2026 12:01');
    await save.click();
    await expect(page.locator('tr.added')).toHaveCount(0);
    await expect(save).toBeDisabled();
    let text = fs.readFileSync(file, 'utf8');
    expect(scheduleRows(text)).toEqual([
      rows()[0],
      { key: 'ex2', title: 'תרגיל 2', publish: '2026-11-05', due: '2026-11-18 12:00' },
      { ...rows()[2], key: 'ex5' },
      { key: 'ex6', title: 'תרגיל 6', publish: '2027-01-06', due: '2027-01-19' },
    ]);

    // Removing ex6 again.
    await field('remove:ex6').click();
    await expect(row('ex6')).toHaveCount(0);
    await save.click();
    // The button is disabled from the click on: wait for the file.
    await expect.poll(() => scheduleRows(fs.readFileSync(file, 'utf8')).map((r) => r.key)).toEqual(['ex1', 'ex2', 'ex5']);
    await expect(save).toBeDisabled();
    text = fs.readFileSync(file, 'utf8');

    // A change made elsewhere is loaded when nothing is pending here.
    fs.writeFileSync(file, text.replace('| 2026-11-05 |', '| 2026-11-04 |'));
    await expect(field('due:ex1')).toHaveValue('2026-11-04', { timeout: 10_000 });

    // ...and shown as a banner when there are changes not saved here.
    await page.locator('#schedule-add').click();
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('| 2026-11-04 |', '| 2026-11-03 |'));
    await expect(page.locator('#schedule-banner')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('tr.added')).toHaveCount(1);
    await page.locator('#schedule-banner button').click();
    await expect(field('due:ex1')).toHaveValue('2026-11-03');
    await expect(page.locator('tr.added')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
