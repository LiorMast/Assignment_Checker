import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resultsDir } from '../../grader/paths';
import { loadRoster, loadRosterFile, ROSTER_FILE, ROSTER_JSON, rosterSource, saveRosterFile, type Roster } from '../../grader/roster';
import { applyRosterOp, rosterFileProblem, rosterImportDiff, RosterError, type RosterDiffItem, type RosterFile, type RosterGroup, type RosterOp } from '../../grader/roster-file';
import { exerciseOrder } from '../../grader/schedule';
import type { EventHub } from '../events';
import { HttpError, readJson, readRaw, sendJson, type Router } from '../http';

const MAX_UPLOAD = 10_000_000;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Roster as a list of groups (the xlsx's, when roster.json doesn't exist yet). */
const groupsOf = (roster: Roster): RosterGroup[] => [...roster.groups].map(([group, students]) => ({ group, students }));

const mtime = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The first exercise without a results.json (where a change usually starts), else the last. */
function defaultExercise(order: string[]): string {
  return order.find((ex) => !fs.existsSync(path.join(resultsDir(ex), 'results.json'))) ?? order.at(-1) ?? '';
}

async function state() {
  const order = exerciseOrder();
  const source = rosterSource() ?? null;
  const file = loadRosterFile();
  let current: RosterGroup[] = file?.groups ?? [];
  if (!file && source === 'groups.xlsx') current = groupsOf((await loadRoster())!);
  return {
    source,
    ...(file ? { file } : {}),
    current,
    // The pipeline ignores groups.xlsx once roster.json exists, so a newer xlsx may hold changes it will never see.
    xlsxNewer: !!file && mtime(ROSTER_FILE) > mtime(ROSTER_JSON),
    order,
    defaultExercise: defaultExercise(order),
  };
}

/** Reads the uploaded xlsx (or groups.xlsx from the data root, for an empty body) through a temp file. */
async function readIncoming(req: import('node:http').IncomingMessage): Promise<RosterGroup[]> {
  const bytes = await readRaw(req, MAX_UPLOAD);
  let roster: Roster | undefined;
  if (!bytes.length) {
    if (!fs.existsSync(ROSTER_FILE)) throw new HttpError(404, 'לא נמצא הקובץ groups.xlsx');
    roster = await parse(ROSTER_FILE);
  } else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grader-roster-'));
    try {
      const file = path.join(dir, 'groups.xlsx');
      fs.writeFileSync(file, bytes);
      roster = await parse(file);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return groupsOf(roster!);
}

async function parse(file: string): Promise<Roster | undefined> {
  try {
    return await loadRoster(file);
  } catch {
    throw new HttpError(400, 'הקובץ אינו קובץ xlsx תקין');
  }
}

function checkIncoming(value: unknown): RosterGroup[] {
  const ok =
    Array.isArray(value) &&
    value.every((g) => isObject(g) && typeof g.group === 'string' && Array.isArray(g.students) && g.students.every((s) => isObject(s) && typeof s.name === 'string' && typeof s.id === 'string' && typeof s.email === 'string'));
  if (!ok) throw new HttpError(400, 'גוף הבקשה אינו תקין');
  return value as RosterGroup[];
}

const noRoster = () => new HttpError(409, 'יש לייבא קודם את groups.xlsx');

/** A RosterError is the caller's (400, Hebrew message); anything else stays internal. */
function asHttp<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RosterError) throw new HttpError(400, error.message);
    throw error;
  }
}

function save(file: RosterFile, order: string[]): void {
  if (rosterFileProblem(file, order)) throw new HttpError(400, 'רשימת הקבוצות אינה תקינה');
  saveRosterFile(file);
}

/** The groups page's API: the roster, edits (ops), and the import from groups.xlsx. */
export function registerRosterApi(router: Router, hub: EventHub): void {
  router.add('GET', '/api/roster', async (_req, res) => sendJson(res, 200, await state()));

  router.add('POST', '/api/roster/ops', async (req, res) => {
    const body = await readJson<{ ops?: unknown }>(req);
    if (!isObject(body) || !Array.isArray(body.ops) || !body.ops.every((op) => isObject(op) && typeof op.op === 'string')) throw new HttpError(400, 'גוף הבקשה אינו תקין');
    let file = loadRosterFile();
    if (!file) throw noRoster();
    const order = exerciseOrder();
    const now = new Date().toISOString();
    // All or nothing: the file is written once, after every op applied.
    asHttp(() => {
      for (const op of body.ops as RosterOp[]) file = applyRosterOp(file!, op, order, now);
    });
    save(file!, order);
    sendJson(res, 200, await state());
    hub.broadcast({ type: 'changed', what: 'roster' });
  });

  router.add('POST', '/api/roster/import/preview', async (req, res) => {
    const incoming = await readIncoming(req);
    const file = loadRosterFile();
    const items: RosterDiffItem[] = file ? rosterImportDiff(file, incoming) : [];
    sendJson(res, 200, { baseline: !file, incoming, items });
  });

  router.add('POST', '/api/roster/import/apply', async (req, res) => {
    const body = await readJson<{ incoming?: unknown; keys?: unknown; exercise?: unknown }>(req);
    if (!isObject(body) || !Array.isArray(body.keys) || !body.keys.every((k) => typeof k === 'string')) throw new HttpError(400, 'גוף הבקשה אינו תקין');
    const incoming = checkIncoming(body.incoming);
    const order = exerciseOrder();
    const now = new Date().toISOString();
    const current = loadRosterFile();
    if (!current) {
      save({ version: 1, importedFrom: 'groups.xlsx', importedAt: now, groups: incoming, moves: [] }, order);
    } else {
      const exercise = typeof body.exercise === 'string' ? body.exercise : '';
      const keys = new Set(body.keys as string[]);
      let next = current;
      asHttp(() => {
        for (const item of rosterImportDiff(current, incoming)) {
          if (!keys.has(item.key)) continue;
          const op = 'exercise' in item.op ? { ...item.op, exercise } : item.op;
          next = applyRosterOp(next, op, order, now);
        }
      });
      save(next, order);
    }
    sendJson(res, 200, await state());
    hub.broadcast({ type: 'changed', what: 'roster' });
  });
}
