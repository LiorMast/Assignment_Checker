import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './files';
import { DATA_ROOT } from './paths';

/**
 * The control panel's settings (data root, git-ignored): links to the course's online grades sheet (the source of
 * truth; publish and sync go there) and to last year's grades (read when a new exercise's grader is written).
 */
export interface Settings {
  onlineSheet?: string;
  lastYearSheet?: string;
}

export const SETTINGS_FILE = path.join(DATA_ROOT, 'settings.json');

/** The Google service account's key (JSON, downloaded from Google Cloud); the sheets are shared with its email. */
export const SERVICE_ACCOUNT_FILE = path.join(DATA_ROOT, 'google-service-account.json');

export function loadSettings(): Settings {
  if (!fs.existsSync(SETTINGS_FILE)) return {};
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch (error) {
    throw new Error(`settings.json: not valid JSON (${(error as Error).message})`);
  }
  const s = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return { onlineSheet: text(s.onlineSheet), lastYearSheet: text(s.lastYearSheet) };
}

export function saveSettings(settings: Settings): void {
  writeFileAtomic(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
}

/** The spreadsheet ID in a Google Sheets link (`.../spreadsheets/d/<id>/...`) or a bare ID; undefined when there is none. */
export function spreadsheetIdOf(link: string | undefined): string | undefined {
  const value = link?.trim();
  if (!value) return undefined;
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(value) ?? /^([A-Za-z0-9_-]{20,})$/.exec(value);
  return m?.[1];
}
