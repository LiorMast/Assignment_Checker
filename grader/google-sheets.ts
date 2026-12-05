import { sign } from 'node:crypto';
import fs from 'node:fs';
import type { Cell, Grid } from './sheet-changes';
import { SERVICE_ACCOUNT_FILE } from './settings';

/**
 * A small Google Sheets client for the course's grades sheet, signed in as a service account (its JSON key in the
 * data root; the sheet is shared with the account's email). No dependency: the token is a JWT signed with
 * node:crypto, the calls are the Sheets REST API through fetch. GRADER_SHEETS_API / GRADER_GOOGLE_TOKEN_URL point
 * both at a fake server in the self-tests.
 */

const SHEETS_API = process.env.GRADER_SHEETS_API ?? 'https://sheets.googleapis.com/v4';
const TOKEN_URL = process.env.GRADER_GOOGLE_TOKEN_URL;
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/** A failure the grader can act on; the message is Hebrew. `status` is the HTTP status to answer with. */
export class SheetsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'SheetsError';
  }
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** The service account's key file; undefined when there is none. Throws SheetsError when it is not a service-account key. */
export function serviceAccount(): ServiceAccount | undefined {
  if (!fs.existsSync(SERVICE_ACCOUNT_FILE)) return undefined;
  try {
    const key = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_FILE, 'utf8')) as Partial<ServiceAccount>;
    if (typeof key.client_email === 'string' && typeof key.private_key === 'string') return key as ServiceAccount;
  } catch {
    /* reported below */
  }
  throw new SheetsError('קובץ המפתח google-service-account.json אינו מפתח JSON של חשבון שירות', 500);
}

export interface Tab {
  sheetId: number;
  title: string;
  index: number;
  rowCount: number;
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');

export class SheetsClient {
  private token: { value: string; expires: number } | undefined;

  constructor(private readonly account: ServiceAccount) {}

  get email(): string {
    return this.account.client_email;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    const url = TOKEN_URL ?? this.account.token_uri ?? 'https://oauth2.googleapis.com/token';
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(
      JSON.stringify({ iss: this.account.client_email, scope: SCOPE, aud: url, iat: now, exp: now + 3600 }),
    )}`;
    let signature: Buffer;
    try {
      signature = sign('RSA-SHA256', Buffer.from(unsigned), this.account.private_key);
    } catch {
      throw new SheetsError('המפתח הפרטי בקובץ google-service-account.json אינו תקין', 500);
    }
    const res = await this.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${base64url(signature)}` }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!res.ok || !body.access_token) throw new SheetsError('Google דחה את מפתח חשבון השירות (נמחק או בוטל?)', 502);
    this.token = { value: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new SheetsError('אין חיבור ל-Google Sheets', 502);
    }
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetch(`${SHEETS_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => undefined)) as T & { error?: { message?: string } };
    if (res.status === 403) throw new SheetsError(`אין הרשאה לגיליון. שתפו אותו עם ${this.email} כעורך.`, 403);
    if (res.status === 404) throw new SheetsError('הגיליון לא נמצא. בדקו את הקישור בהגדרות.', 404);
    if (!res.ok) {
      console.error(`Google Sheets ${method} ${path}: ${res.status} ${data?.error?.message ?? ''}`);
      throw new SheetsError(`Google Sheets החזיר שגיאה ${res.status}`, 502);
    }
    return data;
  }

  /** The spreadsheet's title and its tabs. */
  async spreadsheet(id: string): Promise<{ title: string; tabs: Tab[] }> {
    type Properties = { sheetId?: number; title: string; index?: number; gridProperties?: { rowCount?: number } };
    const data = await this.call<{ properties?: { title?: string }; sheets?: { properties: Properties }[] }>(
      'GET',
      `/spreadsheets/${encodeURIComponent(id)}?fields=properties.title,sheets.properties(sheetId,title,index,gridProperties.rowCount)`,
    );
    const tabs = (data.sheets ?? []).map(({ properties: p }) => ({ sheetId: p.sheetId ?? 0, title: p.title, index: p.index ?? 0, rowCount: p.gridProperties?.rowCount ?? 1000 }));
    return { title: data.properties?.title ?? '', tabs };
  }

  /**
   * The tab's values in `columns` (default A:G) as shown: comment numbers typed as "205,105" are stored by Sheets as
   * the number 205105 with a thousands format, so the raw value would lose the comma. Plain numbers become numbers.
   */
  async readTab(id: string, title: string, columns = 'A1:G'): Promise<Grid> {
    const range = encodeURIComponent(`'${title.replace(/'/g, "''")}'!${columns}`);
    const data = await this.call<{ values?: unknown[][] }>('GET', `/spreadsheets/${encodeURIComponent(id)}/values/${range}?valueRenderOption=FORMATTED_VALUE`);
    return (data.values ?? []).map((row) => row.map(shownValue));
  }

  async batchUpdate(id: string, requests: unknown[]): Promise<void> {
    await this.call('POST', `/spreadsheets/${encodeURIComponent(id)}:batchUpdate`, { requests });
  }
}

/** A cell as Sheets shows it: a plain number ("92", "-3", "92.5") as a number, other text trimmed, empty as undefined. */
export function shownValue(v: unknown): Cell {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return v === undefined || v === null ? undefined : String(v);
  const text = v.trim();
  if (text === '') return undefined;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
}

let cached: { mtime: number; client: SheetsClient } | undefined;

/** The client for the key in the data root (kept while the file is unchanged, so the token is reused); undefined without a key. */
export function sheetsClient(): SheetsClient | undefined {
  const account = serviceAccount();
  if (!account) return undefined;
  const mtime = fs.statSync(SERVICE_ACCOUNT_FILE).mtimeMs;
  if (cached?.mtime !== mtime) cached = { mtime, client: new SheetsClient(account) };
  return cached.client;
}

/** The tab whose trimmed title is `title` (course workbooks sometimes have a stray space). */
export const findTab = (tabs: Tab[], title: string) => tabs.find((t) => t.title.trim() === title.trim());
