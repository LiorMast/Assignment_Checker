import { exercises, type ExerciseInfo } from '../../exercises/registry';
import { loadEdits, saveEdits, type GradeEdits } from '../../grader/edits';
import { findTab, serviceAccount, sheetsClient, SheetsError, type SheetsClient, type Tab } from '../../grader/google-sheets';
import { lockedBy } from '../../grader/lock';
import { keepOnlineRows, loadSnapshot, normalizeGrid, publishDiff, publishedValues, publishRequests, newTabIndex, sameGrid, saveSnapshot } from '../../grader/online-sheet';
import { publishGrid, type PublishGrid } from '../../grader/output';
import { loadSettings, saveSettings, spreadsheetIdOf, type Settings } from '../../grader/settings';
import { changesToEdits, compareSheet, isEmptyChanges, type Grid, type SheetChanges } from '../../grader/sheet-changes';
import type { StudentResult } from '../../grader/types';
import type { EventHub } from '../events';
import { exerciseParam, HttpError, readJson, requestUrl, sendJson, type Router } from '../http';
import type { IncomingMessage } from 'node:http';
import { loadAutomaticResults, type Rebuilder } from '../rebuild';

/**
 * The course's online grades sheet (the source of truth): the settings that point at it, and per exercise a sync
 * (the sheet's changes become hand edits) and a publish (the exercise's tab is written), refused while the tab holds
 * changes made online since the last publish or sync.
 */

const BUSY = new HttpError(409, 'התרגיל בטיפול כרגע (בדיקה, הורדה או בניית דוחות). נסו שוב בעוד רגע.');

/** Google failures reach the page as their Hebrew message. */
async function google<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SheetsError) throw new HttpError(error.status, error.message);
    throw error;
  }
}

function settingsOrError(): Settings {
  try {
    return loadSettings();
  } catch {
    throw new HttpError(500, 'קובץ ההגדרות settings.json פגום');
  }
}

/** The service account's email, for "share the sheet with …"; undefined without a usable key. */
function keyEmail(): string | undefined {
  try {
    return serviceAccount()?.client_email;
  } catch {
    return undefined;
  }
}

/** What `GET /api/settings` shows about the online sheet. */
export function onlineSettings() {
  const s = settingsOrError();
  const email = keyEmail();
  return { sheet: s.onlineSheet ?? null, lastYearSheet: s.lastYearSheet ?? null, key: { present: !!email, email: email ?? null } };
}

interface Online {
  id: string;
  sheets: SheetsClient;
  tabs: Tab[];
  tab: Tab | undefined;
  /** The tab's values; empty when there is no tab. */
  grid: Grid;
}

async function readOnline(info: ExerciseInfo): Promise<Online> {
  const id = spreadsheetIdOf(settingsOrError().onlineSheet);
  if (!id) throw new HttpError(400, 'לא הוגדר מיקום פרסום מקוון. הגדירו אותו בדף ההגדרות.');
  return google(async () => {
    const sheets = sheetsClient();
    if (!sheets) throw new HttpError(400, 'חסר מפתח חשבון השירות של Google (google-service-account.json). ההוראות בדף ההגדרות.');
    const { tabs } = await sheets.spreadsheet(id);
    const tab = findTab(tabs, info.sheetName);
    return { id, sheets, tabs, tab, grid: tab ? await sheets.readTab(id, tab.title) : [] };
  });
}

const tabUrl = (id: string, sheetId?: number) => `https://docs.google.com/spreadsheets/d/${id}/edit${sheetId === undefined ? '' : `#gid=${sheetId}`}`;

/** Whether the tab was changed online since this app last wrote or read it (without a record: unless it already shows the local grades). */
function changedOnline(info: ExerciseInfo, online: Online, automatic: StudentResult[], edits: GradeEdits | undefined): boolean {
  if (!online.tab) return false;
  const snapshot = loadSnapshot(info.key, online.id);
  if (snapshot && snapshot.title.trim() === online.tab.title.trim()) return JSON.stringify(normalizeGrid(online.grid)) !== JSON.stringify(snapshot.grid);
  return !sameGrid(online.grid, publishedValues(publishGrid(info, automatic, edits)));
}

/** The online tab compared with the current local data (the sheet wins: local changes since the last publish are replaced). */
const onlineChanges = (info: ExerciseInfo, online: Online, automatic: StudentResult[], edits: GradeEdits | undefined): SheetChanges | null =>
  online.tab ? compareSheet(online.grid, info, { automatic, comments: info.comments, edits }, { automatic, edits }, { sheetGrades: true }) : null;

function exerciseOf(key: string): ExerciseInfo {
  const info = exercises[exerciseParam(key)];
  if (!info) throw new HttpError(404, 'אין תרגיל כזה');
  return info;
}

function currentEdits(key: string): GradeEdits | undefined {
  try {
    return loadEdits(key);
  } catch {
    throw new HttpError(500, 'קובץ העריכות הידניות פגום');
  }
}

/** What a publish of the exercise would write, and whether the guard refuses it (the tab changed online). */
interface PublishPlan {
  online: Online;
  /** The rows of the local results only (without the rows kept from the tab). */
  local: PublishGrid;
  grid: PublishGrid;
  changed: boolean;
  changes: () => SheetChanges | null;
}

async function planPublish(info: ExerciseInfo): Promise<PublishPlan> {
  const automatic = loadAutomaticResults(info.key);
  const edits = currentEdits(info.key);
  const online = await readOnline(info);
  const local = publishGrid(info, automatic, edits);
  return {
    online,
    local,
    grid: online.tab ? keepOnlineRows(local, online.grid) : local,
    changed: changedOnline(info, online, automatic, edits),
    changes: () => onlineChanges(info, online, automatic, edits),
  };
}

const REFUSED = 'בגיליון המקוון יש שינויים שלא סונכרנו – סנכרנו לפני פרסום';

/** `?force=1`: publish over the changes made online (they are lost), skipping the guard. */
const forced = (req: IncomingMessage) => requestUrl(req).searchParams.get('force') === '1';

/** A sheet ID for a new tab that no tab has. */
function freeSheetId(tabs: Tab[]): number {
  const taken = new Set(tabs.map((t) => t.sheetId));
  let id: number;
  do id = 1 + Math.floor(Math.random() * 2_000_000_000);
  while (taken.has(id));
  return id;
}

export function registerOnlineApi(router: Router, hub: EventHub, rebuilder: Rebuilder): void {
  router.add('PUT', '/api/settings', async (req, res) => {
    const body = await readJson<Record<string, unknown>>(req);
    const next: Settings = { ...settingsOrError() };
    for (const [field, label] of [
      ['onlineSheet', 'מיקום הפרסום המקוון'],
      ['lastYearSheet', 'ציוני השנה שעברה'],
    ] as const) {
      if (!body || !(field in body)) continue;
      const value = body[field];
      if (value !== null && typeof value !== 'string') throw new HttpError(400, 'גוף הבקשה אינו תקין');
      const link = typeof value === 'string' ? value.trim() : '';
      if (link && !spreadsheetIdOf(link)) throw new HttpError(400, `הקישור ל${label} אינו קישור לגיליון Google`);
      if (link) next[field] = link;
      else delete next[field];
    }
    saveSettings(next);
    sendJson(res, 200, onlineSettings());
    hub.broadcast({ type: 'changed', what: 'settings' });
  });

  router.add('POST', '/api/settings/online-check', async (req, res) => {
    const body = await readJson<{ which?: unknown }>(req);
    const which = body?.which === 'lastYearSheet' ? 'lastYearSheet' : 'onlineSheet';
    const id = spreadsheetIdOf(settingsOrError()[which]);
    if (!id) throw new HttpError(400, 'לא הוגדר קישור');
    const result = await google(async () => {
      const sheets = sheetsClient();
      if (!sheets) throw new HttpError(400, 'חסר מפתח חשבון השירות של Google (google-service-account.json)');
      return sheets.spreadsheet(id);
    });
    sendJson(res, 200, { title: result.title, tabs: result.tabs.map((t) => t.title) });
  });

  router.add('GET', '/api/exercises/:ex/online', async (_req, res, params) => {
    const info = exerciseOf(params.ex);
    if (!spreadsheetIdOf(settingsOrError().onlineSheet)) {
      sendJson(res, 200, { configured: false });
      return;
    }
    const automatic = loadAutomaticResults(info.key);
    const edits = currentEdits(info.key);
    const online = await readOnline(info);
    sendJson(res, 200, {
      configured: true,
      url: tabUrl(online.id, online.tab?.sheetId),
      tabExists: !!online.tab,
      changedOnline: changedOnline(info, online, automatic, edits),
      changes: onlineChanges(info, online, automatic, edits),
    });
  });

  router.add('POST', '/api/exercises/:ex/online/sync', async (_req, res, params) => {
    const info = exerciseOf(params.ex);
    await rebuilder.settled(info.key);
    if (lockedBy(info.key)) throw BUSY;
    const automatic = loadAutomaticResults(info.key);
    const edits = currentEdits(info.key);
    const online = await readOnline(info);
    if (!online.tab) throw new HttpError(404, `בגיליון המקוון אין עדיין לשונית "${info.sheetName}"`);
    const changes = onlineChanges(info, online, automatic, edits)!;
    if (!isEmptyChanges(changes)) {
      let synced: GradeEdits;
      try {
        synced = changesToEdits(changes, edits, automatic);
      } catch {
        throw new HttpError(400, 'השינויים מהגיליון אינם תקינים');
      }
      saveEdits(info.key, synced);
      hub.broadcast({ type: 'changed', what: 'edits', exercise: info.key });
    }
    // Content with no local form keeps publish refused, so it can't be written over.
    if (!changes.blocking) saveSnapshot(info.key, online.id, online.tab.title, online.grid);
    const report = await rebuilder.runNow(info.key);
    if (report === 'busy') rebuilder.schedule(info.key);
    sendJson(res, 200, { groups: changes.groups.length, comments: changes.comments.length, warnings: changes.warnings, blocked: !!changes.blocking });
  });

  // The preview of a publish: what it would change in the tab, or the changes made online that refuse it.
  router.add('GET', '/api/exercises/:ex/online/publish', async (req, res, params) => {
    const info = exerciseOf(params.ex);
    const { online, grid, changed, changes } = await planPublish(info);
    const url = tabUrl(online.id, online.tab?.sheetId);
    if (changed && !forced(req)) sendJson(res, 200, { url, changedOnline: true, changes: changes() });
    else sendJson(res, 200, { url, changedOnline: false, diff: publishDiff(online.tab ? online.grid : undefined, grid) });
  });

  router.add('POST', '/api/exercises/:ex/online/publish', async (req, res, params) => {
    const info = exerciseOf(params.ex);
    await rebuilder.settled(info.key);
    if (lockedBy(info.key)) throw BUSY;
    const { online, local, grid, changed, changes } = await planPublish(info);
    if (changed && !forced(req)) {
      sendJson(res, 409, { error: REFUSED, changedOnline: true, changes: changes() });
      return;
    }
    const title = online.tab?.title ?? info.sheetName;
    const sheetId = online.tab?.sheetId ?? freeSheetId(online.tabs);
    const target = online.tab ? { existing: online.tab, oldRows: online.grid.length } : { add: { title, index: newTabIndex(online.tabs, title), sheetId } };
    const written = await google(async () => {
      await online.sheets.batchUpdate(online.id, publishRequests(grid, target));
      return { title, sheetId, values: await online.sheets.readTab(online.id, title) };
    });
    saveSnapshot(info.key, online.id, written.title, written.values);
    sendJson(res, 200, {
      url: tabUrl(online.id, written.sheetId),
      rows: grid.rows.length,
      kept: grid.rows.length - local.rows.length,
      created: !online.tab,
    });
  });
}
