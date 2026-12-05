import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT, resultsDir } from '../../grader/paths';
import { rosterSource } from '../../grader/roster';
import { EventHub } from '../events';
import { exerciseParam, sendJson, type Router } from '../http';
import { isWslNat, lanIPv4 } from '../server';
import { onlineSettings } from './online';
import { overview, semesterTable } from '../status';

/** The generated files the reports tab lists, relative to results/<ex>/. */
const REPORT_FILES = ['summary.html', 'submissions.html', 'grades.xlsx', 'students.xlsx', 'submissions.xlsx', 'calibration.html', 'playwright-report/index.html'];

/** Which of GMAIL_USER / GMAIL_APP_PASSWORD are set in the data root's .env: booleans only, the values are never kept. */
function gmailStatus(): { user: boolean; password: boolean } {
  const set = new Set<string>();
  try {
    for (const line of fs.readFileSync(path.join(DATA_ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && m[1].startsWith('GMAIL_') && m[2].replace(/^(["'])(.*)\1$/, '$2') !== '') set.add(m[1]);
    }
  } catch {
    /* no .env */
  }
  return { user: set.has('GMAIL_USER'), password: set.has('GMAIL_APP_PASSWORD') };
}

/** `GET /api/overview`, `/api/semester`, `/api/exercises/:ex/reports`, `/api/settings` and `GET /api/events` (the change stream). */
export function registerOverviewApi(router: Router, hub: EventHub, server: { port(): number; local: boolean }): void {
  router.add('GET', '/api/overview', (_req, res) => {
    sendJson(res, 200, { exercises: overview(), rosterSource: rosterSource() ?? null });
  });
  router.add('GET', '/api/semester', async (_req, res) => sendJson(res, 200, await semesterTable()));
  router.add('GET', '/api/exercises/:ex/reports', (_req, res, params) => {
    const dir = resultsDir(exerciseParam(params.ex));
    const files = REPORT_FILES.flatMap((name) => {
      try {
        const stat = fs.statSync(path.join(dir, name));
        return stat.isFile() ? [{ name, mtime: stat.mtimeMs }] : [];
      } catch {
        return [];
      }
    });
    sendJson(res, 200, { files });
  });
  router.add('GET', '/api/settings', (_req, res) => {
    const port = server.port();
    sendJson(res, 200, {
      gmail: gmailStatus(),
      rosterSource: rosterSource() ?? null,
      urls: server.local ? [] : lanIPv4().map((ip) => `http://${ip}:${port}`),
      wslNat: !server.local && isWslNat(),
      port,
      online: onlineSettings(),
    });
  });
  router.add('GET', '/api/events', (_req, res) => hub.connect(res));
}
