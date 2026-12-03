import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import ExcelJS from 'exceljs';
import { C } from '../exercises/ex1/comments';
import { exercises } from '../exercises/registry';
import { GRADES_HASH_FILE, writeGradesWorkbook } from '../grader/output';
import { sha256 } from '../grader/files';
import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { safeJoin } from './files';
import { HttpError, isAllowedHost, readJson, readRaw, Router } from './http';
import { requestHandler, wslNatHint } from './server';
import { ex1Results, makeDataRoot, rosterFixture, writeGroupsXlsx } from './test-fixtures';
import { startTestServer, type TestServer } from './test-server';

/** A GET with a Host header of our choosing (fetch doesn't let you set Host). */
function getWithHost(url: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { headers: { Host: host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

test.describe('server', () => {
  // One server for the file: the tests run in order in one worker.
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  test('serves the shell and the bundle', async () => {
    const shell = await fetch(`${server.url}/`);
    expect(shell.status).toBe(200);
    expect(shell.headers.get('content-type')).toMatch(/^text\/html/);
    expect(await shell.text()).toContain('dir="rtl"');
    const app = await fetch(`${server.url}/app.js`);
    expect(app.status).toBe(200);
    expect(app.headers.get('content-type')).toMatch(/^(text|application)\/javascript/);
    expect(app.headers.get('x-content-type-options')).toBe('nosniff');
    const css = await fetch(`${server.url}/app.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toMatch(/^text\/css/);
  });

  test('a foreign Host is refused', async () => {
    expect(await getWithHost(`${server.url}/`, 'evil.example')).toBe(403);
    expect(await getWithHost(`${server.url}/`, '192.168.1.20:5170')).toBe(200);
  });

  test('a change without the header is refused', async () => {
    const res = await fetch(`${server.url}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'report', exercise: 'ex1' }),
    });
    expect(res.status).toBe(403);
    expect(typeof (await res.json()).error).toBe('string');
  });

  test('a form-like body is refused even with the header', async () => {
    const res = await fetch(`${server.url}/api/jobs`, { method: 'POST', headers: { 'X-Grader': '1', 'Content-Type': 'text/plain' }, body: 'x' });
    expect(res.status).toBe(415);
  });

  test('OPTIONS gets 405 and nothing sends CORS headers', async () => {
    const res = await fetch(`${server.url}/api/jobs`, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } });
    expect(res.status).toBe(405);
    expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([]);
  });

  test('an unknown route is a JSON 404', async () => {
    const res = await fetch(`${server.url}/api/nothing-here`);
    expect(res.status).toBe(404);
    expect(typeof (await res.json()).error).toBe('string');
  });

  test('path traversal is refused', async () => {
    expect((await fetch(`${server.url}/files/results/ex1/..%2F..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/results/..%2F..%2Fgui/package.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/results/ex1/%2e%2e/%2e%2e/package.json`)).status).toBe(404);
    // roster.json exists in the data root, two levels above results/ex1/.
    expect((await fetch(`${server.url}/files/results/ex1/..%2F..%2Froster.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/results/ex1/..%5C..%5Croster.json`)).status).toBe(404);
    // A symbolic link inside results/ex1/ that points outside it.
    fs.symlinkSync(path.join(dataRoot, 'roster.json'), path.join(dataRoot, 'results', 'ex1', 'link.json'));
    expect((await fetch(`${server.url}/files/results/ex1/link.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/results/ex1/results.json`)).status).toBe(200);
  });

  test('result files are served with their type', async () => {
    const res = await fetch(`${server.url}/files/results/ex1/screenshots/cgroup01.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  test('overview counts and next step', async () => {
    const body = (await (await fetch(`${server.url}/api/overview`)).json()) as { exercises: Record<string, any>[]; rosterSource: string | null };
    expect(body.rosterSource).toBe('roster.json');
    const ex1 = body.exercises.find((e) => e.key === 'ex1')!;
    // One mailed group; two graded results (the ungraded one is not counted); the ungraded and the "looks like last year's" ones need a look.
    expect(ex1).toMatchObject({ number: 1, hasGrader: true, submitted: 1, graded: 2, checked: 0, next: 'review', publish: '2026-10-29', due: '2026-11-05' });
    expect(ex1.review).toBeGreaterThanOrEqual(1);
    expect(ex1.title).toContain('תרגיל 1');
  });

  test('an exercise without data', async () => {
    const body = (await (await fetch(`${server.url}/api/overview`)).json()) as { exercises: Record<string, any>[] };
    expect(body.exercises.map((e) => e.key)).toEqual(['ex1', 'ex2', 'ex3', 'ex4', 'ex5a', 'ex5b']);
    const ex5a = body.exercises.find((e) => e.key === 'ex5a')!;
    expect(ex5a).toMatchObject({ submitted: 0, graded: 0, review: 0, checked: 0, next: 'fetch', hasGrader: false, hints: [] });
  });

  test('re-run hints', async () => {
    const manual = path.join(dataRoot, 'manual-submissions', 'ex1');
    fs.mkdirSync(manual, { recursive: true });
    fs.writeFileSync(path.join(manual, 'mail-groups.json'), '{}');
    const groups = path.join(dataRoot, 'submissions', 'ex1', '.groups.json');
    fs.utimesSync(groups, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const body = (await (await fetch(`${server.url}/api/overview`)).json()) as { exercises: { key: string; hints: { step: string; reason: string }[] }[] };
    const hints = body.exercises.find((e) => e.key === 'ex1')!.hints;
    expect(hints.map((h) => h.step)).toContain('fetch');
    expect(hints.every((h) => /[\u0590-\u05ff]/.test(h.reason))).toBe(true);
  });

  test('previews are sandboxed', async () => {
    const res = await fetch(`${server.url}/preview/ex1/cgroup01/index.html`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toBe('sandbox allow-scripts allow-forms allow-popups allow-modals');
    expect(csp).not.toContain('allow-same-origin');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    // A bad id or exercise never reaches the file system.
    expect((await fetch(`${server.url}/preview/ex1/..%2F..%2Fresults/index.html`)).status).toBe(404);
    expect((await fetch(`${server.url}/preview/ex1/cgroup01/..%2F..%2Fcgroup02/index.html`)).status).toBe(404);
    expect((await fetch(`${server.url}/preview/exx/cgroup01/index.html`)).status).toBe(404);
    // No manifest entry: the bare folder has no page to open.
    expect((await fetch(`${server.url}/preview/ex1/cgroup01/`, { redirect: 'manual' })).status).toBe(404);
  });

  test('mail texts are served as text', async () => {
    const res = await fetch(`${server.url}/files/mail/ex1/cgroup01`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await res.text()).toContain('cgroup01');
    expect((await fetch(`${server.url}/files/mail/ex1/cgroup99`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/mail/ex1/..%2Fx`)).status).toBe(404);
    // A student graded apart has a mail of their own, under their ID.
    fs.writeFileSync(path.join(dataRoot, 'submissions', 'ex1', '.mail', '222222226.txt'), 'המייל של 222222226');
    const own = await fetch(`${server.url}/files/mail/ex1/222222226`);
    expect(own.status).toBe(200);
    expect(await own.text()).toBe('המייל של 222222226');
    expect((await fetch(`${server.url}/files/mail/ex1/2222222`)).status).toBe(404);
    expect((await fetch(`${server.url}/files/mail/ex1/222222226.txt`)).status).toBe(404);
  });

  test('events report a change', async () => {
    const controller = new AbortController();
    const res = await fetch(`${server.url}/api/events`, { signal: controller.signal });
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const results = path.join(dataRoot, 'results', 'ex1', 'results.json');
    const touch = setInterval(() => {
      const t = new Date(Date.now() + Math.random() * 1e6);
      fs.utimesSync(results, t, t);
    }, 700);
    try {
      const deadline = Date.now() + 5000;
      // One pending read at a time: a read abandoned by the race would swallow the next chunk.
      let pending: ReturnType<typeof reader.read> | undefined;
      while (!text.includes('"what":"results"') && Date.now() < deadline) {
        pending ??= reader.read();
        const next = await Promise.race([pending, new Promise<undefined>((r) => setTimeout(r, 500))]);
        if (!next) continue;
        pending = undefined;
        if (next.done) break;
        text += decoder.decode(next.value);
      }
    } finally {
      clearInterval(touch);
      controller.abort();
    }
    expect(text).toContain('retry: 2000');
    const event = text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))).find((e) => e.what === 'results');
    expect(event).toEqual({ type: 'changed', what: 'results', exercise: 'ex1' });
  });

  test('the semester page shows a card per exercise', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/`);
    const cards = page.locator('article.card');
    await expect(cards).toHaveCount(6);
    await expect(cards.nth(0)).toContainText('הוגשו');
    // ex5a: in the schedule, no data and no grader yet (ex4 has one).
    const ex5a = page.locator('article.card[data-ex="ex5a"]');
    await expect(ex5a).toContainText('אין עדיין נתונים');
    await expect(ex5a).toContainText('אין בודק אוטומטי');
    await expect(page.locator('article.card[data-ex="ex4"]')).not.toContainText('אין בודק אוטומטי');
    await expect(cards.nth(0).getByRole('link', { name: 'בדיקה ידנית' })).toHaveAttribute('href', '#/ex/ex1/grades');
    expect(errors).toEqual([]);
  });

  test('the shell renders RTL with the navigation and routes by hash', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link')).toHaveText(['סמסטר', 'לוח זמנים', 'קבוצות', 'הגדרות']);
    await expect(nav.getByRole('link', { name: 'סמסטר' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: 'הגדרות' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('הגדרות');
    await page.goto(`${server.url}/#/ex/ex1`);
    await expect(page).toHaveURL(/#\/ex\/ex1\/steps$/);
    await expect(page.getByRole('tab', { name: 'ציונים' })).toBeVisible();
    await page.getByRole('tab', { name: 'ציונים' }).click();
    await expect(page).toHaveURL(/#\/ex\/ex1\/grades$/);
    await expect(page.getByRole('tab', { name: 'ציונים' })).toHaveAttribute('aria-selected', 'true');
    await page.goto(`${server.url}/#/groups/cgroup01`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('cgroup01');
    await expect(nav.getByRole('link', { name: 'קבוצות' })).toHaveAttribute('aria-current', 'page');
    await page.goto(`${server.url}/#/no/such/page`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('הדף לא נמצא');
    expect(errors).toEqual([]);
  });
});

test.describe('overview next step', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });
  const put = (rel: string, data: unknown) => {
    const file = path.join(dataRoot, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  };
  const record = (group: string) => ({ group, assignedBy: 'link', exercise: 1, students: [], earlier: [], violations: [] });
  const overviewOf = async (key: string) => {
    const res = await fetch(`${server.url}/api/overview`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { exercises: Record<string, any>[] };
    return body.exercises.find((e) => e.key === key)!;
  };
  const result = (group: string, extra: object = {}) => ({ id: group, group, graded: true, flags: [], review: [], ...extra });

  test('grade: a submitted group has no result', async () => {
    put('submissions/ex2/.groups.json', { cgroup05: record('cgroup05') });
    expect((await overviewOf('ex2')).next).toBe('grade');
    // Results exist, but not for every submitted group.
    put('results/ex2/results.json', [result('cgroup06')]);
    expect((await overviewOf('ex2')).next).toBe('grade');
  });

  test('publish: every submitted group has a clean result', async () => {
    put('results/ex2/results.json', [result('cgroup05')]);
    expect(await overviewOf('ex2')).toMatchObject({ submitted: 1, graded: 1, review: 0, next: 'publish' });
  });

  test('review stops once the result is checked', async () => {
    put('results/ex2/results.json', [result('cgroup05', { review: ['x'] })]);
    expect((await overviewOf('ex2')).next).toBe('review');
    put('results/ex2/results.json', [result('cgroup05', { review: ['x'], checked: true })]);
    expect(await overviewOf('ex2')).toMatchObject({ review: 0, checked: 1, next: 'publish' });
  });

  test('none: submissions for an exercise without a grader', async () => {
    put('submissions/ex5a/.groups.json', { cgroup05: record('cgroup05') });
    expect(await overviewOf('ex5a')).toMatchObject({ submitted: 1, hasGrader: false, next: 'none' });
  });

  test('a damaged results.json breaks only its own card', async () => {
    put('results/ex3/results.json', [null, { id: 'x' }]);
    const res = await fetch(`${server.url}/api/overview`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { exercises: { key: string }[] };
    expect(body.exercises.map((e) => e.key)).toEqual(['ex1', 'ex2', 'ex3', 'ex4', 'ex5a', 'ex5b']);
    expect((await overviewOf('ex1')).submitted).toBe(1);
    // An unparsable file is read as "no results" the same way.
    fs.writeFileSync(path.join(dataRoot, 'results', 'ex3', 'results.json'), '{broken');
    expect((await overviewOf('ex3')).key).toBe('ex3');
  });
});

test.describe('request checks', () => {
  test('isAllowedHost', () => {
    for (const host of ['localhost:5170', '[::1]:5170', '10.0.0.5', '127.0.0.1', 'LOCALHOST', 'grader.lan:80']) {
      expect(isAllowedHost(host, ['grader.lan']), host).toBe(true);
    }
    for (const host of ['a.b', 'localhost.evil.com', undefined, '', 'localhost:x', '[nonsense]:1', '::1', 'evil.example:5170']) {
      expect(isAllowedHost(host, ['grader.lan']), String(host)).toBe(false);
    }
  });

  test('readJson needs a JSON type and readRaw a body under the limit', async () => {
    const request = (chunks: string[], headers: Record<string, string>) =>
      Object.assign(Readable.from(chunks.map((c) => Buffer.from(c))), { headers, complete: true }) as unknown as IncomingMessage;
    const status = (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof HttpError ? e.status : -1));
    expect(await readJson(request(['{"a":', '1}'], { 'content-type': 'application/json; charset=utf-8' }))).toEqual({ a: 1 });
    expect(await status(readJson(request(['{"a":1}'], { 'content-type': 'text/plain' })))).toBe(415);
    expect(await status(readJson(request(['{"a":1}'], {})))).toBe(415);
    expect(await status(readJson(request(['{a:1}'], { 'content-type': 'application/json' })))).toBe(400);
    expect((await readRaw(request(['PK', '\x03\x04'], {}), 10)).length).toBe(4);
    expect(await status(readRaw(request(['12345', '67890'], {}), 6))).toBe(413);
    expect(await status(readRaw(request(['1'], { 'content-length': '100' }), 10))).toBe(413);
  });

  test('an internal error is logged but its message is not sent', async () => {
    const router = new Router();
    router.add('GET', '/boom', () => {
      throw new Error("ENOENT: no such file or directory, open '/home/someone/secret/results.json'");
    });
    router.add('GET', '/teapot', () => {
      throw new HttpError(418, 'הודעה למשתמש');
    });
    const server = http.createServer(requestHandler(router, []));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const logged: unknown[][] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const boom = await fetch(`${base}/boom`);
      expect(boom.status).toBe(500);
      const text = await boom.text();
      expect(JSON.parse(text)).toEqual({ error: 'internal error' });
      expect(text).not.toContain('/home');
      expect(String(logged.flat().find((a) => a instanceof Error))).toContain('/home/someone/secret/results.json');
      const teapot = await fetch(`${base}/teapot`);
      expect(teapot.status).toBe(418);
      expect(await teapot.json()).toEqual({ error: 'הודעה למשתמש' });
    } finally {
      console.error = consoleError;
      server.close();
    }
  });

  test('safeJoin keeps paths inside the root', () => {
    const root = path.resolve('/srv/data');
    expect(safeJoin(root, 'a/b.png')).toBe(path.join(root, 'a', 'b.png'));
    expect(safeJoin(root, '')).toBe(root);
    for (const rel of ['../x', 'a/../../x', '..\\x', '/etc/passwd', 'C:/x', 'a\0b', 'a/..']) {
      expect(safeJoin(root, rel), JSON.stringify(rel)).toBeUndefined();
    }
  });

  test('the WSL hint is given only in NAT mode', () => {
    const wsl = 'Linux version 6.6.87.2-microsoft-standard-WSL2';
    const hint = wslNatHint(wsl, ['172.27.10.4'], 5170) ?? '';
    expect(hint).toContain('%UserProfile%\\.wslconfig');
    expect(hint).toContain('networkingMode=mirrored');
    expect(hint).toContain('wsl --shutdown');
    expect(hint).toContain('New-NetFirewallRule -DisplayName "Grader GUI" -Direction Inbound -Protocol TCP -LocalPort 5170 -Action Allow');
    expect(hint).toContain('README.md');
    expect(wslNatHint(wsl, ['192.168.1.20'], 5170)).toBeUndefined();
    expect(wslNatHint(wsl, [], 5170)).toBeUndefined();
    expect(wslNatHint('Linux version 6.8.0-generic', ['172.17.0.2'], 5170)).toBeUndefined();
  });
});

const GRADER = { 'X-Grader': '1', 'Content-Type': 'application/json' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test.describe('grades api', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  let events: any[] = [];
  let abort: AbortController;
  const children: ChildProcess[] = [];
  const summary = () => path.join(dataRoot, 'results', 'ex1', 'summary.html');
  const mtime = () => (fs.existsSync(summary()) ? fs.statSync(summary()).mtimeMs : 0);
  const patch = (body: unknown) => fetch(`${server.url}/api/exercises/ex1/edits`, { method: 'PATCH', headers: GRADER, body: JSON.stringify(body) });
  const post = (route: string, body: unknown = {}) => fetch(`${server.url}/api/exercises/ex1/${route}`, { method: 'POST', headers: GRADER, body: JSON.stringify(body) });
  const waitFor = async (check: () => boolean, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (check()) return true;
    return check();
  };

  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    server = await startTestServer(dataRoot);
    abort = new AbortController();
    const res = await fetch(`${server.url}/api/events`, { signal: abort.signal });
    const reader = res.body!.getReader();
    let buffer = '';
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buffer += new TextDecoder().decode(value);
          for (let i; (i = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(i + 2)) {
            const line = buffer.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
            if (line) events.push(JSON.parse(line.slice(6)));
          }
        }
      } catch {}
    })();
  });
  test.afterAll(async () => {
    abort?.abort();
    for (const c of children) c.kill('SIGKILL');
    await server?.stop();
  });

  test('grades load with the edits', async () => {
    const res = await fetch(`${server.url}/api/exercises/ex1/grades`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.base.results).toHaveLength(3);
    expect(body.base.meta.exercise).toBe('ex1');
    expect(body.edits.version).toBe(1);
    expect(body.excel).toEqual({ open: false, changes: null });
    expect((await fetch(`${server.url}/api/exercises/..%2Fx/grades`)).status).toBe(404);
  });

  test('a patch is saved and the reports are rebuilt', async () => {
    const res = await patch({ patch: { groups: { cgroup01: { checked: true } } }, base: { groups: { cgroup01: null } } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const saved = JSON.parse(fs.readFileSync(path.join(dataRoot, 'manual-submissions', 'ex1', 'grade-edits.json'), 'utf8'));
    expect(saved.groups.cgroup01.checked).toBe(true);
    expect(await waitFor(() => fs.existsSync(summary()) && fs.readFileSync(summary(), 'utf8').includes('נבדק'))).toBe(true);
    expect(events.some((e) => e.type === 'changed' && e.what === 'edits' && e.exercise === 'ex1')).toBe(true);
    expect(await waitFor(() => events.some((e) => e.type === 'rebuild' && e.state === 'done'))).toBe(true);
  });

  test('a stale patch is refused', async () => {
    const res = await patch({ patch: { groups: { cgroup01: { checked: false } } }, base: { groups: { cgroup01: null } } });
    expect(res.status).toBe(409);
    expect((await res.json()).conflicts.groups.cgroup01.checked).toBe(true);
  });

  test('the rebuild waits for a CLI holding the lock', async () => {
    const lockModule = path.join(path.resolve(__dirname, '..'), 'grader', 'lock').replace(/\\/g, '/');
    const code = `const { tryLock } = require('${lockModule}'); const l = tryLock('ex1', 'grade'); console.log('heldBy' in l ? 'busy' : 'locked'); setTimeout(() => { l.release(); process.exit(0); }, 8000);`;
    const holder = spawn(process.execPath, [require.resolve('tsx/cli'), '-e', code], { env: { ...process.env, GRADER_DATA_ROOT: dataRoot }, stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(holder);
    await new Promise<void>((resolve, reject) => {
      holder.on('error', reject);
      holder.stdout!.on('data', (d) => (String(d).includes('locked') ? resolve() : reject(new Error(`holder said ${d}`))));
    });
    const held = Date.now();
    const before = mtime();
    const res = await patch({ patch: { groups: { cgroup01: { checked: false } } }, base: { groups: { cgroup01: { checked: true } } } });
    expect(res.status).toBe(200);
    await sleep(3000);
    expect(mtime()).toBe(before);
    expect(await waitFor(() => mtime() > before, 14_000)).toBe(true);
    // Only after the holder let go (it releases 8 s after taking the lock).
    expect(Date.now() - held).toBeGreaterThan(6000);
  });

  test('Excel changes block the rebuild until imported', async () => {
    const file = path.join(dataRoot, 'results', 'ex1', 'grades.xlsx');
    expect(await waitFor(() => fs.existsSync(file))).toBe(true);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet('ex1') ?? workbook.worksheets[0];
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      if (String(row.getCell(5).value ?? '') === 'cgroup01' || String(row.getCell(1).value ?? '') === 'cgroup01') row.getCell(3).value = `${C.NO_HEADER.no},${C.FEW_BOXES.no}`;
    }
    await workbook.xlsx.writeFile(file);

    const grades = await (await fetch(`${server.url}/api/exercises/ex1/grades`)).json();
    expect(grades.excel.changes.groups.length).toBeGreaterThan(0);

    events.length = 0;
    expect((await patch({ patch: { groups: { cgroup01: { checked: true } } }, base: { groups: { cgroup01: { checked: false } } } })).status).toBe(200);
    expect(await waitFor(() => events.some((e) => e.type === 'rebuild' && e.state === 'blocked'))).toBe(true);
    expect(events.find((e) => e.state === 'blocked').message).toMatch(/[א-ת]/);

    const res = await post('excel-import');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ failed: [], excelBlocked: undefined } as any);
    const saved = JSON.parse(fs.readFileSync(path.join(dataRoot, 'manual-submissions', 'ex1', 'grade-edits.json'), 'utf8'));
    expect(saved.groups.cgroup01.flags[C.BOX_NO_LIST.no]).toBeNull();
    const hash = fs.readFileSync(path.join(path.dirname(file), GRADES_HASH_FILE), 'utf8').trim();
    expect(hash).toBe(sha256(fs.readFileSync(file)));
    const after = await (await fetch(`${server.url}/api/exercises/ex1/grades`)).json();
    expect(after.excel.changes).toBeNull();
  });

  test('an invalid edit is a 400 and overlapping rebuilds never overlap', async () => {
    const bad = await patch({ patch: { groups: { cgroup02: { grade: 120 } } }, base: { groups: { cgroup02: null } } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).not.toMatch(/[\\/]/);
    const both = await Promise.all([post('rebuild', { overwriteExcel: true }), post('rebuild', { overwriteExcel: true })]);
    const statuses = both.map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    expect(fs.existsSync(path.join(dataRoot, 'results', 'ex1', '.lock'))).toBe(false);
  });

  test('downloads', async () => {
    const publish = await fetch(`${server.url}/api/exercises/ex1/publish.xlsx`);
    expect(publish.status).toBe(200);
    expect(publish.headers.get('content-disposition')).toContain('grades_publish_ex1.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await publish.arrayBuffer()) as unknown as ArrayBuffer);
    expect(workbook.worksheets).toHaveLength(1);
    const grades = await fetch(`${server.url}/api/exercises/ex1/grades.xlsx`);
    expect(grades.status).toBe(200);
    expect(grades.headers.get('content-disposition')).toContain('grades.xlsx');
  });
});

test.describe('excel changes and re-grades', () => {
  const servers: TestServer[] = [];
  test.afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });
  const BOX = C.BOX_NO_LIST.no;

  /** A data root whose grades.xlsx (written before the hash file existed) had BOX_NO_LIST taken out of cgroup01 in Excel, then 444444442 was re-graded. */
  async function setup(root: string) {
    const dir = path.join(root, 'results', 'ex1');
    await writeGradesWorkbook(dir, exercises.ex1, ex1Results(), undefined, false);
    fs.rmSync(path.join(dir, GRADES_HASH_FILE));
    const file = path.join(dir, 'grades.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet(exercises.ex1.sheetName)!;
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      if (String(row.getCell(5).value ?? '') === 'cgroup01') row.getCell(3).value = `${C.NO_HEADER.no},${C.FEW_BOXES.no}`;
    }
    await workbook.xlsx.writeFile(file);
    const regraded = ex1Results();
    regraded[2].flags.push({ key: 'NO_RTL', no: C.NO_RTL.no, text: C.NO_RTL.text, points: C.NO_RTL.points });
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(regraded, null, 2));
    return { dir, file };
  }
  const sheetNumbers = async (file: string) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet(exercises.ex1.sheetName)!;
    const out: Record<string, string> = {};
    for (let i = 3; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      const key = String(row.getCell(5).value ?? '') || String(row.getCell(1).value ?? '');
      if (key) out[key] = String(row.getCell(3).value ?? '');
    }
    return out;
  };

  test('the banner and the import have only what Excel changed; the re-grade stays', async ({}, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const { file } = await setup(root);
    const server = await startTestServer(root);
    servers.push(server);
    const grades = await (await fetch(`${server.url}/api/exercises/ex1/grades`)).json();
    expect(grades.excel).toEqual({ open: false, changes: { groups: [{ name: 'cgroup01', removed: [BOX], added: [] }], comments: [], warnings: [] } });
    const res = await fetch(`${server.url}/api/exercises/ex1/excel-import`, { method: 'POST', headers: GRADER, body: '{}' });
    expect(res.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'manual-submissions', 'ex1', 'grade-edits.json'), 'utf8'))).toEqual({ version: 1, groups: { cgroup01: { flags: { [BOX]: null } } } });
    const numbers = await sheetNumbers(file);
    expect(numbers['cgroup01']).toBe(`${C.NO_HEADER.no},${C.FEW_BOXES.no}`);
    expect(numbers['444444442']).toBe(String(C.NO_RTL.no));
  });

  test('import and discard are refused while grades.xlsx is open in Excel', async ({}, info) => {
    const root = makeDataRoot(info.outputPath('data'));
    const { dir, file } = await setup(root);
    fs.writeFileSync(path.join(dir, '~$grades.xlsx'), '');
    const before = fs.readFileSync(file);
    const server = await startTestServer(root);
    servers.push(server);
    for (const [route, body] of [['excel-import', {}], ['rebuild', { overwriteExcel: true }]] as const) {
      const res = await fetch(`${server.url}/api/exercises/ex1/${route}`, { method: 'POST', headers: GRADER, body: JSON.stringify(body) });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/[א-ת]/);
    }
    expect(fs.existsSync(path.join(root, 'manual-submissions', 'ex1', 'grade-edits.json'))).toBe(false);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });
});

test.describe('roster api', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  const rosterJson = () => path.join(dataRoot, 'roster.json');
  const xlsx = () => path.join(dataRoot, 'groups.xlsx');
  const post = (route: string, body: unknown = {}) => fetch(`${server.url}/api/roster/${route}`, { method: 'POST', headers: GRADER, body: JSON.stringify(body) });
  const upload = (bytes: Uint8Array) =>
    fetch(`${server.url}/api/roster/import/preview`, {
      method: 'POST',
      headers: { 'X-Grader': '1', 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      body: bytes as BodyInit,
    });
  const preview = async () => (await fetch(`${server.url}/api/roster/import/preview`, { method: 'POST', headers: { 'X-Grader': '1' } })).json();
  const get = async () => (await fetch(`${server.url}/api/roster`)).json();

  test.beforeAll(async () => {
    // No roster.json yet: only groups.xlsx.
    dataRoot = makeDataRoot(test.info().outputPath('data'), { roster: false });
    await writeGroupsXlsx(xlsx(), rosterFixture().groups);
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  test('baseline import from groups.xlsx creates roster.json', async () => {
    const before = await get();
    expect(before.source).toBe('groups.xlsx');
    expect(before.xlsxNewer).toBe(false);
    expect(before.current.map((g: any) => g.group)).toEqual(['cgroup01', 'cgroup02']);
    expect((await post('ops', { ops: [] })).status).toBe(409);

    const p = await preview();
    expect(p.baseline).toBe(true);
    expect(p.items).toEqual([]);
    expect(JSON.stringify(p)).not.toContain('secret');
    const res = await post('import/apply', { incoming: p.incoming, keys: [], exercise: 'ex1' });
    expect(res.status).toBe(200);
    const saved = JSON.parse(fs.readFileSync(rosterJson(), 'utf8'));
    expect(saved).toMatchObject({ version: 1, importedFrom: 'groups.xlsx', moves: [] });
    expect(saved.groups).toEqual(rosterFixture().groups);
    const body = await res.json();
    expect(body.source).toBe('roster.json');
    expect(body.order).toContain('ex1');
    expect(body.defaultExercise).toBe('ex2');
  });

  test('a later preview lists the differences; apply with one key changes only that', async () => {
    const groups = rosterFixture().groups;
    // B moves to cgroup02, C's email is corrected, D is new in a new group.
    const edited = [
      { group: 'cgroup01', students: [groups[0].students[0]] },
      { group: 'cgroup02', students: [{ ...groups[1].students[0], email: 'gal.new@example.com' }, groups[0].students[1]] },
      { group: 'cgroup03', students: [{ name: 'דנה דור', id: '444444442', email: 'dana@example.com' }] },
    ];
    await writeGroupsXlsx(xlsx(), edited);
    const fresh = new Date(Date.now() + 5000);
    fs.utimesSync(xlsx(), fresh, fresh);
    expect((await get()).xlsxNewer).toBe(true);

    const p = await preview();
    expect(p.baseline).toBe(false);
    expect(p.items.map((i: any) => i.key).sort()).toEqual(['correct:333333334', 'join:444444442', 'move:222222226', 'newGroup:cgroup03'].sort());

    // The same bytes uploaded give the same preview.
    const uploaded = await (await upload(fs.readFileSync(xlsx()))).json();
    expect(uploaded.items.map((i: any) => i.key).sort()).toEqual(p.items.map((i: any) => i.key).sort());
    expect((await upload(Buffer.from('not an xlsx'))).status).toBe(400);

    const before = fs.readFileSync(rosterJson(), 'utf8');
    const res = await post('import/apply', { incoming: p.incoming, keys: ['correct:333333334'], exercise: 'ex2' });
    expect(res.status).toBe(200);
    const saved = JSON.parse(fs.readFileSync(rosterJson(), 'utf8'));
    expect(saved.groups.find((g: any) => g.group === 'cgroup02').students[0].email).toBe('gal.new@example.com');
    expect(saved.groups.map((g: any) => g.group)).toEqual(['cgroup01', 'cgroup02']);
    expect(saved.groups[0].students).toHaveLength(2);
    expect(saved.moves).toEqual([]);
    expect(fs.readFileSync(rosterJson(), 'utf8')).not.toBe(before);

    // A move needs its group; choosing the join without the new group is refused whole.
    const bad = await post('import/apply', { incoming: p.incoming, keys: ['join:444444442'], exercise: 'ex2' });
    expect(bad.status).toBe(400);
    expect(typeof (await bad.json()).error).toBe('string');
  });

  test('a move from ex2 shows in the roster, and ex1 keeps the old group', async () => {
    const res = await post('ops', { ops: [{ op: 'moveStudent', key: '222222226', to: 'cgroup02', exercise: 'ex2' }] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.current.find((g: any) => g.group === 'cgroup02').students.map((s: any) => s.id)).toContain('222222226');
    expect(body.file.moves).toHaveLength(1);
    expect(body.file.moves[0]).toMatchObject({ from: 'cgroup01', to: 'cgroup02', exercise: 'ex2' });

    const rebuilt = await fetch(`${server.url}/api/exercises/ex1/rebuild`, { method: 'POST', headers: GRADER, body: '{}' });
    expect(rebuilt.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(dataRoot, 'results', 'ex1', 'students.xlsx'));
    const rows = new Map<string, string>();
    workbook.worksheets[0].eachRow((row, n) => {
      if (n > 1 && row.getCell(3).text) rows.set(row.getCell(3).text, row.getCell(1).text);
    });
    expect(rows.get('222222226')).toBe('cgroup01');
  });

  test('a RosterError is a 400 with its message, and nothing is saved', async () => {
    const before = fs.readFileSync(rosterJson(), 'utf8');
    const res = await post('ops', { ops: [{ op: 'addGroup', group: 'cgroup09' }, { op: 'moveStudent', key: '999999999', to: 'cgroup01', exercise: 'ex2' }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('אינו ברשימה');
    expect(fs.readFileSync(rosterJson(), 'utf8')).toBe(before);
    expect((await post('ops', { ops: 'x' })).status).toBe(400);
  });
});

test.describe('roster api input checks', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  const rosterJson = () => path.join(dataRoot, 'roster.json');
  const apply = (incoming: unknown) =>
    fetch(`${server.url}/api/roster/import/apply`, { method: 'POST', headers: GRADER, body: JSON.stringify({ incoming, keys: [], exercise: 'ex1' }) });
  const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const tmpDirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('grader-roster-')).sort();
  const student = { name: 'א', id: '111111118', email: 'a@example.com' };

  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'), { roster: false });
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  test('a malformed incoming list is a 400 and nothing is written', async () => {
    const bad: unknown[] = [
      'cgroup01',
      [{ group: 'cgroup01', students: [{ name: 'א', email: 'a@example.com' }] }],
      [{ group: 'not-a-group', students: [student] }],
      [{ group: 'cgroup01', students: [student] }, { group: 'cgroup02', students: [{ ...student, email: 'b@example.com' }] }],
    ];
    for (const incoming of bad) {
      const res = await apply(incoming);
      expect(res.status, JSON.stringify(incoming)).toBe(400);
      expect(typeof (await res.json()).error).toBe('string');
      expect(fs.existsSync(rosterJson())).toBe(false);
    }
  });

  test('an upload leaves no temp folder behind, and a huge one is refused', async () => {
    const before = tmpDirs();
    const garbage = await fetch(`${server.url}/api/roster/import/preview`, { method: 'POST', headers: { 'X-Grader': '1', 'Content-Type': xlsxType }, body: Buffer.from('not an xlsx') });
    expect(garbage.status).toBe(400);
    // The other roster tests upload in another worker: a folder of theirs may exist for a moment.
    await expect.poll(() => tmpDirs().filter((n) => !before.includes(n))).toEqual([]);
    // Declared size only: the server refuses before reading the body (a fetch of the full body can die with EPIPE as the connection closes).
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(`${server.url}/api/roster/import/preview`, { method: 'POST', headers: { 'X-Grader': '1', 'Content-Type': xlsxType, 'Content-Length': 10_000_001 } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
        req.destroy();
      });
      req.on('error', (e) => (e as NodeJS.ErrnoException).code === 'ECONNRESET' || reject(e));
      req.flushHeaders();
    });
    const huge = { status };
    expect(huge.status).toBe(413);
    // The other roster tests upload in another worker: a folder of theirs may exist for a moment.
    await expect.poll(() => tmpDirs().filter((n) => !before.includes(n))).toEqual([]);
    expect(fs.existsSync(rosterJson())).toBe(false);
  });
});

test.describe('group page api', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  const manual = (...parts: string[]) => path.join(dataRoot, 'manual-submissions', 'ex1', ...parts);
  const JSON_HEADERS = { 'X-Grader': '1', 'Content-Type': 'application/json' };
  const put = (route: string, body: unknown) => fetch(`${server.url}/api/exercises/ex1/${route}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body) });
  const hints = async (): Promise<{ step: string; group?: string }[]> =>
    ((await (await fetch(`${server.url}/api/overview`)).json()).exercises as { key: string; hints: { step: string; group?: string }[] }[]).find((e) => e.key === 'ex1')!.hints;
  const getGroup = async (group: string) => (await fetch(`${server.url}/api/groups/${group}`)).json();
  const zipBytes = () => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('rest of a zip')]);
  const upload = (id: string, name: string, body: Uint8Array | string) =>
    fetch(`${server.url}/api/exercises/ex1/manual/${id}/zip?name=${encodeURIComponent(name)}`, {
      method: 'PUT',
      headers: { 'X-Grader': '1', 'Content-Type': 'application/zip' },
      body: body as BodyInit,
    });

  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  test('group detail across exercises', async () => {
    const detail = await getGroup('cgroup01');
    expect(detail.group).toBe('cgroup01');
    expect(detail.students.map((s: { id: string }) => s.id)).toEqual(['111111118', '222222226']);
    const ex1 = detail.exercises.find((e: { exercise: string }) => e.exercise === 'ex1');
    expect(typeof ex1.grade).toBe('number');
    expect(ex1.record.late).toBe(true);
    expect(ex1.hasMail).toBe(true);
    expect(ex1.preview).toBe('/preview/ex1/cgroup01/');
    expect(ex1.screenshot).toBe('/files/results/ex1/screenshots/cgroup01.jpg');
    expect(ex1.members.map((s: { id: string }) => s.id)).toEqual(['111111118', '222222226']);
    expect(detail.exercises.length).toBeGreaterThan(1);
    // The ungraded group has a result but no grade.
    expect((await getGroup('cgroup02')).exercises.find((e: { exercise: string }) => e.exercise === 'ex1').grade).toBeNull();
    expect((await fetch(`${server.url}/api/groups/nonsense`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/groups/222222226`)).status).toBe(200);
  });

  test('split students', async () => {
    const res = await put('group-members', { group: 'cgroup01', keep: ['111111118'] });
    expect(res.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(manual('group-members.json'), 'utf8'))).toEqual({ cgroup01: ['111111118'] });
    const ex1 = (await getGroup('cgroup01')).exercises.find((e: { exercise: string }) => e.exercise === 'ex1');
    expect(ex1.keep).toEqual(['111111118']);
    expect(ex1.members.map((s: { id: string }) => s.id)).toEqual(['111111118']);
    // B is a group of their own now.
    const apart = (await getGroup('222222226')).exercises.find((e: { exercise: string }) => e.exercise === 'ex1');
    expect(apart.members.map((s: { id: string }) => s.id)).toEqual(['222222226']);
    expect((await put('group-members', { group: 'cgroup01', keep: ['333333334'] })).status).toBe(400);
    expect((await put('group-members', { group: 'cgroup01', keep: [] })).status).toBe(400);
    expect((await put('group-members', { group: '../x', keep: ['111111118'] })).status).toBe(400);
    // Another exercise is not touched.
    expect(fs.existsSync(path.join(dataRoot, 'manual-submissions', 'ex2', 'group-members.json'))).toBe(false);
    // null removes the entry and the emptied file.
    expect((await put('group-members', { group: 'cgroup01', keep: null })).status).toBe(200);
    expect(fs.existsSync(manual('group-members.json'))).toBe(false);
  });

  test('mail senders', async () => {
    expect((await put('mail-groups', { address: 'X@Y.com', group: 'cgroup02' })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(manual('mail-groups.json'), 'utf8'))).toEqual({ 'x@y.com': 'cgroup02' });
    expect((await hints()).some((h) => h.step === 'fetch')).toBe(true);
    const ex1 = (await getGroup('cgroup02')).exercises.find((e: { exercise: string }) => e.exercise === 'ex1');
    expect(ex1.senders).toEqual(['x@y.com']);
    expect((await put('mail-groups', { address: 'not an address', group: 'cgroup02' })).status).toBe(400);
    expect((await put('mail-groups', { address: 'a@b.com', group: 'nope' })).status).toBe(400);
    expect((await put('mail-groups', { address: ' x@Y.com ', group: null })).status).toBe(200);
    expect(fs.existsSync(manual('mail-groups.json'))).toBe(false);
  });

  test('zip upload with a Hebrew name and spaces', async () => {
    const res = await upload('cgroup01', 'הגשה סופית (1).zip', zipBytes());
    expect(res.status).toBe(200);
    expect(fs.existsSync(manual('cgroup01', 'הגשה_סופית__1_.zip'))).toBe(true);
    expect((await res.json()).zip).toBe('הגשה_סופית__1_.zip');
    const manualInfo = (await getGroup('cgroup01')).exercises.find((e: { exercise: string }) => e.exercise === 'ex1').manual;
    expect(manualInfo.zip).toBe('הגשה_סופית__1_.zip');
    expect((await hints()).some((h) => h.step === 'grade' && h.group === 'cgroup01')).toBe(true);
    // A second upload keeps the first; the new zip is the newest (the one the pipeline grades).
    const older = new Date(Date.now() - 60_000);
    fs.utimesSync(manual('cgroup01', 'הגשה_סופית__1_.zip'), older, older);
    expect((await upload('cgroup01', 'b', zipBytes())).status).toBe(200);
    expect(fs.readdirSync(manual('cgroup01')).sort()).toEqual(['b.zip', 'הגשה_סופית__1_.zip'].sort());
    expect(fs.statSync(manual('cgroup01', 'b.zip')).mtimeMs).toBeGreaterThan(fs.statSync(manual('cgroup01', 'הגשה_סופית__1_.zip')).mtimeMs);
    const bad = await upload('cgroup01', 'x.zip', 'hello');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('הקובץ אינו zip');
    expect((await upload('..%2F', 'x.zip', zipBytes())).status).toBe(400);
    expect((await upload('cgroup01x', 'x.zip', zipBytes())).status).toBe(400);
    expect((await upload('222222226', '../../evil.zip', zipBytes())).status).toBe(200);
    expect(fs.readdirSync(manual('222222226'))).toEqual(['_.._evil.zip']);
  });

  test('a rebuild keeps the re-grade hint; a grade run clears it', async () => {
    const graded = () => hints().then((list) => list.filter((h) => h.step === 'grade').map((h) => h.group).sort());
    expect(await graded()).toEqual(['222222226', 'cgroup01']);
    // A save in the grades tab rebuilds the reports (results.json is written again), but grades nothing.
    const rebuild = await fetch(`${server.url}/api/exercises/ex1/rebuild`, { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    expect(rebuild.status).toBe(200);
    expect(fs.statSync(path.join(dataRoot, 'results', 'ex1', 'results.json')).mtimeMs).toBeGreaterThan(fs.statSync(manual('cgroup01', 'b.zip')).mtimeMs);
    expect(await graded()).toEqual(['222222226', 'cgroup01']);
    // A grade run starts by writing the manifest of what it grades.
    const manifest = path.join(dataRoot, '.work', 'ex1', 'manifest.json');
    fs.writeFileSync(manifest, '[]');
    const later = new Date(Date.now() + 1000);
    fs.utimesSync(manifest, later, later);
    expect(await graded()).toEqual([]);
  });

  test('an aborted upload leaves no temp file', async () => {
    const folder = manual('cgroup02');
    await new Promise<void>((resolve) => {
      const req = http.request(`${server.url}/api/exercises/ex1/manual/cgroup02/zip?name=big.zip`, {
        method: 'PUT',
        headers: { 'X-Grader': '1', 'Content-Type': 'application/zip', 'Content-Length': 5_000_000 },
      });
      req.on('error', () => resolve());
      req.write(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100_000)]), () => setTimeout(() => req.destroy(), 100));
    });
    await new Promise((r) => setTimeout(r, 300));
    const left = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
    expect(left.filter((f) => f.endsWith('.tmp') || f.endsWith('.zip'))).toEqual([]);
  });

  test('links.txt and delete', async () => {
    expect((await put('manual/cgroup03/links', { text: 'https://proj.ruppin.ac.il/cgroup03/a.zip' })).status).toBe(200);
    expect(fs.readFileSync(manual('cgroup03', 'links.txt'), 'utf8')).toContain('cgroup03/a.zip');
    expect((await hints()).some((h) => h.step === 'fetch' && h.group === 'cgroup03')).toBe(true);
    const del = (id: string) => fetch(`${server.url}/api/exercises/ex1/manual/${id}`, { method: 'DELETE', headers: { 'X-Grader': '1' } });
    expect((await del('cgroup03')).status).toBe(200);
    expect(fs.existsSync(manual('cgroup03'))).toBe(false);
    expect((await del('cgroup03')).status).toBe(404);
    // Clearing links.txt leaves no empty folder behind (it would show as a hand-added submission).
    expect((await put('manual/cgroup04/links', { text: 'https://proj.ruppin.ac.il/cgroup04/a.zip' })).status).toBe(200);
    expect((await put('manual/cgroup04/links', { text: '  ' })).status).toBe(200);
    expect(fs.existsSync(manual('cgroup04'))).toBe(false);
    // A folder that still holds a zip stays.
    expect((await put('manual/cgroup01/links', { text: 'https://proj.ruppin.ac.il/cgroup01/a.zip' })).status).toBe(200);
    expect((await put('manual/cgroup01/links', { text: '' })).status).toBe(200);
    expect(fs.existsSync(manual('cgroup01', 'b.zip'))).toBe(true);
    expect(fs.existsSync(manual('cgroup01', 'links.txt'))).toBe(false);
    // Names that are not a group or a student ID never reach the file system.
    expect((await del('..%2F')).status).toBe(400);
    expect((await del('..%2F..%2Fresults')).status).toBe(400);
    expect(fs.existsSync(path.join(dataRoot, 'manual-submissions', 'ex1'))).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, 'results', 'ex1', 'results.json'))).toBe(true);
    // A raw "/.." never matches a route.
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(`${server.url}/api/exercises/ex1/manual/..`, { method: 'DELETE', headers: { 'X-Grader': '1' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect([400, 404]).toContain(status);
    expect(fs.existsSync(path.join(dataRoot, 'manual-submissions', 'ex1'))).toBe(true);
  });
});

test.describe('semester, reports and settings', () => {
  test.describe.configure({ mode: 'default' });
  let server: TestServer;
  let dataRoot: string;
  test.beforeAll(async () => {
    dataRoot = makeDataRoot(test.info().outputPath('data'));
    server = await startTestServer(dataRoot);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  test("semester table follows each exercise's membership", async () => {
    // B moved to cgroup02 from ex2: in ex1 B still belongs to cgroup01 (graded 85 with its three comments).
    const file = rosterFixture();
    const b = file.groups[0].students.pop()!;
    file.groups[1].students.push(b);
    file.moves.push({ student: b, from: 'cgroup01', to: 'cgroup02', exercise: 'ex2', at: '2026-11-20T10:00:00.000Z' });
    fs.writeFileSync(path.join(dataRoot, 'roster.json'), JSON.stringify(file, null, 2));
    const body = await (await fetch(`${server.url}/api/semester`)).json();
    expect(body.exercises).toContain('ex1');
    const row = (id: string) => body.rows.find((r: any) => r.id === id);
    expect(row('222222226').group).toBe('cgroup02');
    expect(row('222222226').cells.ex1).toEqual(row('111111118').cells.ex1);
    expect(row('222222226').cells.ex1).toMatchObject({ status: 'נבדק' });
    expect(typeof row('222222226').cells.ex1.grade).toBe('number');
    // cgroup02 was not graded in ex1: C has no grade, and an exercise without results is null.
    expect(row('333333334').cells.ex1.grade).toBeNull();
    expect(row('333333334').cells.ex1.status).toBe('לבדיקה ידנית');
    expect(row('111111118').cells.ex2 ?? null).toBeNull();
  });

  test('settings never return secrets', async () => {
    fs.writeFileSync(path.join(dataRoot, '.env'), 'GMAIL_USER=\nGMAIL_APP_PASSWORD=abcd efgh\n');
    const res = await fetch(`${server.url}/api/settings`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain('abcd');
    const body = JSON.parse(text);
    expect(body.gmail).toEqual({ user: false, password: true });
    expect(body.rosterSource).toBe('roster.json');
    expect(typeof body.wslNat).toBe('boolean');
    expect(Array.isArray(body.urls)).toBe(true);
    expect(body.port).toBeGreaterThan(0);
  });

  test('reports list only existing files', async () => {
    const dir = path.join(dataRoot, 'results', 'ex1');
    fs.writeFileSync(path.join(dir, 'summary.html'), '<p>x</p>');
    fs.mkdirSync(path.join(dir, 'playwright-report'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'playwright-report', 'index.html'), '<p>y</p>');
    const body = await (await fetch(`${server.url}/api/exercises/ex1/reports`)).json();
    expect(body.files.map((f: any) => f.name).sort()).toEqual(['playwright-report/index.html', 'summary.html']);
    expect(body.files[0].mtime).toBeGreaterThan(0);
    expect((await fetch(`${server.url}/api/exercises/nope/reports`)).status).toBe(404);
  });

  test('the pages show the table, the reports and the settings', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/#/`);
    const row = page.locator('.semester-table tr[data-id="111111118"]');
    await expect(row).toBeVisible();
    await expect(row.locator('.grade-cell').first()).not.toHaveText('');
    await row.locator('.grade-cell').first().click();
    await expect(page).toHaveURL(/#\/groups\/cgroup01$/);
    await page.goto(`${server.url}/#/ex/ex1/reports`);
    const link = page.getByRole('link', { name: 'סיכום הציונים' });
    await expect(link).toHaveAttribute('href', '/files/results/ex1/summary.html');
    await expect(link).toHaveAttribute('target', '_blank');
    await page.goto(`${server.url}/#/settings`);
    await expect(page.getByText('GMAIL_APP_PASSWORD').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'בדיקה עצמית' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
