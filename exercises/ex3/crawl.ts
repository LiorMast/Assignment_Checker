import { test, type Page } from '@playwright/test';
import { pickCssFile } from '../../grader/common-checks';
import type { Rect } from '../../grader/dom';
import { settle, type Site } from '../../grader/fixtures';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Exercise 3 is a multi-page site. The crawler opens every page of the submission and collects
 * facts (DOM, computed styles, geometry at several widths, hover behaviour, CSSOM); the checks in
 * checks.ts only read these facts, so each comment is given once with a detail for all pages.
 */

/** Phone (<480), tablet (480–960), laptop and desktop (>960). Measured widest first: the nav toggle test at 375px is last. */
export const WIDTHS = [1920, 1366, 720, 375] as const;
export type Width = (typeof WIDTHS)[number];
export const PHONE: Width = 375;
export const TABLET: Width = 720;
const SCREENSHOT_WIDTHS: Width[] = [1920, 720, 375];
const MAX_PAGES = 15;

/** CSS/JS libraries the exercise rules out ("ללא שימוש בספריות חיצוניות"). Fonts and icon sets are allowed. */
export const LIBRARY = /bootstrap(?![-.]?icons)|tailwind|bulma|foundation(\.min)?\.(css|js)|materialize|w3\.css|w3-css|jquery|uikit|semantic(-ui)?(\.min)?\.css|animate(\.min)?\.css|pure(-min)?\.css|skeleton\.css|daisyui|mdb\.min/i;

export interface LinkFact {
  /** As written in the href. */
  attr: string;
  /** Resolved by the browser. */
  href: string;
  text: string;
  inNav: boolean;
}

export interface ImgFact {
  src: string;
  url: string;
  loaded: boolean;
  alt: string | null;
  naturalWidth: number;
  naturalHeight: number;
  /** Rendered size at 1920px (0 when hidden). */
  width: number;
  height: number;
  /** A content image: shown, at least 60px wide, outside the header/nav/footer. */
  content: boolean;
  /** Caption text in the image's own item (figcaption or text next to it); '' when none. */
  caption: string;
}

export interface FormFact {
  search: boolean;
  fields: { desc: string; labelled: boolean; emailLike: boolean; type: string }[];
  submit: boolean;
  /** Each select / radio group (e.g. "which member to contact"), to tell a member chooser from a list of subjects. */
  choosers: {
    /** Choices the user can pick (not a disabled or empty placeholder). */
    count: number;
    /** The control's name and id. */
    attrs: string;
    /** Its label (a radio group's legend). */
    label: string;
    /** The choices' texts and values. */
    options: string;
  }[];
}

export interface ColorFact {
  rgba: [number, number, number, number];
  /** Text: characters; background/gradient: area in 1000px²; border: length × width / 1000. */
  weight: number;
  kind: 'text' | 'bg' | 'border' | 'gradient';
}

export interface StaticFacts {
  title: string;
  h1: string;
  lang: string;
  direction: string;
  hebrew: number;
  latin: number;
  viewport: string | null;
  doctype: boolean;
  charset: boolean;
  semantic: string[];
  inline: string[];
  styleTags: number;
  sheets: { attr: string; href: string; rules: number }[];
  libraries: string[];
  ownScripts: number;
  images: ImgFact[];
  forms: FormFact[];
  emails: string[];
  phones: string[];
  links: LinkFact[];
  /** Visible text outside header/nav/footer, characters. */
  mainText: number;
  mainLinkText: number;
  /** Links in the main content (without header/nav/footer). */
  mainLinks: number;
  /** Hebrew and Latin letters in the h1–h3 headings (a page's language is also its headings'). */
  headingHebrew: number;
  headingLatin: number;
  mainImages: number;
  listItems: number;
  tables: number;
  brRuns: number;
  nbspRuns: number;
  empty: string[];
  classes: string[];
  flexGrid: string[];
  fonts: { family: string; chars: number; heading: boolean }[];
  initialFont: string;
  fontDeclared: boolean;
  colors: ColorFact[];
  lowContrast: { text: string; ratio: number; fg: string; bg: string }[];
  animations: string[];
  transitions: number;
  details: number;
  text: string;
  alts: string;
  mojibake: string[];
  htmlComments: number;
}

export interface RuleFact {
  /** Identifies the rule across pages (sheet, media, selector, declarations). */
  key: string;
  sheet: string;
  selector: string;
  media: string;
  decls: string;
  important: number;
  used: boolean;
}

export interface CssomFacts {
  rules: RuleFact[];
  /** Conditions of @media rules with a width (or orientation/device) condition. */
  mediaWidth: string[];
  colorScheme: boolean;
  keyframes: string[];
  /** Selectors of the student's rules that use state pseudo-classes (extras: :target, :checked, :has...). */
  interactive: string[];
  hoverTransforms: string[];
}

export interface WidthFacts {
  width: number;
  /** How far the page scrolls sideways, px. */
  scroll: number;
  /** The outermost elements sticking out of the screen; 'img' when the scroll goes away once images are held to their containers. */
  overflowers: { desc: string; cause: 'img' | 'other' }[];
  chars: number;
  smallChars: number;
  smallExamples: string[];
  images: { src: string; rect: Rect; width: number; height: number; naturalWidth: number; naturalHeight: number; fit: string; overflow: number; content: boolean }[];
  cramped: string[];
  navTotal: number;
  navVisible: number;
  /** At the phone width, when the nav is hidden: whether clicking a menu toggle shows it. */
  navOpenable?: boolean;
  hidden: { text: string; by: string }[];
  boxOverflow: { label: string; px: number }[];
}

export interface HoverFacts {
  tested: { kind: 'link' | 'button'; label: string; changed: string[] }[];
}

export interface PageFacts {
  /** Relative to the submission root, with forward slashes. */
  path: string;
  url: string;
  orphan: boolean;
  /** Set when the page could not be opened or measured. */
  error?: string;
  /** The page's own CSS link was broken: this file was added so the design is still graded. */
  injectedCss?: string;
  brokenCss: string[];
  static?: StaticFacts;
  cssom?: CssomFacts;
  hover?: HoverFacts;
  widths: Partial<Record<Width, WidthFacts>>;
}

export interface SiteFacts {
  entry: string;
  pages: PageFacts[];
  /** HTML files in the submission that no page links to. */
  orphans: string[];
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** Finds a file of the submission by URL path, ignoring case like the course server; folders give their index.html. */
export function resolveFile(files: string[], urlPath: string): string | undefined {
  let p = urlPath.replace(/^\/+/, '');
  try {
    p = decodeURIComponent(p);
  } catch {}
  p = path.posix.normalize(p || '.').replace(/^(\.\/)+/, '');
  if (p === '.' || p === '') p = 'index.html';
  const lower = (s: string) => s.normalize('NFC').toLowerCase();
  const exact = files.find((f) => lower(f) === lower(p));
  if (exact) return exact;
  const index = `${p.replace(/\/$/, '')}/index.html`;
  return files.find((f) => lower(f) === lower(index));
}

/** Opens and measures every page of the site: the pages linked from the entry page (BFS), then the HTML files no link reaches. */
export async function crawlSite(site: Site): Promise<SiteFacts> {
  const { page } = site;
  const entry = site.submission.entry!;
  const htmlFiles = site.files.filter((f) => /\.html?$/i.test(f));
  test.info().setTimeout(Math.max(test.info().timeout, 60_000 + 30_000 * Math.min(htmlFiles.length, MAX_PAGES)));
  const origin = new URL(site.baseUrl).origin;
  const queue: string[] = [entry];
  const seen = new Set<string>([entry.toLowerCase()]);
  const pages: PageFacts[] = [];

  const visit = async (file: string, orphan: boolean) => {
    const facts = await measurePage(site, file, orphan);
    pages.push(facts);
    for (const link of facts.static?.links ?? []) {
      let url: URL;
      try {
        url = new URL(link.href);
      } catch {
        continue;
      }
      if (url.origin !== origin) continue;
      const target = resolveFile(site.files, url.pathname);
      if (target && /\.html?$/i.test(target) && !seen.has(target.toLowerCase())) {
        seen.add(target.toLowerCase());
        queue.push(target);
      }
    }
  };

  while (queue.length && pages.length < MAX_PAGES) await visit(queue.shift()!, false);
  const orphans = htmlFiles.filter((f) => !seen.has(f.toLowerCase()));
  for (const file of orphans) {
    if (pages.length >= MAX_PAGES) break;
    await visit(file, true);
  }

  // Back to the entry page at full width, as the procedure checks expect.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(site.baseUrl + encodePath(entry), { waitUntil: 'load', timeout: 30_000 }).catch(() => {});
  return { entry, pages, orphans };
}

async function measurePage(site: Site, file: string, orphan: boolean): Promise<PageFacts> {
  const { page } = site;
  const url = site.baseUrl + encodePath(file);
  const facts: PageFacts = { path: file, url, orphan, widths: {}, brokenCss: [] };
  try {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
    await settle(page);
    await fixStylesheet(site, facts);
    facts.static = await page.evaluate(staticFacts, { library: LIBRARY.source });
    facts.cssom = await page.evaluate(cssomFacts, { library: LIBRARY.source });
    // From here on transitions would make measurements depend on timing (resizing, hovering).
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' }).then((h) =>
      h.evaluate((el) => (el as Element).setAttribute('data-grader-injected', '')),
    );
    facts.hover = await hoverTest(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 960 ? 800 : 1000 });
      await page.waitForTimeout(80);
      const measured = await page.evaluate(widthFacts);
      if (SCREENSHOT_WIDTHS.includes(width)) await attachScreenshot(page, file, width);
      if (width === PHONE && measured.navTotal >= 2 && measured.navVisible === 0) measured.navOpenable = await openMenu(page);
      facts.widths[width] = measured;
    }
  } catch (error) {
    facts.error = error instanceof Error ? error.message.split('\n')[0] : String(error);
  }
  return facts;
}

async function attachScreenshot(page: Page, file: string, width: number) {
  const name = `screenshot-${file.replace(/[\\/]/g, '_')}-${width}px`;
  const shot = test.info().outputPath(`${name}.jpg`);
  try {
    await page.screenshot({ path: shot, fullPage: true, type: 'jpeg', quality: 60 });
    await test.info().attach(name, { path: shot, contentType: 'image/jpeg' });
  } catch {} // a screenshot is for the grader only
}

/** The page's own stylesheet link is broken but the CSS file is in the submission: add it, so the design is still graded. */
async function fixStylesheet(site: Site, facts: PageFacts) {
  const { page } = site;
  const links = await page.evaluate((library) => {
    return Array.from(document.querySelectorAll<HTMLLinkElement>('link'))
      .filter((l) => /stylesheet/i.test(l.rel) && !new RegExp(library, 'i').test(l.href))
      .map((l) => {
        let rules = -1;
        try {
          if (l.sheet) rules = l.sheet.cssRules.length;
        } catch {
          rules = -2;
        }
        return { attr: l.getAttribute('href') ?? '', href: l.href, rules };
      });
  }, LIBRARY.source);
  const failed = new Set(site.failedRequests.map((r) => r.url));
  const origin = new URL(site.baseUrl).origin;
  const own = links.filter((l) => l.href.startsWith(origin) || !/^https?:/i.test(l.href));
  const broken = own.filter((l) => l.rules < 0 || failed.has(l.href));
  facts.brokenCss = broken.map((l) => l.attr);
  if (!broken.length || own.some((l) => l.rules > 0 && !failed.has(l.href))) return;
  const cssFiles = site.files.filter(
    (f) => /\.css$/i.test(f) && !LIBRARY.test(f) && fs.readFileSync(path.join(site.submission.rootDir!, f), 'utf8').trim() !== '',
  );
  if (!cssFiles.length) return;
  const css = pickCssFile(cssFiles, broken.map((l) => l.attr));
  await site.injectCss(css);
  await page.evaluate(() => {
    const links = document.querySelectorAll('link[rel~="stylesheet" i]');
    links[links.length - 1]?.setAttribute('data-grader-injected', '');
  });
  facts.injectedCss = css;
}

// ---------------------------------------------------------------------------------------------
// In the browser. Each function is serialized by Playwright, so it can't use anything from outside.

function staticFacts({ library }: { library: string }): StaticFacts {
  const libraryRe = new RegExp(library, 'i');
  const all = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as T[];
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0;
  };
  const describe = (el: Element) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + Array.from(el.classList, (c) => `.${c}`).join('');
  const norm = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim();
  const chrome = (el: Element) => !!el.closest('header, nav, footer, [role="navigation"], [role="banner"], [role="contentinfo"]');

  // Colors: computed values are rgb()/rgba() or modern syntaxes; a 1×1 canvas turns any of them into sRGB.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'rgba(0, 0, 0, 0)';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top: number[], below: number[]): [number, number, number, number] => {
    const a = top[3] + below[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    const mix = (i: number) => (top[i] * top[3] + below[i] * below[3] * (1 - top[3])) / a;
    return [mix(0), mix(1), mix(2), a];
  };
  const luminance = (c: number[]) => {
    const ch = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };

  const ownText = (el: Element) =>
    Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();

  const body = document.body ?? document.documentElement;
  const text = (body as HTMLElement).innerText ?? '';
  const hebrew = (text.match(/[֐-׿]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;

  // Images, and for content images the caption in their own item.
  const imgs = all<HTMLImageElement>('img');
  const contentImgs = imgs.filter((img) => visible(img) && img.getBoundingClientRect().width >= 60 && !chrome(img));
  const captionOf = (img: HTMLImageElement) => {
    const figure = img.closest('figure');
    if (figure) return norm(figure.querySelector('figcaption')?.textContent) || norm(figure.textContent);
    let item: Element = img;
    for (let p = img.parentElement; p && p !== document.body; p = p.parentElement) {
      if (contentImgs.filter((i) => p!.contains(i)).length > 1) break;
      item = p;
    }
    return item === img ? '' : norm(item.textContent);
  };
  const images: ImgFact[] = imgs.map((img) => {
    const r = img.getBoundingClientRect();
    const content = contentImgs.includes(img);
    return {
      src: img.getAttribute('src') ?? '',
      url: img.currentSrc || img.src,
      loaded: img.complete && img.naturalWidth > 0,
      alt: img.getAttribute('alt'),
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      width: visible(img) ? r.width : 0,
      height: visible(img) ? r.height : 0,
      content,
      caption: content ? captionOf(img).slice(0, 80) : '',
    };
  });

  // Forms.
  const labelled = (el: HTMLElement) =>
    !!el.closest('label') ||
    (!!el.id && !!document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
    !!el.getAttribute('aria-label')?.trim() ||
    !!el.getAttribute('aria-labelledby') ||
    !!el.getAttribute('placeholder')?.trim() ||
    !!el.getAttribute('title')?.trim();
  const labelText = (el: HTMLElement) =>
    norm(el.closest('label')?.textContent) + ' ' + (el.id ? norm(document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) : '');
  const forms: FormFact[] = all<HTMLFormElement>('form').map((form) => {
    const controls = all<HTMLElement>('input, textarea, select', form).filter(
      (el) => !(el instanceof HTMLInputElement) || !['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type),
    );
    const fields = controls.map((el) => {
      const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
      const hint = [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), labelText(el)].join(' ');
      const emailLike = /mail|דוא"?ל|דואר אלקטרוני|מייל|אימייל/i.test(hint) && !['checkbox', 'radio', 'email', 'select', 'textarea'].includes(type);
      return { desc: describe(el), labelled: labelled(el) || ['checkbox', 'radio'].includes(type) && !!el.closest('label, fieldset'), emailLike, type };
    });
    const submit =
      !!form.querySelector('button:not([type]), button[type="submit" i], input[type="submit" i], input[type="image" i]') ||
      (!!form.id && !!document.querySelector(`[form="${CSS.escape(form.id)}"][type="submit" i]`));
    const choosers: FormFact['choosers'] = all<HTMLSelectElement>('select', form).map((s) => {
      const options = Array.from(s.options).filter((o) => o.value.trim() !== '' && !o.disabled);
      return { count: options.length, attrs: `${s.name} ${s.id}`, label: labelText(s), options: options.map((o) => `${norm(o.textContent)} ${o.value}`).join(' | ') };
    });
    const radios = new Map<string, HTMLInputElement[]>();
    all<HTMLInputElement>('input[type="radio" i]', form).forEach((r) => radios.set(r.name, [...(radios.get(r.name) ?? []), r]));
    for (const [name, group] of radios) {
      const legend = norm(group[0].closest('fieldset')?.querySelector('legend')?.textContent);
      choosers.push({ count: group.length, attrs: name, label: legend, options: group.map((r) => `${labelText(r)} ${r.value}`).join(' | ') });
    }
    const search = form.getAttribute('role') === 'search' || (fields.length <= 1 && fields.some((f) => f.type === 'search'));
    return { search, fields, submit, choosers };
  });

  // Contact details.
  const anchors = all<HTMLAnchorElement>('a[href]');
  const emails = new Set<string>();
  const phones = new Set<string>();
  // One form for a number, so a tel: link and its text (+972-50..., 050...) count once.
  const phone = (raw: string) => raw.replace(/[^\d]/g, '').replace(/^972/, '0');
  anchors.forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (/^mailto:/i.test(href)) emails.add(href.slice(7).split('?')[0].trim().toLowerCase());
    if (/^tel:/i.test(href)) phones.add(phone(href.slice(4)));
  });
  for (const m of text.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) emails.add(m[0].toLowerCase());
  for (const m of text.matchAll(/(?:\+972[-\s]?|0)(?:5\d|[2-9])[-\s]?\d{3}[-\s]?\d{4}/g)) phones.add(phone(m[0]));

  const links: LinkFact[] = anchors.map((a) => ({
    attr: a.getAttribute('href') ?? '',
    href: a.href,
    text: norm(a.textContent).slice(0, 40) || norm(a.querySelector('img')?.getAttribute('alt')).slice(0, 40),
    inNav: !!a.closest('nav, header, [role="navigation"]'),
  }));

  // Main content (without header/nav/footer).
  let mainText = 0;
  let mainLinkText = 0;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || chrome(parent) || parent.closest('script, style, noscript, template') || !visible(parent)) continue;
    const len = (n.textContent ?? '').replace(/\s+/g, '').length;
    mainText += len;
    if (parent.closest('a')) mainLinkText += len;
  }
  const mainLinks = anchors.filter((a) => !chrome(a) && visible(a) && (a.textContent ?? '').trim() !== '').length;
  const headingText = all('h1, h2, h3').filter(visible).map((h) => h.textContent ?? '').join(' ');

  // Minimal HTML: <br> runs, &nbsp; runs, empty elements.
  let brRuns = 0;
  all('br').forEach((br) => {
    let prev = br.previousSibling;
    while (prev && prev.nodeType === Node.TEXT_NODE && !(prev.textContent ?? '').trim()) prev = prev.previousSibling;
    let next = br.nextSibling;
    while (next && next.nodeType === Node.TEXT_NODE && !(next.textContent ?? '').trim()) next = next.nextSibling;
    const nextIsBr = next?.nodeName === 'BR';
    const prevIsBr = prev?.nodeName === 'BR';
    if (nextIsBr && !prevIsBr) brRuns++;
  });
  let nbspRuns = 0;
  const textWalker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = textWalker.nextNode(); n; n = textWalker.nextNode()) nbspRuns += ((n.textContent ?? '').match(/ {3,}/g) ?? []).length;
  const decorated = (el: Element) => {
    const cs = getComputedStyle(el);
    const pseudo = [getComputedStyle(el, '::before'), getComputedStyle(el, '::after')].some((p) => p.content !== 'none' && p.content !== 'normal');
    return (
      pseudo ||
      cs.backgroundImage !== 'none' ||
      rgba(cs.backgroundColor)[3] > 0 ||
      ['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat((cs as any)[`border${s}Width`]) > 0 && (cs as any)[`border${s}Style`] !== 'none') ||
      cs.boxShadow !== 'none'
    );
  };
  const empty = all('p, div, span, section, article, li, h1, h2, h3, h4, h5, h6, strong, b, i, em')
    .filter((el) => el.children.length === 0 && !(el.textContent ?? '').trim() && !el.closest('form') && !el.id && !decorated(el))
    .map(describe);

  // Layout: flex / grid containers with two or more visible children in the flow.
  const flexGrid = all('body *')
    .filter((el) => {
      const display = getComputedStyle(el).display;
      if (!/flex|grid/.test(display) || !visible(el)) return false;
      const kids = Array.from(el.children).filter((k) => visible(k) && !['absolute', 'fixed'].includes(getComputedStyle(k).position));
      return kids.length >= 2;
    })
    .map((el) => `${describe(el)} (${getComputedStyle(el).display})`);

  // Fonts of visible text (not form controls, code, or icon fonts).
  const fontsMap = new Map<string, { family: string; chars: number; heading: boolean }>();
  for (const el of all('body *')) {
    if (el.matches('input, textarea, select, option, button, code, pre, kbd, samp, script, style, svg *')) continue;
    const t = ownText(el);
    if (t.replace(/[-\s]/g, '').length < 2 || !visible(el)) continue;
    const family = getComputedStyle(el).fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
    if (/awesome|icon|material|glyph|symbols/i.test(family)) continue;
    const heading = !!el.closest('h1, h2, h3, h4, h5, h6');
    const key = `${family}|${heading}`;
    const entry = fontsMap.get(key) ?? { family, chars: 0, heading };
    entry.chars += t.length;
    fontsMap.set(key, entry);
  }
  const probe = document.createElement('div');
  probe.style.all = 'initial';
  document.body.append(probe);
  const initialFont = getComputedStyle(probe).fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  probe.remove();
  let fontDeclared = false;
  const scan = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule && (rule.style.fontFamily || /font\s*:/.test(rule.style.cssText))) fontDeclared = true;
      else if ('cssRules' in rule) scan((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      if (!libraryRe.test(sheet.href ?? '')) scan(sheet.cssRules);
    } catch {}
  }
  fontDeclared ||= all('[style]').some((el) => /font/i.test(el.getAttribute('style') ?? ''));

  // Colors in use, and contrast of text against its effective background.
  const colors: ColorFact[] = [];
  const lowContrast: StaticFacts['lowContrast'] = [];
  const pictures = all('img, video, picture, canvas, svg, iframe').filter(visible).map((el) => el.getBoundingClientRect());
  const intersects = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  for (const el of all('body, body *')) {
    if (el.matches('script, style, svg *') || !visible(el)) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const area = Math.min(r.width * r.height, 1920 * 1200) / 1000;
    const bg = rgba(cs.backgroundColor);
    if (bg[3] > 0.05) colors.push({ rgba: bg, weight: area, kind: 'bg' });
    for (const m of cs.backgroundImage.match(/(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b/gi) ?? []) {
      colors.push({ rgba: rgba(m), weight: area / 2, kind: 'gradient' });
    }
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const width = parseFloat((cs as any)[`border${side}Width`]);
      if (width > 0 && (cs as any)[`border${side}Style`] !== 'none') {
        colors.push({ rgba: rgba((cs as any)[`border${side}Color`]), weight: (width * (side === 'Top' || side === 'Bottom' ? r.width : r.height)) / 1000, kind: 'border' });
      }
    }
    const t = ownText(el);
    if (t.length < 2) continue;
    const fg = rgba(cs.color);
    colors.push({ rgba: fg, weight: t.length, kind: 'text' });
    if (t.length < 3 || cs.textShadow !== 'none' || el.closest('button, input, select, textarea')) continue;
    // The effective background: semi-transparent layers composited up to the first opaque one.
    let background: number[] = [0, 0, 0, 0];
    let unknown = false;
    for (let a: Element | null = el; a; a = a.parentElement) {
      const acs = getComputedStyle(a);
      if (acs.backgroundImage !== 'none') {
        unknown = true;
        break;
      }
      background = over(background, rgba(acs.backgroundColor));
      if (background[3] >= 0.99) break;
    }
    if (unknown || pictures.some((p) => intersects(p, r))) continue; // text over an image: can't tell
    background = over(background, [255, 255, 255, 1]);
    const text = over(fg, background);
    const [l1, l2] = [luminance(text), luminance(background)].sort((a, b) => b - a);
    const ratio = (l1 + 0.05) / (l2 + 0.05);
    if (ratio < 3) {
      const hex = (c: number[]) => `rgb(${c.slice(0, 3).map(Math.round).join(', ')})`;
      lowContrast.push({ text: t.slice(0, 30), ratio: Math.round(ratio * 100) / 100, fg: hex(text), bg: hex(background) });
    }
  }

  // Animations and transitions in use (extras).
  const animations = new Set<string>();
  let transitions = 0;
  for (const el of all('body, body *')) {
    const cs = getComputedStyle(el);
    if (cs.animationName && cs.animationName !== 'none') cs.animationName.split(',').forEach((n) => animations.add(n.trim()));
    if (cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0)) transitions++;
  }

  // Comments and mojibake (decoded with the page's own encoding).
  let htmlComments = 0;
  const mojibake: string[] = [];
  const bad = /�|Ã[\u0080-¿]|×[\u0080-¿]|Ö[\u0080-¿]|â€/;
  const commentWalker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  for (let n = commentWalker.nextNode(); n; n = commentWalker.nextNode()) {
    htmlComments++;
    const m = bad.exec(n.textContent ?? '');
    if (m) mojibake.push(`<!--${(n.textContent ?? '').trim().slice(0, 25)}…-->`);
  }
  const textBad = bad.exec(text);
  if (textBad) mojibake.push(text.slice(Math.max(0, textBad.index - 10), textBad.index + 15).replace(/\s+/g, ' '));

  const stylesheets = all<HTMLLinkElement>('link').filter((l) => /stylesheet/i.test(l.rel) && !l.hasAttribute('data-grader-injected'));
  return {
    title: norm(document.title),
    h1: norm(document.querySelector('h1')?.textContent).slice(0, 60),
    lang: document.documentElement.getAttribute('lang') ?? '',
    direction: getComputedStyle(document.querySelector('main') ?? body).direction,
    hebrew,
    latin,
    viewport: document.querySelector('meta[name="viewport" i]')?.getAttribute('content') ?? null,
    doctype: document.compatMode === 'CSS1Compat',
    charset: !!document.querySelector('meta[charset], meta[http-equiv="content-type" i]'),
    semantic: ['header', 'nav', 'main', 'footer', 'section', 'article', 'aside', 'figure'].filter((t) => !!document.querySelector(t)),
    inline: all('[style]')
      .filter((el) => el.getAttribute('style')!.trim() !== '')
      .map((el) => `<${el.tagName.toLowerCase()}>`),
    styleTags: all('style').filter((s) => !s.hasAttribute('data-grader-injected') && (s.textContent ?? '').trim() !== '').length,
    sheets: stylesheets.map((l) => {
      let rules = -1;
      try {
        if (l.sheet) rules = l.sheet.cssRules.length;
      } catch {
        rules = -2;
      }
      return { attr: l.getAttribute('href') ?? '', href: l.href, rules };
    }),
    libraries: [
      ...stylesheets.map((l) => l.href),
      ...all<HTMLScriptElement>('script[src]').map((s) => s.src),
    ].filter((u) => libraryRe.test(u)),
    ownScripts: all<HTMLScriptElement>('script').filter((s) => (s.src ? !libraryRe.test(s.src) : (s.textContent ?? '').trim() !== '')).length,
    images,
    forms,
    emails: [...emails],
    phones: [...phones],
    links,
    mainText,
    mainLinkText,
    mainLinks,
    headingHebrew: (headingText.match(/[\u0590-\u05FF]/g) ?? []).length,
    headingLatin: (headingText.match(/[A-Za-z]/g) ?? []).length,
    mainImages: contentImgs.length,
    listItems: all('main li, body > li, section li, article li').filter((li) => !chrome(li)).length,
    tables: all('table').filter((t) => !chrome(t)).length,
    brRuns,
    nbspRuns,
    empty,
    classes: [...new Set(all('[class]').flatMap((el) => Array.from(el.classList)))],
    flexGrid,
    fonts: [...fontsMap.values()],
    initialFont,
    fontDeclared,
    colors,
    lowContrast,
    animations: [...animations],
    transitions,
    details: all('details').length,
    text: text.slice(0, 60_000),
    alts: imgs.map((i) => i.alt).join(' | '),
    mojibake,
    htmlComments,
  };
}

/** The student's rules (not libraries): which match an element on this page, media queries, keyframes, state selectors. */
function cssomFacts({ library }: { library: string }): CssomFacts {
  const libraryRe = new RegExp(library, 'i');
  const rules: RuleFact[] = [];
  const mediaWidth: string[] = [];
  const keyframes: string[] = [];
  const interactive: string[] = [];
  const hoverTransforms: string[] = [];
  let colorScheme = false;
  /** Splits a selector list at top-level commas. */
  const split = (selector: string) => {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
      const ch = selector[i];
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(selector.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(selector.slice(start));
    return parts.map((p) => p.trim()).filter(Boolean);
  };
  /** Whether the selector (without its states and pseudo-elements) matches something here. Unknown: true. */
  const matches = (selector: string) => {
    let s = selector;
    for (let i = 0; i < 3; i++) s = s.replace(/::?[a-zA-Z-]+(\((?:[^()]|\([^()]*\))*\))?/g, '');
    s = s.replace(/([>+~])\s*$/, '').trim();
    if (!s || /^[>+~]/.test(s)) return true;
    try {
      return !!document.querySelector(s);
    } catch {
      return true;
    }
  };
  const walk = (list: CSSRuleList, sheet: string, media: string) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule) {
        const selector = rule.selectorText;
        let important = 0;
        for (let i = 0; i < rule.style.length; i++) if (rule.style.getPropertyPriority(rule.style[i]) === 'important') important++;
        const decls = rule.style.cssText;
        rules.push({ key: `${sheet}|${media}|${selector}|${decls}`, sheet, selector, media, decls, important, used: split(selector).some(matches) });
        if (/:(target|checked|has|focus-within|valid|invalid|placeholder-shown)\b/.test(selector)) interactive.push(selector);
        if (/:hover/.test(selector) && /transform|scale|rotate|translate/.test(decls)) hoverTransforms.push(selector);
        const nested = (rule as unknown as { cssRules?: CSSRuleList }).cssRules;
        if (nested?.length) walk(nested, sheet, media); // CSS nesting
      } else if (rule instanceof CSSMediaRule) {
        const condition = rule.conditionText || rule.media.mediaText;
        if (/width|orientation|device/i.test(condition)) mediaWidth.push(condition);
        if (/prefers-color-scheme/i.test(condition)) colorScheme = true;
        walk(rule.cssRules, sheet, media ? `${media} and ${condition}` : condition);
      } else if (rule instanceof CSSKeyframesRule) {
        keyframes.push(rule.name);
      } else if (rule instanceof CSSImportRule) {
        try {
          if (rule.styleSheet && !libraryRe.test(rule.href)) walk(rule.styleSheet.cssRules, rule.styleSheet.href ?? rule.href, media);
        } catch {}
      } else if ('cssRules' in rule) {
        walk((rule as CSSGroupingRule).cssRules, sheet, media);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode as Element | null;
    if (owner?.hasAttribute?.('data-grader-injected') && owner.tagName === 'STYLE') continue;
    if (libraryRe.test(sheet.href ?? '')) continue;
    try {
      walk(sheet.cssRules, sheet.href ? new URL(sheet.href).pathname : `<style> ${location.pathname}`, '');
    } catch {} // cross-origin
  }
  return { rules, mediaWidth, colorScheme, keyframes, interactive, hoverTransforms };
}

/** Layout facts at the current viewport width. */
async function widthFacts(): Promise<WidthFacts> {
  const iw = innerWidth;
  const all = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as T[];
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0;
  };
  const describe = (el: Element) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + Array.from(el.classList, (c) => `.${c}`).join('');
  const rect = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height };
  };
  const px = (v: string) => parseFloat(v) || 0;
  const chrome = (el: Element) => !!el.closest('header, nav, footer, [role="navigation"], [role="banner"], [role="contentinfo"]');
  const ownText = (el: Element) =>
    Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  const instant = (top: number, left = 0) => window.scrollTo({ top, left, behavior: 'instant' as ScrollBehavior });

  // Sideways scrolling: how far the page actually scrolls (to the left in a right-to-left page).
  instant(0, 100_000);
  let scroll = Math.abs(scrollX);
  instant(0, -100_000);
  scroll = Math.round(Math.max(scroll, Math.abs(scrollX)));
  instant(0, 0);
  // Is it the images? Measure again with every image held to its container's width.
  let imagesCause = false;
  if (scroll > 1) {
    const fix = document.createElement('style');
    fix.textContent = 'img, picture, video { max-width: 100% !important; height: auto !important; }';
    document.head.append(fix);
    instant(0, 100_000);
    let fixed = Math.abs(scrollX);
    instant(0, -100_000);
    fixed = Math.max(fixed, Math.abs(scrollX));
    instant(0, 0);
    fix.remove();
    imagesCause = fixed <= 1;
  }
  let overflowers: WidthFacts['overflowers'] = [];
  if (scroll > 1) {
    const out = all('body *').filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.right > iw + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed' && el.checkVisibility({ checkVisibilityCSS: true });
    });
    const outer = out.filter((el) => !out.includes(el.parentElement!));
    overflowers = outer.map((el) => ({ desc: describe(el), cause: imagesCause || el.matches('img, picture, video, svg') || el.closest('picture') ? 'img' : 'other' }));
  }

  // Text size.
  let chars = 0;
  let smallChars = 0;
  const smallExamples: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    const len = (n.textContent ?? '').replace(/\s+/g, '').length;
    if (!parent || !len || parent.closest('script, style, noscript, template') || !visible(parent)) continue;
    chars += len;
    const size = px(getComputedStyle(parent).fontSize);
    if (size < 12) {
      smallChars += len;
      if (smallExamples.length < 3) smallExamples.push(`"${(n.textContent ?? '').trim().slice(0, 20)}" ${size}px`);
    }
  }

  // Images: rendered vs natural size, and how far they stick out of their container / the screen.
  const images = all<HTMLImageElement>('img')
    .filter(visible)
    .map((img) => {
      const r = img.getBoundingClientRect();
      let container = img.parentElement;
      while (container && /^(inline|contents)$/.test(getComputedStyle(container).display)) container = container.parentElement;
      let room = Infinity;
      let clipped = false;
      for (let a = img.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (/hidden|clip|auto|scroll/.test(cs.overflowX)) clipped = true;
        if (a === container) break;
      }
      if (container) {
        const cs = getComputedStyle(container);
        room = container.getBoundingClientRect().width - px(cs.paddingLeft) - px(cs.paddingRight) - px(cs.borderLeftWidth) - px(cs.borderRightWidth);
      }
      // Wider than its own container (an image that is off screen only because its container is, isn't the image's fault).
      const overflow = clipped ? 0 : r.width - room;
      return {
        src: img.getAttribute('src') ?? '',
        rect: rect(img),
        width: r.width,
        height: r.height,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        fit: getComputedStyle(img).objectFit,
        overflow: Math.round(overflow),
        content: r.width >= 40 && !chrome(img),
      };
    });

  // Side-by-side text boxes too narrow to read: children of a flex/grid container on the same line.
  const cramped: string[] = [];
  for (const el of all('body *')) {
    const display = getComputedStyle(el).display;
    if (!/flex|grid/.test(display) || !visible(el) || chrome(el)) continue;
    const kids = Array.from(el.children).filter((k) => visible(k) && !['absolute', 'fixed'].includes(getComputedStyle(k).position));
    if (kids.length < 2) continue;
    const rs = kids.map((k) => k.getBoundingClientRect());
    const narrow = kids.filter((k, i) => {
      const sameLine = rs.some((o, j) => j !== i && o.top < rs[i].bottom - 2 && rs[i].top < o.bottom - 2);
      // Short texts may be narrow; paragraphs (80+ characters) need about half a phone's width (cgroup60).
      const length = (k.textContent ?? '').replace(/\s+/g, ' ').trim().length;
      return sameLine && ((length >= 40 && rs[i].width < 120) || (length >= 80 && rs[i].width < 160));
    });
    const narrowest = Math.round(Math.min(...narrow.map((k) => k.getBoundingClientRect().width)));
    if (narrow.length) cramped.push(`${describe(el)}: ${narrow.length > 1 ? `${narrow.length} עמודות צרות` : 'עמודה צרה'} (${narrowest}px) זו לצד זו`);
  }

  // The nav links: how many show on screen.
  let navLinks = all<HTMLAnchorElement>('nav a[href], [role="navigation"] a[href]');
  if (navLinks.length < 2) navLinks = all<HTMLAnchorElement>('header a[href]');
  const onScreen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return visible(el) && r.right > 0 && r.left < iw;
  };
  const navVisible = navLinks.filter(onScreen).length;

  // Text covered by another element, page by page from the top. A fixed/sticky bar covers what scrolls
  // under it by design: a top bar only counts at the top of the page (the content must start below it),
  // a bottom bar only at the end (the last content must end above it, cgroup64).
  const hidden: WidthFacts['hidden'] = [];
  const reported = new Set<Element>();
  const fixedOrSticky = (el: Element | null) => {
    for (let a = el; a; a = a.parentElement) if (/fixed|sticky/.test(getComputedStyle(a).position)) return a;
    return null;
  };
  // Skip links and screen-reader-only text are hidden on purpose (cgroup57).
  const hiddenOnPurpose = (el: Element) =>
    !!el.closest('[class*="skip" i], [id*="skip" i], .sr-only, .visually-hidden, .screen-reader-text') ||
    (el.matches('a[href^="#"]') && /דלג|דילוג|skip/i.test(el.textContent ?? ''));
  const textEls = all('body *').filter((el) => !el.matches('script, style, option') && ownText(el).length >= 3 && !hiddenOnPurpose(el));
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  const positions = [...new Set([...Array.from({ length: Math.min(12, Math.ceil(maxScroll / (innerHeight * 0.9)) + 1) }, (_, i) => Math.min(maxScroll, Math.round(i * innerHeight * 0.9))), maxScroll])];
  for (const position of positions) {
    instant(position);
    const y = scrollY;
    const atTop = y <= 1;
    const atBottom = y >= maxScroll - 2;
    for (const el of textEls) {
      if (reported.has(el)) continue;
      const range = document.createRange();
      const node = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length >= 3);
      if (!node) continue;
      range.selectNodeContents(node);
      const r = range.getClientRects()[0];
      if (!r || r.width < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > iw) continue;
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || getComputedStyle(el).pointerEvents === 'none') continue;
      const points = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + Math.min(8, r.width / 4), r.top + r.height / 2],
        [r.right - Math.min(8, r.width / 4), r.top + r.height / 2],
      ];
      let covered = 0;
      let by: Element | null = null;
      for (const [x, py] of points) {
        const top = document.elementFromPoint(x, py);
        if (!top || top === el || el.contains(top) || top.contains(el)) continue;
        const bar = fixedOrSticky(top);
        if (bar) {
          const r2 = bar.getBoundingClientRect();
          const topBar = r2.top + r2.height / 2 < innerHeight / 2;
          if (!((topBar && atTop) || (!topBar && atBottom))) continue;
        }
        const cs = getComputedStyle(top);
        const bg = cs.backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
        const alpha = bg.length > 3 ? bg[3] : bg.length === 3 ? 1 : 0;
        const opaque = top.matches('img, video, canvas, svg, iframe, picture') || alpha >= 0.5 || cs.backgroundImage !== 'none' || ownText(top).length > 0;
        if (opaque) {
          covered++;
          by = top;
        }
      }
      if (covered >= 2 && by) {
        reported.add(el);
        hidden.push({ text: ownText(el).slice(0, 30), by: describe(by) });
      }
    }
  }
  instant(0);

  // Text sticking out of boxes that have a background or border.
  const boxOverflow: WidthFacts['boxOverflow'] = [];
  for (const box of all('body *')) {
    const cs = getComputedStyle(box);
    if (cs.display === 'inline' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || !visible(box)) continue;
    const bg = cs.backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    const painted =
      (bg.length > 3 ? bg[3] > 0.05 : bg.length === 3) ||
      cs.backgroundImage !== 'none' ||
      ['Top', 'Right', 'Bottom', 'Left'].some((s) => px((cs as any)[`border${s}Width`]) > 0 && (cs as any)[`border${s}Style`] !== 'none');
    if (!painted) continue;
    const b = box.getBoundingClientRect();
    if (b.width < 30 || b.height < 10) continue;
    let worst = 0;
    const tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (!(n.textContent ?? '').trim() || !n.parentElement || !visible(n.parentElement)) continue;
      // Text in an absolutely positioned descendant is placed on purpose (badges, tooltips); text in a
      // scrolling or clipping descendant (a table in an overflow-x: auto wrapper, cgroup68) stays inside it.
      let skip = false;
      for (let a: Element | null = n.parentElement; a && a !== box; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (/absolute|fixed/.test(acs.position) || acs.overflowX !== 'visible' || acs.overflowY !== 'visible') skip = true;
      }
      if (skip) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of Array.from(range.getClientRects())) {
        // Text running off the screen makes the page scroll sideways: that is HORIZONTAL_SCROLL (cgroup60).
        if (r.right > iw + 1 || r.left < -1) continue;
        worst = Math.max(worst, b.left - r.left, r.right - b.right, r.bottom - b.bottom, b.top - r.top);
      }
    }
    if (worst > 4) boxOverflow.push({ label: ownText(box).slice(0, 25) || describe(box), px: Math.round(worst) });
  }

  return { width: iw, scroll, overflowers, chars, smallChars, smallExamples, images, cramped, navTotal: navLinks.length, navVisible, hidden, boxOverflow };
}

// ---------------------------------------------------------------------------------------------
// Interaction (Node side, driving the browser)

const HOVER_PROPS = [
  'color', 'background-color', 'background-image', 'border-top-color', 'border-bottom-color', 'border-left-color', 'border-right-color',
  'box-shadow', 'text-decoration-line', 'text-decoration-color', 'transform', 'scale', 'translate', 'rotate', 'opacity', 'filter',
  'outline-style', 'outline-color', 'font-weight', 'letter-spacing', 'text-shadow', 'padding-top', 'padding-left',
];

/** Moves the mouse over nav links and buttons and lists the styles that change (on the element, its ::before/::after, its parent and children). */
async function hoverTest(page: Page): Promise<HoverFacts> {
  const candidates = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0;
    };
    const label = (el: Element) => ((el as HTMLElement).innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').trim().slice(0, 20);
    let links = Array.from(document.querySelectorAll('nav a[href], [role="navigation"] a[href]')).filter(visible);
    if (links.length < 2) links = Array.from(document.querySelectorAll('header a[href]')).filter(visible);
    const buttons = Array.from(
      document.querySelectorAll('button, input[type="submit" i], input[type="button" i], input[type="reset" i], a[class*="btn" i], a[class*="button" i]'),
    ).filter((el) => visible(el) && !links.includes(el));
    const picked = [...links.slice(0, 4).map((el) => ({ el, kind: 'link' as const })), ...buttons.slice(0, 3).map((el) => ({ el, kind: 'button' as const }))];
    picked.forEach((p, i) => p.el.setAttribute('data-grader-hover', String(i)));
    return picked.map((p) => ({ kind: p.kind, label: label(p.el) }));
  });
  const snapshot = (props: string[]) =>
    page.evaluate((props) => {
      const out: Record<string, string> = {};
      document.querySelectorAll('[data-grader-hover]').forEach((el) => {
        const i = el.getAttribute('data-grader-hover');
        const targets: [string, Element, string | null][] = [
          ['', el, null],
          ['::before', el, '::before'],
          ['::after', el, '::after'],
          ['parent ', el.parentElement ?? el, null],
          ...Array.from(el.children)
            .slice(0, 3)
            .map((c, j) => [`child${j} `, c, null] as [string, Element, string | null]),
        ];
        for (const [name, target, pseudo] of targets) {
          const cs = getComputedStyle(target, pseudo);
          for (const p of [...props, ...(pseudo ? ['width', 'height', 'content'] : [])]) out[`${i}|${name}${p}`] = cs.getPropertyValue(p);
        }
      });
      return out;
    }, props);

  const tested: HoverFacts['tested'] = [];
  await page.mouse.move(0, 0);
  const before = await snapshot(HOVER_PROPS);
  for (const [i, c] of candidates.entries()) {
    const el = page.locator(`[data-grader-hover="${i}"]`);
    try {
      await el.scrollIntoViewIfNeeded({ timeout: 2000 });
      const box = await el.boundingBox();
      if (!box) continue;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(30);
      const after = await snapshot(HOVER_PROPS);
      const changed = Object.keys(after).filter((k) => k.startsWith(`${i}|`) && after[k] !== before[k]).map((k) => k.slice(k.indexOf('|') + 1));
      tested.push({ kind: c.kind, label: c.label, changed });
    } catch {
      // an element that can't be hovered (covered, detached) is skipped
    } finally {
      await page.mouse.move(0, 0);
    }
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior }));
  return { tested };
}

/** At the phone width, with the nav hidden: clicks likely menu toggles and reports whether the nav links then show. */
async function openMenu(page: Page): Promise<boolean> {
  const count = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0;
    };
    const candidates = Array.from(
      document.querySelectorAll(
        'label[for], button, input[type="checkbox" i], [aria-controls], [aria-expanded], [class*="menu" i], [class*="toggle" i], [class*="burger" i], [id*="menu" i], [id*="toggle" i]',
      ),
    ).filter((el) => {
      if (el.closest('nav a[href]') || (el.matches('a[href]') && !/^#/.test(el.getAttribute('href') ?? ''))) return false;
      // Menu toggles sit in the header (not e.g. the contact form's submit button further down).
      if (!el.closest('header, nav, [role="navigation"]') && el.getBoundingClientRect().top > 200) return false;
      // A hidden checkbox is opened through its label; the label or the box must show.
      return visible(el) || (el.matches('input[type="checkbox" i]') && !!document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
    });
    candidates.slice(0, 6).forEach((el, i) => el.setAttribute('data-grader-toggle', String(i)));
    return Math.min(candidates.length, 6);
  });
  const navShown = () =>
    page.evaluate(() => {
      let links = Array.from(document.querySelectorAll('nav a[href], [role="navigation"] a[href]'));
      if (links.length < 2) links = Array.from(document.querySelectorAll('header a[href]'));
      return links.some((el) => {
        const r = el.getBoundingClientRect();
        return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth;
      });
    });
  for (let i = 0; i < count; i++) {
    try {
      await page.locator(`[data-grader-toggle="${i}"]`).click({ force: true, timeout: 2000, noWaitAfter: true });
      await page.waitForTimeout(300);
      if (await navShown()) return true;
    } catch {}
  }
  return false;
}
