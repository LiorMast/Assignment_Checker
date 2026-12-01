import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { safeJoin } from './files';
import { isAllowedHost } from './http';
import { wslNatHint } from './server';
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
