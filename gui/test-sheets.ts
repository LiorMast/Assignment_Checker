import { verify } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Cell, Grid } from '../grader/sheet-changes';

/**
 * A fake of the parts of Google's token endpoint and Sheets API that grader/google-sheets.ts uses, for the self-tests
 * (GRADER_SHEETS_API = `url`, GRADER_GOOGLE_TOKEN_URL = `tokenUrl`). The token request's JWT is verified with the
 * test's public key. One spreadsheet; batchUpdate applies addSheet, appendDimension and updateCells (values and
 * formats), and records the other requests.
 */

interface FakeTab {
  sheetId: number;
  title: string;
  index: number;
  rowCount: number;
  /** By "row,col" (0-based). */
  values: Map<string, Cell>;
  formats: Map<string, unknown>;
}

export interface FakeSheets {
  url: string;
  tokenUrl: string;
  /** The batchUpdate requests received, one list per call. */
  batches: unknown[][];
  /** Answer the spreadsheet calls with 403 (not shared). */
  forbidden: boolean;
  tabTitles(): string[];
  /** The tab's values (A:Z, like `values.get`: trailing empty cells and rows dropped). */
  values(title: string): Grid;
  format(title: string, row: number, col: number): unknown;
  /** Sets a cell as a grader would online (0-based row and column; undefined clears it). */
  set(title: string, row: number, col: number, value: Cell): void;
  close(): Promise<void>;
}

const TOKEN = 'fake-access-token';

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startFakeSheets(opts: { publicKey: string; spreadsheetId: string; title: string; tabs: { title: string; grid?: Grid }[] }): Promise<FakeSheets> {
  const tabs: FakeTab[] = opts.tabs.map((t, index) => {
    const values = new Map<string, Cell>();
    (t.grid ?? []).forEach((row, r) => row.forEach((v, c) => v !== undefined && values.set(`${r},${c}`, v)));
    return { sheetId: 1000 + index, title: t.title, index, rowCount: 1000, values, formats: new Map() };
  });
  const batches: unknown[][] = [];
  const tabNamed = (title: string) => {
    const tab = tabs.find((t) => t.title === title);
    if (!tab) throw new Error(`no tab ${title}`);
    return tab;
  };
  const gridOf = (tab: FakeTab, lastCol = 25): Grid => {
    const rows: Grid = [];
    for (const [key, v] of tab.values) {
      const [r, c] = key.split(',').map(Number);
      if (c > lastCol) continue;
      (rows[r] ??= [])[c] = v;
    }
    const filled = Array.from(rows, (row) => Array.from(row ?? [], (v) => v));
    return filled.map((row) => {
      while (row.length && row.at(-1) === undefined) row.pop();
      return row;
    });
  };

  const apply = (request: Record<string, any>) => {
    if (request.addSheet) {
      const p = request.addSheet.properties;
      for (const t of tabs) if (t.index >= p.index) t.index++;
      tabs.push({ sheetId: p.sheetId, title: p.title, index: p.index, rowCount: p.gridProperties.rowCount, values: new Map(), formats: new Map() });
    } else if (request.appendDimension) {
      tabs.find((t) => t.sheetId === request.appendDimension.sheetId)!.rowCount += request.appendDimension.length;
    } else if (request.updateCells) {
      const { range, rows } = request.updateCells;
      const tab = tabs.find((t) => t.sheetId === range.sheetId)!;
      if (range.endRowIndex > tab.rowCount) throw new Error('range exceeds grid limits');
      (rows as { values: Record<string, any>[] }[]).forEach((row, i) =>
        row.values.forEach((cell, j) => {
          const key = `${range.startRowIndex + i},${range.startColumnIndex + j}`;
          const v = cell.userEnteredValue;
          if (v) tab.values.set(key, v.numberValue ?? v.stringValue);
          else tab.values.delete(key);
          if (cell.userEnteredFormat) tab.formats.set(key, cell.userEnteredFormat);
          else tab.formats.delete(key);
        }),
      );
    }
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://fake');
      if (url.pathname === '/token') {
        const form = new URLSearchParams(await body(req));
        const [head, claims, signature] = (form.get('assertion') ?? '').split('.');
        const ok = !!signature && verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), opts.publicKey, Buffer.from(signature, 'base64url'));
        return ok ? send(res, 200, { access_token: TOKEN, expires_in: 3600 }) : send(res, 400, { error: 'invalid_grant' });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { error: { message: 'unauthenticated' } });
      const m = /^\/spreadsheets\/([^/:]+)(.*)$/.exec(url.pathname);
      if (!m || decodeURIComponent(m[1]) !== opts.spreadsheetId) return send(res, 404, { error: { message: 'not found' } });
      if (fake.forbidden) return send(res, 403, { error: { message: 'forbidden' } });
      const rest = m[2];
      if (rest === '' && req.method === 'GET') {
        const sheets = [...tabs].sort((a, b) => a.index - b.index).map((t) => ({ properties: { sheetId: t.sheetId, title: t.title, index: t.index, gridProperties: { rowCount: t.rowCount } } }));
        return send(res, 200, { properties: { title: opts.title }, sheets });
      }
      if (rest.startsWith('/values/') && req.method === 'GET') {
        const range = decodeURIComponent(rest.slice('/values/'.length));
        const r = /^'((?:[^']|'')+)'!A1:([A-Z])$/.exec(range);
        if (url.searchParams.get('valueRenderOption') !== 'FORMATTED_VALUE') return send(res, 400, { error: { message: 'expected FORMATTED_VALUE' } });
        if (!r) return send(res, 400, { error: { message: `bad range ${range}` } });
        const tab = tabs.find((t) => t.title === r[1].replace(/''/g, "'"));
        if (!tab) return send(res, 400, { error: { message: 'Unable to parse range' } });
        // As FORMATTED_VALUE: everything as the text the sheet shows.
        const values = gridOf(tab, r[2].charCodeAt(0) - 65).map((row) => row.map((v) => (v === undefined ? '' : String(v))));
        return send(res, 200, { range, values });
      }
      if (rest === ':batchUpdate' && req.method === 'POST') {
        const { requests } = JSON.parse(await body(req)) as { requests: Record<string, unknown>[] };
        batches.push(requests);
        try {
          requests.forEach(apply);
        } catch (error) {
          return send(res, 400, { error: { message: (error as Error).message } });
        }
        return send(res, 200, { replies: requests.map(() => ({})) });
      }
      return send(res, 404, { error: { message: 'no such call' } });
    })().catch((error: unknown) => send(res, 500, { error: { message: String(error) } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const fake: FakeSheets = {
    url,
    tokenUrl: `${url}/token`,
    batches,
    forbidden: false,
    tabTitles: () => [...tabs].sort((a, b) => a.index - b.index).map((t) => t.title),
    values: (title) => gridOf(tabNamed(title)),
    format: (title, row, col) => tabNamed(title).formats.get(`${row},${col}`),
    set(title, row, col, value) {
      const tab = tabNamed(title);
      if (value === undefined) tab.values.delete(`${row},${col}`);
      else tab.values.set(`${row},${col}`, value);
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  return fake;
}
