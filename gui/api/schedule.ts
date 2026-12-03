import fs from 'node:fs';
import { exercises } from '../../exercises/registry';
import { sha256, writeFileAtomic } from '../../grader/files';
import { manualDir, resultsDir, submissionsDir, unzippedDir, workDir } from '../../grader/paths';
import { loadRosterFile } from '../../grader/roster';
import { SCHEDULE_FILE } from '../../grader/schedule';
import { planSchedule, scheduleRows, writeScheduleText, type InUse, type ScheduleRow } from '../../grader/schedule-text';
import type { EventHub } from '../events';
import { HttpError, readJson, sendJson, type Router } from '../http';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function readText(): string | undefined {
  try {
    return fs.readFileSync(SCHEDULE_FILE, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * The schedule's exercises that may not be removed or renamed, with the reason: an automatic grader,
 * any data folder, or a move in roster.json (which would no longer load without it).
 */
function inUse(rows: ScheduleRow[]): InUse {
  let moves: string[] = [];
  try {
    moves = loadRosterFile()?.moves.map((m) => m.exercise) ?? [];
  } catch {
    /* an unreadable roster.json: the roster page reports it */
  }
  const used: InUse = {};
  for (const { key } of rows) {
    if (exercises[key]) used[key] = 'יש לו בודק אוטומטי';
    else if ([submissionsDir, resultsDir, manualDir, workDir, unzippedDir].some((dir) => fs.existsSync(dir(key)))) used[key] = 'יש לו כבר הגשות או תוצאות';
    else if (moves.includes(key)) used[key] = 'שינויי ההרכב ברשימת הקבוצות מפנים אליו';
  }
  return used;
}

/** The rows, the exercises in use, and the file's version (its hash): a save names the version it was based on. */
function state(text: string | undefined) {
  const rows = text === undefined ? [] : scheduleRows(text);
  return { rows, inUse: inUse(rows), version: sha256(text ?? '') };
}

function checkBody(value: unknown): { base: string; rows: ScheduleRow[] } {
  const ok =
    isObject(value) &&
    typeof value.base === 'string' &&
    Array.isArray(value.rows) &&
    value.rows.length <= 100 &&
    value.rows.every((r) => isObject(r) && ['key', 'title', 'publish', 'due'].every((k) => typeof r[k] === 'string' && (r[k] as string).length <= 200));
  if (!ok) throw new HttpError(400, 'גוף הבקשה אינו תקין');
  return value as { base: string; rows: ScheduleRow[] };
}

/**
 * `GET /api/schedule` (the exercises of exercises/schedule.md, and which are in use) and
 * `PUT /api/schedule` (`{ base, rows }`: the whole table, with added, edited and removed exercises).
 * A save based on an older version of the file is refused with 409, a table that fails `planSchedule`
 * with 400. The rows are written sorted by publish date; unchanged rows keep their lines.
 */
export function registerScheduleApi(router: Router, hub: EventHub): void {
  router.add('GET', '/api/schedule', (_req, res) => sendJson(res, 200, state(readText())));
  router.add('PUT', '/api/schedule', async (req, res) => {
    const body = checkBody(await readJson(req));
    const text = readText() ?? '';
    if (sha256(text) !== body.base) throw new HttpError(409, 'לוח הזמנים השתנה בינתיים. טענו אותו מחדש ונסו שוב.');
    const old = scheduleRows(text);
    const plan = planSchedule(old, body.rows, inUse(old));
    if ('problem' in plan) throw new HttpError(400, plan.problem);
    const next = writeScheduleText(text, plan.rows);
    if (next !== text) {
      writeFileAtomic(SCHEDULE_FILE, next);
      hub.broadcast({ type: 'changed', what: 'schedule' });
    }
    sendJson(res, 200, state(next));
  });
}
