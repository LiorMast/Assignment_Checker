import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { exercises } from '../exercises/registry';
import { busyMessage, lockedBy } from '../grader/lock';
import { findGroup } from '../grader/mail-parse';
import { DATA_ROOT, resultsDir, ROOT } from '../grader/paths';
import { loadSchedule } from '../grader/schedule';
import type { EventHub, JobKind, JobSummary } from './events';
import { HttpError } from './http';

/**
 * Runs the pipeline's command-line steps as child processes: one job at a time, the output streamed
 * to the pages (`job-line` events) and kept in a log file. The command line is built from an
 * allowlist (`jobArgs`): no shell, and every option is validated before it reaches a script.
 */

export const JOB_KINDS: readonly JobKind[] = ['fetch', 'grade', 'report', 'calibrate', 'selftest'];

export interface JobOptions {
  since?: string;
  deadline?: string;
  noLabel?: boolean;
  group?: string;
  student?: string;
  offline?: boolean;
  workers?: number;
}

const bad = (message: string) => new HttpError(400, message);

/** A real calendar date written YYYY-MM-DD. */
function validDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function stringOption(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw bad(`${label}: ערך לא תקין`);
  return value.trim();
}

/** The script and arguments for a job, validated against the allowlist; throws HttpError(400, Hebrew) for anything else. */
export function jobArgs(kind: JobKind, exercise: string | undefined, o: JobOptions = {}): { script: string; args: string[] } {
  if (!JOB_KINDS.includes(kind)) throw bad('סוג פעולה לא מוכר');
  if (kind === 'selftest') return { script: require.resolve('@playwright/test/cli'), args: ['test', '--project=selftest'] };
  if (!exercise || !/^ex\d+[a-z]?$/.test(exercise)) throw bad('חסר תרגיל תקין');

  if (kind === 'fetch') {
    if (!loadSchedule().some((e) => e.key === exercise)) throw bad(`התרגיל ${exercise} אינו בלוח הזמנים`);
    const args = [exercise];
    const since = stringOption(o.since, 'מתאריך');
    if (since !== undefined) {
      if (!validDate(since)) throw bad('התאריך "מתאריך" אינו תקין (YYYY-MM-DD)');
      args.push('--since', since);
    }
    const deadline = stringOption(o.deadline, 'מועד הגשה');
    if (deadline !== undefined) {
      const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2}))?$/.exec(deadline);
      if (!m || !validDate(m[1]) || (m[2] !== undefined && (Number(m[2]) > 23 || Number(m[3]) > 59))) {
        throw bad('מועד ההגשה אינו תקין (YYYY-MM-DD או YYYY-MM-DD HH:mm)');
      }
      args.push('--deadline', deadline);
    }
    if (o.noLabel === true) args.push('--no-label');
    return { script: path.join(ROOT, 'grader', 'fetch-mail.ts'), args };
  }

  if (!exercises[exercise]) throw bad(`אין בודק אוטומטי לתרגיל ${exercise}`);
  if (kind === 'report' || kind === 'calibrate') {
    return { script: path.join(ROOT, 'grader', `${kind}.ts`), args: [exercise] };
  }

  // grade
  const args = [exercise];
  const group = stringOption(o.group, 'קבוצה');
  const student = stringOption(o.student, 'סטודנט');
  if (group !== undefined && student !== undefined) throw bad('אפשר לבחור קבוצה או סטודנט, לא שניהם');
  if (group !== undefined) {
    const m = /^(?:cgroup\s*)?0*(\d{1,3})$/i.exec(group);
    const name = m && findGroup(`cgroup${m[1]}`);
    if (!name) throw bad('שם הקבוצה אינו תקין (למשל cgroup12 או 12)');
    args.push('--group', name);
  }
  if (student !== undefined) {
    if (!/^\d{8,9}$/.test(student)) throw bad('תעודת הזהות צריכה להיות 8 או 9 ספרות');
    args.push('--student', student);
  }
  if (o.offline === true) args.push('--offline');
  if (o.workers !== undefined && o.workers !== null) {
    if (!Number.isInteger(o.workers) || o.workers < 1 || o.workers > 16) throw bad('מספר התהליכים צריך להיות מספר שלם בין 1 ל-16');
    args.push(`--workers=${o.workers}`);
  }
  return { script: path.join(ROOT, 'grader', 'cli.ts'), args };
}

export interface Resolved {
  file: string;
  args: string[];
}

/** The real command: node running tsx on the script (or Playwright's CLI for the self-tests). */
export function defaultResolve(kind: JobKind, exercise: string | undefined, options: JobOptions): Resolved {
  const { script, args } = jobArgs(kind, exercise, options);
  if (kind === 'selftest') return { file: process.execPath, args: [script, ...args] };
  return { file: process.execPath, args: [require.resolve('tsx/cli'), script, ...args] };
}

const KIND_LABEL: Record<JobKind, string> = {
  fetch: 'הורדת מיילים',
  grade: 'בדיקה',
  report: 'עדכון דוחות',
  calibrate: 'כיול מול בדיקה ידנית',
  selftest: 'בדיקות עצמיות',
};

const MAX_LINES = 5000;
const KEEP_JOBS = 20;
const KILL_AFTER_MS = 5000;

const defaultLogsDir = (exercise?: string) => (exercise ? path.join(resultsDir(exercise), 'logs') : path.join(DATA_ROOT, 'results', 'logs'));

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

interface Job {
  summary: JobSummary;
  lines: string[];
  child: ChildProcess;
  log: fs.WriteStream | undefined;
  stopRequested: boolean;
  killTimer?: ReturnType<typeof setTimeout>;
  closed: Promise<void>;
}

export interface JobRunnerOptions {
  /** Where a job's log file goes; the default is results/<ex>/logs (results/logs without an exercise). */
  logsDir?: (exercise?: string) => string;
}

export class JobRunner {
  private readonly jobs: Job[] = [];
  private counter = 0;
  private readonly logsDir: (exercise?: string) => string;

  constructor(
    private readonly hub: EventHub,
    private readonly resolve: (kind: JobKind, exercise: string | undefined, options: JobOptions) => Resolved = defaultResolve,
    options: JobRunnerOptions = {},
  ) {
    this.logsDir = options.logsDir ?? defaultLogsDir;
  }

  private running(): Job | undefined {
    return this.jobs.find((j) => j.summary.status === 'running');
  }

  start(kind: JobKind, exercise: string | undefined, options: JobOptions = {}): JobSummary {
    const running = this.running();
    if (running) throw new HttpError(409, `כבר רצה פעולה: ${running.summary.label}. אפשר להפעיל פעולה חדשה כשתסתיים.`);
    // An exercise name becomes a path (lock, log folder): only a plain key is allowed, for every kind.
    if (exercise !== undefined && !/^ex\d+[a-z]?$/.test(exercise)) throw bad('שם תרגיל לא תקין');
    // The self-tests belong to no exercise (their log goes to results/logs).
    if (kind === 'selftest') exercise = undefined;
    // The options are checked first: a bad request is a 400 whether or not the exercise is busy.
    const { file, args } = this.resolve(kind, exercise, options);
    if (exercise) {
      const holder = lockedBy(exercise);
      if (holder) throw new HttpError(409, busyMessage(exercise, holder));
    }

    const startedAt = new Date();
    const id = `${startedAt.getTime().toString(36)}-${++this.counter}`;
    const summary: JobSummary = {
      id,
      kind,
      ...(exercise ? { exercise } : {}),
      label: exercise ? `${KIND_LABEL[kind]} · ${exercise}` : KIND_LABEL[kind],
      startedAt: startedAt.toISOString(),
      status: 'running',
    };
    const child = spawn(file, args, { cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0' } });
    const job: Job = { summary, lines: [], child, log: this.openLog(kind, exercise, startedAt), stopRequested: false, closed: Promise.resolve() };
    this.jobs.push(job);
    while (this.jobs.length > KEEP_JOBS) this.jobs.shift();

    const feed = (stream: NodeJS.ReadableStream) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        const parts = (rest + chunk).split(/\r?\n/);
        rest = parts.pop() ?? '';
        for (const line of parts) this.addLine(job, line);
      });
      stream.on('end', () => {
        if (rest) this.addLine(job, rest);
        rest = '';
      });
    };
    feed(child.stdout!);
    feed(child.stderr!);

    job.closed = new Promise<void>((resolve) => {
      let finished = false;
      const finish = (code: number | null, error?: Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(job.killTimer);
        if (error) this.addLine(job, `could not start: ${error.message}`);
        if (job.stopRequested) this.killGroup(child, 'SIGKILL'); // browsers the step left behind
        summary.endedAt = new Date().toISOString();
        if (code !== null) summary.exitCode = code;
        summary.status = job.stopRequested ? 'stopped' : code === 0 ? 'done' : 'failed';
        job.log?.end();
        this.hub.broadcast({ type: 'job', job: { ...summary } });
        resolve();
      };
      child.once('error', (error) => finish(null, error));
      child.once('close', (code) => finish(code));
    });
    this.hub.broadcast({ type: 'job', job: { ...summary } });
    return { ...summary };
  }

  stop(id: string): void {
    const job = this.jobs.find((j) => j.summary.id === id);
    if (!job) throw new HttpError(404, 'אין פעולה כזו');
    if (job.summary.status !== 'running') return;
    this.terminate(job);
  }

  /** Stops the running job (if any) and waits for it; for the server's shutdown. */
  async close(): Promise<void> {
    const job = this.running();
    if (!job) return;
    this.terminate(job);
    await job.closed;
  }

  list(): JobSummary[] {
    return this.jobs.map((j) => ({ ...j.summary })).reverse();
  }

  get(id: string): JobSummary & { lines: string[] } {
    const job = this.jobs.find((j) => j.summary.id === id);
    if (!job) throw new HttpError(404, 'אין פעולה כזו');
    return { ...job.summary, lines: [...job.lines] };
  }

  private terminate(job: Job): void {
    if (job.stopRequested) return;
    job.stopRequested = true;
    this.killGroup(job.child, 'SIGTERM');
    job.killTimer = setTimeout(() => this.killGroup(job.child, 'SIGKILL'), KILL_AFTER_MS);
  }

  /** Signals the child's whole process group (the child is its leader: it was spawned detached). */
  private killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch {
      /* already gone */
    }
  }

  private addLine(job: Job, line: string): void {
    job.lines.push(line);
    if (job.lines.length > MAX_LINES) job.lines.splice(0, job.lines.length - MAX_LINES);
    job.log?.write(`${line}\n`);
    this.hub.broadcast({ type: 'job-line', id: job.summary.id, line });
  }

  private openLog(kind: JobKind, exercise: string | undefined, at: Date): fs.WriteStream | undefined {
    try {
      const dir = this.logsDir(exercise);
      fs.mkdirSync(dir, { recursive: true });
      const stream = fs.createWriteStream(path.join(dir, `${stamp(at)}-${kind}.log`));
      stream.on('error', (error) => console.error('writing the job log failed:', error));
      return stream;
    } catch (error) {
      console.error('opening the job log failed:', error);
      return undefined;
    }
  }
}
