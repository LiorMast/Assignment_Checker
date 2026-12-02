import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../../grader/files';
import { findGroup } from '../../grader/mail-parse';
import { manualDir } from '../../grader/paths';
import { manualFolderId } from '../../grader/prepare';
import { groupMembersFile, loadRoster, loadRosterFile, type Roster } from '../../grader/roster';
import { membershipAt, rosterFromGroups } from '../../grader/roster-file';
import { exerciseOrder } from '../../grader/schedule';
import type { EventHub } from '../events';
import { safeJoin } from '../files';
import { exerciseParam, HttpError, readJson, readRaw, sendJson, type Router } from '../http';
import { groupDetail, isGroupParam, submissionRows } from '../status';

const MAX_ZIP = 100_000_000;
const MAX_LINKS = 100_000;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const badBody = () => new HttpError(400, 'גוף הבקשה אינו תקין');

/** The zip's stored name: letters, digits, `.`, `_`, `-` kept (any script), everything else `_`, always ending in .zip. */
export function zipFileName(name: string | null | undefined): string {
  let base = (name ?? '').replace(/[^\p{L}\p{N}._-]/gu, '_').replace(/^\.+/, '').slice(0, 120);
  if (!base || /^zip$/i.test(base)) return 'submission.zip';
  if (!/\.zip$/i.test(base)) base += '.zip';
  return base;
}

/** The submission folder's name from the URL (cgroupNN or a student ID, exactly), else 400. */
function folderParam(id: string): string {
  if (manualFolderId(id) !== id) throw new HttpError(400, 'שם התיקייה אינו קבוצה או תעודת זהות');
  return id;
}

/** A JSON map file (`group-members.json`, `mail-groups.json`); {} when missing. A damaged file is a 409: it is not overwritten blindly. */
function readMap<T>(file: string): Record<string, T> {
  if (!fs.existsSync(file)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    if (isObject(data)) return data as Record<string, T>;
  } catch {
    /* falls through */
  }
  throw new HttpError(409, `הקובץ ${path.basename(file)} פגום. תקנו או מחקו אותו ידנית.`);
}

/** Writes the map, or deletes the file when it is empty (an empty file would only be noise next to the real ones). */
function writeMap(file: string, map: Record<string, unknown>): void {
  if (Object.keys(map).length) writeFileAtomic(file, JSON.stringify(map, null, 2) + '\n');
  else fs.rmSync(file, { force: true });
}

/** The roster as the exercise has it before group-members.json is applied. */
async function baseRoster(exercise: string): Promise<Roster | undefined> {
  const file = loadRosterFile();
  return file ? rosterFromGroups(membershipAt(file, exercise, exerciseOrder())) : loadRoster();
}

/** The group page's API: the group across exercises, and the per-exercise fixes that write the existing files in manual-submissions/. */
export function registerGroupsApi(router: Router, hub: EventHub): void {
  router.add('GET', '/api/groups/:group', async (_req, res, params) => {
    if (!isGroupParam(params.group)) throw new HttpError(404, 'אין קבוצה כזו');
    sendJson(res, 200, await groupDetail(params.group));
  });

  router.add('GET', '/api/exercises/:ex/submissions', (_req, res, params) => {
    sendJson(res, 200, { rows: submissionRows(exerciseParam(params.ex)) });
  });

  router.add('PUT', '/api/exercises/:ex/group-members', async (req, res, params) => {
    const ex = exerciseParam(params.ex);
    const body = await readJson<{ group?: unknown; keep?: unknown }>(req);
    if (!isObject(body) || typeof body.group !== 'string' || findGroup(body.group) !== body.group) throw badBody();
    const group = body.group;
    const file = groupMembersFile(ex);
    const map = readMap<string[]>(file);
    if (body.keep === null) delete map[group];
    else {
      if (!Array.isArray(body.keep) || !body.keep.length || !body.keep.every((id) => typeof id === 'string')) throw badBody();
      const students = (await baseRoster(ex))?.groups.get(group);
      if (!students) throw new HttpError(400, `הקבוצה ${group} אינה ברשימה`);
      const keep = [...new Set(body.keep as string[])];
      const unknown = keep.find((id) => !students.some((s) => s.id === id));
      if (unknown) throw new HttpError(400, `${unknown} אינו סטודנט של ${group}`);
      map[group] = keep;
    }
    writeMap(file, map);
    sendJson(res, 200, await groupDetail(group));
    hub.broadcast({ type: 'changed', what: 'fixes', exercise: ex });
  });

  router.add('PUT', '/api/exercises/:ex/mail-groups', async (req, res, params) => {
    const ex = exerciseParam(params.ex);
    const body = await readJson<{ address?: unknown; group?: unknown }>(req);
    if (!isObject(body) || typeof body.address !== 'string') throw badBody();
    const address = body.address.trim().toLowerCase();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)) throw new HttpError(400, 'כתובת המייל אינה תקינה');
    if (body.group !== null && (typeof body.group !== 'string' || findGroup(body.group) !== body.group)) throw badBody();
    const file = path.join(manualDir(ex), 'mail-groups.json');
    const map = readMap<string>(file);
    // Files edited by hand may hold other casings of the same address.
    for (const key of Object.keys(map)) if (key.toLowerCase() === address) delete map[key];
    if (body.group !== null) map[address] = body.group as string;
    writeMap(file, map);
    sendJson(res, 200, { senders: Object.entries(map).map(([from, group]) => ({ address: from, group })) });
    hub.broadcast({ type: 'changed', what: 'fixes', exercise: ex });
  });

  router.add('PUT', '/api/exercises/:ex/manual/:id/zip', async (req, res, params) => {
    const ex = exerciseParam(params.ex);
    const id = folderParam(params.id);
    const bytes = await readRaw(req, MAX_ZIP);
    if (bytes.length < 4 || bytes.readUInt32BE(0) !== 0x504b0304) throw new HttpError(400, 'הקובץ אינו zip');
    const name = zipFileName(new URL(req.url ?? '/', 'http://localhost').searchParams.get('name'));
    const folder = path.join(manualDir(ex), id);
    // Nothing is written until the whole body arrived, so an aborted upload leaves no partial or temp file.
    writeFileAtomic(path.join(folder, name), bytes);
    // One zip per folder: an older one would only be a warning at the next run.
    for (const other of fs.readdirSync(folder)) if (other !== name && other.toLowerCase().endsWith('.zip')) fs.rmSync(path.join(folder, other), { force: true });
    sendJson(res, 200, { zip: name });
    hub.broadcast({ type: 'changed', what: 'submissions', exercise: ex });
  });

  router.add('PUT', '/api/exercises/:ex/manual/:id/links', async (req, res, params) => {
    const ex = exerciseParam(params.ex);
    const id = folderParam(params.id);
    const body = await readJson<{ text?: unknown }>(req, MAX_LINKS + 1000);
    if (!isObject(body) || typeof body.text !== 'string' || body.text.length > MAX_LINKS) throw badBody();
    const file = path.join(manualDir(ex), id, 'links.txt');
    if (body.text.trim()) writeFileAtomic(file, body.text);
    else fs.rmSync(file, { force: true });
    sendJson(res, 200, { links: body.text.trim() ? body.text : null });
    hub.broadcast({ type: 'changed', what: 'submissions', exercise: ex });
  });

  router.add('DELETE', '/api/exercises/:ex/manual/:id', (_req, res, params) => {
    const ex = exerciseParam(params.ex);
    const id = folderParam(params.id);
    const folder = safeJoin(manualDir(ex), id);
    if (!folder || !fs.existsSync(folder)) throw new HttpError(404, 'אין הגשה ידנית כזו');
    fs.rmSync(folder, { recursive: true, force: true });
    sendJson(res, 200, { ok: true });
    hub.broadcast({ type: 'changed', what: 'submissions', exercise: ex });
  });
}
