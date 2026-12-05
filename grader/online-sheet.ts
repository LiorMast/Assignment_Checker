import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './files';
import type { Tab } from './google-sheets';
import { PUBLISH_COLORS, PUBLISH_HEADERS, type PublishGrid } from './output';
import { resultsDir } from './paths';
import type { Grid } from './sheet-changes';

/**
 * The exercise's tab in the course's online grades sheet: the publish edition (`publishGrid`) written as Sheets API
 * requests, laid out and styled like the tabs the course already has, and the snapshot that tells whether the tab
 * was changed online since this app last wrote or read it.
 */

/** Column widths of the course's tabs, in pixels (A–G). */
const WIDTHS = [97, 83, 404, 119, 119, 664, 125];

type Value = string | number | null;
interface CellStyle {
  size: number;
  bold?: boolean;
  fill?: string;
  align: 'CENTER' | 'RIGHT';
  wrap?: boolean;
}

const rgb = (argb: string) => ({ red: parseInt(argb.slice(2, 4), 16) / 255, green: parseInt(argb.slice(4, 6), 16) / 255, blue: parseInt(argb.slice(6, 8), 16) / 255 });
const SOLID = { style: 'SOLID', color: { red: 0, green: 0, blue: 0 } };

const STYLES = {
  title: { size: 16, bold: true, fill: PUBLISH_COLORS.title, align: 'CENTER', wrap: true },
  poolTitle: { size: 16, bold: true, fill: PUBLISH_COLORS.poolTitle, align: 'CENTER', wrap: true },
  head: { size: 12, bold: true, fill: PUBLISH_COLORS.head, align: 'CENTER', wrap: true },
  poolHead: { size: 11, bold: true, fill: PUBLISH_COLORS.poolHead, align: 'CENTER', wrap: true },
  center: { size: 11, align: 'CENTER' },
  centerWrap: { size: 11, align: 'CENTER', wrap: true },
  right: { size: 11, align: 'RIGHT' },
  rightWrap: { size: 11, align: 'RIGHT', wrap: true },
} satisfies Record<string, CellStyle>;

function cell(value: Value, style: CellStyle) {
  return {
    ...(value === null ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }),
    userEnteredFormat: {
      textFormat: { fontFamily: 'Arial', fontSize: style.size, bold: !!style.bold },
      horizontalAlignment: style.align,
      ...(style.bold ? { verticalAlignment: 'MIDDLE' } : {}),
      ...(style.wrap ? { wrapStrategy: 'WRAP' } : {}),
      ...(style.fill ? { backgroundColor: rgb(style.fill) } : {}),
      borders: { top: SOLID, bottom: SOLID, left: SOLID, right: SOLID },
    },
  };
}

/** The rows of one block of three columns: two header rows, the data, then blank (cleared) rows up to `height`. */
function block(head: [Value, CellStyle][][], data: Value[][], styles: CellStyle[], height: number) {
  const rows: { values: object[] }[] = [...head.map((r) => ({ values: r.map(([v, s]) => cell(v, s)) })), ...data.map((r) => ({ values: r.map((v, i) => cell(v, styles[i])) }))];
  while (rows.length < height) rows.push({ values: [{}, {}, {}] });
  return rows;
}

/** The exercise's number in a tab title such as "ציוני מטלה 4" (undefined for other tabs). */
const tabNumber = (title: string) => {
  const m = /ציוני מטלה\s*(\d+)/.exec(title);
  return m ? Number(m[1]) : undefined;
};

/** Where a new tab for `title` goes: after the tab of the highest exercise before it, else before the first later one, else last. */
export function newTabIndex(tabs: Tab[], title: string): number {
  const n = tabNumber(title);
  const numbered = tabs.map((t) => ({ t, n: tabNumber(t.title) })).filter((x) => x.n !== undefined) as { t: Tab; n: number }[];
  if (n === undefined) return tabs.length;
  const before = numbered.filter((x) => x.n < n).sort((a, b) => b.n - a.n)[0];
  if (before) return before.t.index + 1;
  const after = numbered.filter((x) => x.n > n).sort((a, b) => a.t.index - b.t.index)[0];
  return after ? after.t.index : tabs.length;
}

/**
 * The batchUpdate requests that write the publish edition into the tab: A:C (identity, grade, comment numbers) and
 * E:G (the comments in use), values and formats, cleared down to `oldRows` (the rows it had before). Column D and the
 * columns after G are never touched. `tab` is the existing tab, or where to add a new one (with its merges and widths).
 */
export function publishRequests(grid: PublishGrid, tab: { existing: Tab; oldRows: number } | { add: { title: string; index: number; sheetId: number } }): unknown[] {
  const height = Math.max(2 + grid.rows.length, 2 + grid.table.length, 'existing' in tab ? tab.oldRows : 0);
  const sheetId = 'existing' in tab ? tab.existing.sheetId : tab.add.sheetId;
  const requests: unknown[] = [];
  if ('add' in tab) {
    requests.push(
      {
        addSheet: {
          properties: { sheetId, title: tab.add.title, index: tab.add.index, rightToLeft: true, gridProperties: { rowCount: Math.max(1000, height), columnCount: 26, frozenRowCount: 2 } },
        },
      },
      { mergeCells: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 3 }, mergeType: 'MERGE_ALL' } },
      { mergeCells: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 4, endColumnIndex: 7 }, mergeType: 'MERGE_ALL' } },
      ...WIDTHS.map((pixelSize, i) => ({
        updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 }, properties: { pixelSize }, fields: 'pixelSize' },
      })),
    );
  } else if (height > tab.existing.rowCount) {
    requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: height - tab.existing.rowCount } });
  }
  const s = STYLES;
  const left = block(
    [
      [
        [grid.title, s.title],
        [null, s.title],
        [null, s.title],
      ],
      [
        [PUBLISH_HEADERS.id, s.head],
        [grid.gradeHeader, s.head],
        [PUBLISH_HEADERS.numbers, s.head],
      ],
    ],
    grid.rows,
    [s.center, s.center, s.centerWrap],
    height,
  );
  const right = block(
    [
      [
        [PUBLISH_HEADERS.pool, s.poolTitle],
        [null, s.poolTitle],
        [null, s.poolTitle],
      ],
      [
        [PUBLISH_HEADERS.no, s.poolHead],
        [PUBLISH_HEADERS.text, s.poolHead],
        [PUBLISH_HEADERS.points, s.poolHead],
      ],
    ],
    grid.table,
    [s.right, s.rightWrap, s.right],
    height,
  );
  const range = (start: number) => ({ sheetId, startRowIndex: 0, endRowIndex: height, startColumnIndex: start, endColumnIndex: start + 3 });
  requests.push(
    { updateCells: { range: range(0), rows: left, fields: 'userEnteredValue,userEnteredFormat' } },
    { updateCells: { range: range(4), rows: right, fields: 'userEnteredValue,userEnteredFormat' } },
  );
  return requests;
}

/**
 * The tab's values as compared between reads: A:C and E:G as trimmed text (column D is the staff's own), without
 * trailing empty cells and rows.
 */
export function normalizeGrid(grid: Grid): string[][] {
  const rows = grid.map((row) => {
    const cells = row.slice(0, 7).map((v, i) => (i === 3 || v === undefined ? '' : String(v).trim()));
    while (cells.length && cells.at(-1) === '') cells.pop();
    return cells;
  });
  while (rows.length && !rows.at(-1)!.length) rows.pop();
  return rows;
}

export const sameGrid = (a: Grid, b: Grid) => JSON.stringify(normalizeGrid(a)) === JSON.stringify(normalizeGrid(b));

/** The publish edition as the tab's values (what `readTab` gives back after a publish). */
export function publishedValues(grid: PublishGrid): Grid {
  const height = Math.max(grid.rows.length, grid.table.length);
  const rows: Grid = [
    [grid.title, undefined, undefined, undefined, PUBLISH_HEADERS.pool],
    [PUBLISH_HEADERS.id, grid.gradeHeader, PUBLISH_HEADERS.numbers, undefined, PUBLISH_HEADERS.no, PUBLISH_HEADERS.text, PUBLISH_HEADERS.points],
  ];
  for (let i = 0; i < height; i++) {
    const [a, b, c] = grid.rows[i] ?? [];
    const [e, f, g] = grid.table[i] ?? [];
    rows.push([a, b, c, undefined, e, f, g].map((v) => (v === null ? undefined : v)));
  }
  return rows;
}

/** What this app last wrote to (publish) or read from (sync) the exercise's tab. */
export interface OnlineSnapshot {
  spreadsheetId: string;
  title: string;
  grid: string[][];
  at: string;
}

const snapshotFile = (exercise: string) => path.join(resultsDir(exercise), '.online-sheet.json');

export function loadSnapshot(exercise: string, spreadsheetId: string): OnlineSnapshot | undefined {
  try {
    const s = JSON.parse(fs.readFileSync(snapshotFile(exercise), 'utf8')) as OnlineSnapshot;
    return s.spreadsheetId === spreadsheetId && Array.isArray(s.grid) ? s : undefined;
  } catch {
    return undefined;
  }
}

export function saveSnapshot(exercise: string, spreadsheetId: string, title: string, grid: Grid): void {
  const snapshot: OnlineSnapshot = { spreadsheetId, title, grid: normalizeGrid(grid), at: new Date().toISOString() };
  writeFileAtomic(snapshotFile(exercise), `${JSON.stringify(snapshot, null, 2)}\n`);
}

/**
 * Keeps the tab's rows that this app has no data for (a student the staff added online), with the comments they use:
 * publishing writes the local rows and must not drop those. Comments no student has are not kept.
 */
export function keepOnlineRows(grid: PublishGrid, online: Grid): PublishGrid {
  const ids = new Set(grid.rows.map(([id]) => String(id)));
  const rows = online
    .slice(2)
    .filter((row) => row[0] !== undefined && String(row[0]).trim() !== '' && !ids.has(String(row[0]).trim()))
    .map((row): PublishGrid['rows'][number] => [row[0]!, row[1] ?? null, row[2] ?? null]);
  const numbers = new Set(grid.table.map(([no]) => no));
  const wanted = new Set(rows.flatMap(([, , n]) => String(n ?? '').split(',').map((p) => Number(p.trim())).filter((n) => n && !numbers.has(n))));
  const table = online
    .slice(2)
    .filter((row) => typeof row[4] === 'number' && wanted.delete(row[4]))
    .map((row): PublishGrid['table'][number] => [row[4] as number, String(row[5] ?? ''), row[6] ?? '']);
  return { ...grid, rows: [...grid.rows, ...rows], table: [...grid.table, ...table].sort((a, b) => a[0] - b[0]) };
}

/** One student's row as a publish would change it: [before, after] of what differs (an added row has no before). */
export interface PublishRowChange {
  id: string;
  added?: boolean;
  removed?: boolean;
  grade?: [string, string];
  numbers?: [string, string];
}

/** One comment of the tab's table as a publish would change it. */
export interface PublishCommentChange {
  no: number;
  added?: boolean;
  removed?: boolean;
  text?: [string, string];
  points?: [string, string];
}

/** What publishing `grid` would change in the tab (`online` undefined: the tab is new). */
export interface PublishDiff {
  newTab: boolean;
  rows: PublishRowChange[];
  comments: PublishCommentChange[];
}

const shown = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());
/** Comment numbers in a fixed order, so writing "105,205" over "205,105" is no change. */
const numbersShown = (v: unknown) =>
  shown(v)
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b))
    .join(',');

/** Pairs the old and new rows by their first cell and lists what differs in the next cells (`fields`: each one's name and shown text). */
function diffRows<K extends string | number, C>(
  before: Map<K, unknown[]>,
  after: [K, unknown, unknown][],
  fields: [string, (v: unknown) => string][],
  make: (key: K) => C,
): C[] {
  const changes: C[] = [];
  const left = new Map(before);
  const pair = (key: K, old: unknown[] | undefined, next: unknown[] | undefined) => {
    const change = make(key) as Record<string, unknown>;
    if (!old) change.added = true;
    if (!next) change.removed = true;
    fields.forEach(([name, show], i) => {
      const a = old ? show(old[i + 1]) : '';
      const b = next ? show(next[i + 1]) : '';
      if (a !== b) change[name] = [a, b];
    });
    if (Object.keys(change).length > 1) changes.push(change as C);
  };
  for (const row of after) {
    pair(row[0], left.get(row[0]), row);
    left.delete(row[0]);
  }
  for (const [key, old] of left) pair(key, old, undefined);
  return changes;
}

export function publishDiff(online: Grid | undefined, grid: PublishGrid): PublishDiff {
  const body = (online ?? []).slice(2);
  const rows = new Map(body.filter((r) => shown(r[0])).map((r) => [shown(r[0]), r.slice(0, 3)]));
  const table = new Map(body.filter((r) => /^\d+$/.test(shown(r[4]))).map((r) => [Number(shown(r[4])), r.slice(4, 7)]));
  return {
    newTab: !online,
    rows: diffRows(rows, grid.rows.map(([id, grade, n]) => [shown(id), grade, n]), [['grade', shown], ['numbers', numbersShown]], (id): PublishRowChange => ({ id })),
    comments: diffRows(table, grid.table, [['text', shown], ['points', shown]], (no): PublishCommentChange => ({ no })),
  };
}
