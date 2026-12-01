import fs from 'node:fs';
import path from 'node:path';
import { resultsDir } from './paths';

export interface LockInfo {
  pid: number;
  kind: string;
  at: string;
}

export const lockFile = (exercise: string) => path.join(resultsDir(exercise), '.lock');

function readLock(file: string): LockInfo | undefined {
  try {
    const info = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LockInfo>;
    return typeof info.pid === 'number' ? { pid: info.pid, kind: String(info.kind ?? ''), at: String(info.at ?? '') } : undefined;
  } catch {
    return undefined;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The live holder of the exercise's lock, if any (a lock of a dead process doesn't count). */
export function lockedBy(exercise: string): LockInfo | undefined {
  const info = readLock(lockFile(exercise));
  return info && alive(info.pid) ? info : undefined;
}

export function tryLock(exercise: string, kind: string): { release(): void } | { heldBy: LockInfo } {
  const file = lockFile(exercise);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      const info: LockInfo = { pid: process.pid, kind, at: new Date().toISOString() };
      fs.writeSync(fd, JSON.stringify(info));
      fs.closeSync(fd);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        process.removeListener('exit', release);
        // Only remove our own lock.
        if (readLock(file)?.pid === process.pid) fs.rmSync(file, { force: true });
      };
      process.on('exit', release);
      return { release };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = readLock(file);
      if (holder && holder.pid !== process.pid && alive(holder.pid)) return { heldBy: holder };
      fs.rmSync(file, { force: true });
    }
  }
  return { heldBy: readLock(file) ?? { pid: 0, kind: 'unknown', at: '' } };
}

export function busyMessage(exercise: string, info: LockInfo): string {
  const d = new Date(info.at);
  const since = Number.isNaN(d.getTime()) ? info.at : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${exercise} is busy: ${info.kind} (pid ${info.pid}) since ${since}`;
}
