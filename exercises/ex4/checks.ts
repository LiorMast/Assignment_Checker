import path from 'node:path';
import { test } from '@playwright/test';
import { summarize } from '../../grader/dom';
import type { Site } from '../../grader/fixtures';
import type { Grader } from '../../grader/grader';
import { crawlSite, PHONE, TABLET, type SiteFacts } from '../ex3/crawl';
import { readText } from '../ex3/source';
import { C } from './comments';
import type { LayoutFacts } from './game/inpage';
import { playGame, type GameFacts } from './game/scenarios';

/**
 * Exercise 4: a lotto game on one page (Grid / Flex, media queries, JavaScript). The page is
 * measured like ex3's pages (layout facts at several widths), then the game is played in fresh
 * loads (game/scenarios.ts). This file only reads those facts and flags each comment once.
 */
export async function gradeEx4(site: Site, g: Grader) {
  let crawl: SiteFacts | undefined;
  await g.check('מדידת הדף', async () => {
    crawl = await crawlSite(site);
  });
  test.info().setTimeout(Math.max(test.info().timeout, 330_000));
  let game: GameFacts | undefined;
  await g.check('משחק הלוטו', async () => {
    game = await playGame(site);
    await test.info().attach('game-log', { body: game.log.join('\n'), contentType: 'text/plain' });
  });

  await g.section('עימוד ורספונסיביות', () => layout(site, g, crawl, game));
  await g.section('קבצים', () => files(site, g, game));
  if (game) await g.section('המשחק', () => gameComments(g, game!));
}

// ---------------------------------------------------------------------------------------------

async function layout(site: Site, g: Grader, crawl: SiteFacts | undefined, game: GameFacts | undefined) {
  const pages = (crawl?.pages ?? []).filter((p) => p.static && p.cssom);
  const entry = pages.find((p) => p.path === crawl?.entry) ?? pages[0];
  if (!entry) {
    g.review('לא ניתן היה למדוד את הדף – יש לבדוק את העימוד ידנית');
    return;
  }

  await g.check('ללא טבלאות', async () => {
    const tables = Math.max(...pages.map((p) => p.static!.tables), game?.tables ?? 0);
    if (tables) g.flag(C.TABLES_USED, `${tables} טבלאות בדף`);
  });
  await g.check('עימוד בעזרת Grid / Flex', async () => {
    const floats = game?.layout?.desktop.floats ?? [];
    if (!entry.static!.flexGrid.length) g.flag(C.NOT_FLEX_GRID, 'אין בדף רכיבים עם display: flex / grid');
    else if (floats.length) g.flag(C.NOT_FLEX_GRID, `עימוד בעזרת float: ${summarize(floats, 3)}`);
  });
  await g.check('media queries', async () => {
    if (!pages.some((p) => p.cssom!.mediaWidth.length)) g.flag(C.NO_MEDIA_QUERIES);
  });
  await g.check('שני סוגי תצוגה לפחות', async () => {
    if (g.has(C.NO_MEDIA_QUERIES) || !game?.layout) return;
    const { desktop, phone } = game.layout;
    if (!looksDifferent(desktop, phone)) g.flag(C.ONE_LAYOUT, 'הלוח והכפתורים מסודרים אותו דבר ברוחב 1920px וברוחב 375px');
  });
  await g.check('ללא גלילה אופקית במובייל', async () => {
    const wide = [PHONE, TABLET].flatMap((w) => {
      const f = entry.widths[w];
      if (!f) return [];
      const others = f.overflowers.filter((o) => o.cause === 'other');
      const why = others.length ? ` (${summarize(others.map((o) => o.desc), 2)})` : '';
      return f.scroll > 1 && (others.length || !f.overflowers.length) ? [`ברוחב ${w}px הדף רחב ב-${f.scroll}px${why}`] : [];
    });
    if (wide.length) g.flag(C.HORIZONTAL_SCROLL, wide.join('; '));
  });
  await g.check('קובץ CSS חיצוני', async () => {
    const s = entry.static!;
    const origin = new URL(site.baseUrl).origin;
    const own = s.sheets.some((x) => x.rules > 0 && x.href.startsWith(origin)) || !!entry.injectedCss;
    if (!own) g.flag(C.CSS_NOT_EXTERNAL, s.styleTags ? 'העיצוב בתגית <style>' : 'לא מקושר קובץ CSS');
    else if (s.styleTags) g.flag(C.CSS_NOT_EXTERNAL, 'חלק מהעיצוב בתגית <style> בתוך הדף');
  });
}

/** Two looks: the numbers per row, the arrangement of the board and the buttons, or the layout rules applied. */
export function looksDifferent(desktop: LayoutFacts, phone: LayoutFacts): boolean {
  if (desktop.perRow && phone.perRow && desktop.perRow !== phone.perRow) return true;
  const relation = (r: LayoutFacts['regions'], a: string, b: string) => {
    const p = r[a];
    const q = r[b];
    if (!p || !q) return '';
    const overlapY = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
    return overlapY > Math.min(p.h, q.h) / 2 ? 'beside' : 'above';
  };
  const keys = Object.keys(desktop.regions);
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const d = relation(desktop.regions, keys[i], keys[j]);
      const p = relation(phone.regions, keys[i], keys[j]);
      if (d && p && d !== p) return true;
    }
  }
  const STRUCTURAL = / (display|flex|flex-direction|flex-wrap|flex-basis|flex-grow|grid-template-columns|grid-template-rows|grid-template-areas|grid-area|grid-column|grid-row|order|float|width|max-width|min-width|columns|column-count|position)$/;
  const structural = (m: string[]) => m.filter((x) => STRUCTURAL.test(x)).sort().join('\n');
  return structural(desktop.media) !== structural(phone.media);
}

// ---------------------------------------------------------------------------------------------

const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;

async function files(site: Site, g: Grader, game: GameFacts | undefined) {
  const root = site.submission.rootDir!;
  const htmlFiles = site.files.filter((f) => /\.html?$/i.test(f));
  const texts = new Map(site.files.filter((f) => /\.(html?|css|js)$/i.test(f)).map((f) => [f, readText(path.join(root, f))]));

  await g.check('קוד JavaScript בקובץ חיצוני', async () => {
    const inline = htmlFiles.flatMap((f) =>
      [...(texts.get(f) ?? '').matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].replace(/<!--|-->/g, '').trim()),
    );
    const code = inline.join('\n');
    if (code.length >= 100) g.flag(C.JS_NOT_EXTERNAL, `${inline.filter(Boolean).length} תגיות <script> עם קוד בתוך ה-HTML`);
  });
  await g.check('ללא style inline', async () => {
    const found = htmlFiles.flatMap((f) => [...(texts.get(f) ?? '').matchAll(/<([a-z][\w-]*)\b[^>]*\sstyle\s*=\s*("[^"]*[^"\s][^"]*"|'[^']*[^'\s][^']*')/gi)].map((m) => `<${m[1]} style=${m[2]}>`));
    if (found.length) g.flag(C.INLINE_STYLE, `${found.length} פעמים, למשל ${summarize(found.map((x) => (x.length > 60 ? `${x.slice(0, 60)}…` : x)), 2)}`);
  });
  await g.check('צילומי מסך', async () => {
    const requested = new Set((game?.requests ?? []).map((u) => decodeURIComponent(new URL(u).pathname).replace(/^\/+/, '').toLowerCase()));
    const allText = [...texts.values()].join('\n').toLowerCase();
    const shots = site.files.filter((f) => IMAGE.test(f) && !requested.has(f.toLowerCase()) && !allText.includes(path.posix.basename(f).toLowerCase()));
    if (!shots.length) g.flag(C.NO_SCREENSHOTS);
    else if (shots.length < 3) g.flag(C.FEW_SCREENSHOTS, `נמצאו ${shots.length} צילומי מסך`);
  });
}

// ---------------------------------------------------------------------------------------------

async function gameComments(g: Grader, game: GameFacts) {
  await g.check('תוצאות המשחק', async () => {
    for (const f of game.findings) g.flag(C[f.key], f.detail, f.times ? { times: f.times } : {});
    for (const reason of game.reviews) g.review(reason, { fatal: game.fatal });
    for (const hint of game.hints) g.review(hint);
  });
}
