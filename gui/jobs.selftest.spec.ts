import { test, expect } from '@playwright/test';
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The test process must never lock or write under the real project root: every lock is taken by a
// child process whose GRADER_DATA_ROOT is a temp folder.
const ROOT = path.resolve(__dirname, '..');
const TSX = require.resolve('tsx/cli');
const LOCK_MODULE = path.join(ROOT, 'grader', 'lock').replace(/\\/g, '/');

const envFor = (dataRoot: string) => ({ ...process.env, GRADER_DATA_ROOT: dataRoot });
const tsxEval = (dataRoot: string, code: string) =>
  execFileSync(process.execPath, [TSX, '-e', code], { env: envFor(dataRoot), encoding: 'utf8' });

/** Starts a child that takes the lock and keeps it; resolves when it prints "locked". */
async function holdLock(dataRoot: string, exercise: string): Promise<ChildProcess> {
  const code = `const { tryLock } = require('${LOCK_MODULE}'); const l = tryLock('${exercise}', 'grade'); console.log('then' in l ? 'x' : ('heldBy' in l ? 'busy' : 'locked')); setTimeout(() => {}, 10000);`;
  const child = spawn(process.execPath, [TSX, '-e', code], { env: envFor(dataRoot), stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', () => reject(new Error('lock holder exited early')));
    child.stdout!.on('data', (d) => (String(d).includes('locked') ? resolve() : reject(new Error(`holder said ${d}`))));
  });
  return child;
}

test.describe('exercise lock', () => {
  test('a second lock is refused while the first is held', async ({}, testInfo) => {
    const root = path.join(testInfo.outputPath(), 'data');
    const holder = await holdLock(root, 'ex1');
    try {
      const out = tsxEval(root, `const { tryLock } = require('${LOCK_MODULE}'); const l = tryLock('ex1', 'report'); console.log(JSON.stringify(l.heldBy ?? null));`);
      const info = JSON.parse(out.trim());
      expect(info.pid).toBeGreaterThan(0);
      expect(info.kind).toBe('grade');
    } finally {
      holder.kill();
    }
  });

  test('a lock left by a dead process is taken over', async ({}, testInfo) => {
    const root = path.join(testInfo.outputPath(), 'data');
    fs.mkdirSync(path.join(root, 'results', 'ex1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'results', 'ex1', '.lock'), JSON.stringify({ pid: 999999, kind: 'grade', at: new Date().toISOString() }));
    const out = tsxEval(root, `const { tryLock, lockedBy } = require('${LOCK_MODULE}'); const l = tryLock('ex1', 'report'); console.log(('release' in l) + ' ' + lockedBy('ex1')?.kind); l.release(); console.log(String(lockedBy('ex1')));`);
    expect(out.trim().split(/\r?\n/)).toEqual(['true report', 'undefined']);
  });

  test('npm run report refuses while the exercise is locked', async ({}, testInfo) => {
    const root = path.join(testInfo.outputPath(), 'data');
    const holder = await holdLock(root, 'ex1');
    try {
      const run = spawnSync(process.execPath, [TSX, path.join(ROOT, 'grader', 'report.ts'), 'ex1'], { env: envFor(root), encoding: 'utf8' });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('is busy');
    } finally {
      holder.kill();
    }
  });

  test('racing processes against a stale lock: exactly one wins', async ({}, testInfo) => {
    const root = path.join(testInfo.outputPath(), 'data');
    fs.mkdirSync(path.join(root, 'results', 'ex1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'results', 'ex1', '.lock'), JSON.stringify({ pid: 999999, kind: 'grade', at: new Date().toISOString() }));
    // Each child waits for the start time, tries once, and keeps a won lock for a while.
    const start = Date.now() + 3000;
    const code = `const { tryLock } = require('${LOCK_MODULE}'); setTimeout(() => { const l = tryLock('ex1', 'race'); console.log('heldBy' in l ? 'lost' : 'won'); setTimeout(() => {}, 1500); }, ${start} - Date.now());`;
    const runs = Array.from({ length: 6 }, () =>
      new Promise<string>((resolve) => {
        const child = spawn(process.execPath, [TSX, '-e', code], { env: envFor(root), stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        child.stdout!.on('data', (d) => (out += d));
        child.on('exit', () => resolve(out.replace(/\x1b\[[0-9;]*m/g, '').trim()));
      }),
    );
    const results = await Promise.all(runs);
    expect(results.filter((r) => r === 'won')).toHaveLength(1);
    expect(results.filter((r) => r === 'lost')).toHaveLength(5);
  });
});
