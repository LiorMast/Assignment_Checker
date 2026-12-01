import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { safeJoin } from './files';
import { HttpError, isAllowedHost, readJson, readRaw, Router } from './http';
import { requestHandler, wslNatHint } from './server';
import { makeDataRoot } from './test-fixtures';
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

  test('the shell renders RTL with the navigation and routes by hash', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link')).toHaveText(['סמסטר', 'קבוצות', 'הגדרות']);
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
