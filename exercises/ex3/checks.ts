import fs from 'node:fs';
import path from 'node:path';
import { toHsl, type RGBA } from '../../grader/colors';
import { checkMainFileName, isStretched } from '../../grader/common-checks';
import { summarize, type Rect } from '../../grader/dom';
import type { Site } from '../../grader/fixtures';
import type { Grader } from '../../grader/grader';
import { C } from './comments';
import { crawlSite, PHONE, resolveFile, TABLET, WIDTHS, type PageFacts, type SiteFacts, type StaticFacts, type Width } from './crawl';
import { aiWroteCode, missingSections, readReadme, saysNoTemplate } from './readme';
import { cssComments, cssIndent, htmlIndent, mojibakeIn, readText, validateHtml } from './source';

/**
 * Grades Exercise 3 ("משימת פרויקט אתר"): a multi-page personal site in HTML and CSS only.
 * The crawler (crawl.ts) opens every page and measures it at 1920/1366/720/375px; each check below
 * reads those facts and gives its comment once, with a detail that covers every page.
 * The AI honeypot is checked before this, by defineGradeSpec (grader/honeypot.ts).
 */
export async function gradeEx3(site: Site, g: Grader) {
  let facts: SiteFacts | undefined;
  await g.check('סריקת כל דפי האתר', async () => {
    facts = await crawlSite(site);
  });
  if (!facts) return;
  for (const p of facts.pages.filter((p) => p.error)) g.review(`הדף ${p.path} לא נבדק אוטומטית: ${p.error}`);
  const pages = facts.pages.filter((p): p is Measured => !!p.static && !!p.cssom);
  if (!pages.length) return g.review('אף דף באתר לא נפתח – יש לבדוק ידנית', { fatal: true });
  const s = new SiteView(site, facts, pages);
  relPath = (file) => s.rel(file);

  await g.section('קבצים, README וספריות', () => filesAndReadme(s, g));
  await g.section('דפי האתר', () => sitePages(s, g));
  await g.section('דף הגלריה', () => galleryPage(s, g));
  await g.section('דף צור קשר', () => contactPage(s, g));
  await g.section('HTML', () => html(s, g));
  await g.section('CSS', () => css(s, g));
  await g.section('עיצוב רספונסיבי', () => responsive(s, g));
  await g.section('תמונות', () => images(s, g));
  await g.section('תוספות', () => extras(s, g));
}

type Measured = PageFacts & { static: StaticFacts; cssom: NonNullable<PageFacts['cssom']> };

type LinkKind = { kind: 'page'; file: string } | { kind: 'missing' | 'local'; attr: string } | { kind: 'other' };

/** The crawl's facts plus what several checks need: page roles, link targets, the source analysis. */
class SiteView {
  readonly origin: string;
  readonly entryDir: string;
  /** The folder that holds the whole site (the zip's wrapper folders left out), e.g. "site/" or "". */
  readonly siteRoot: string;
  /** Links whose path differs from the file's name only in upper/lower case. */
  readonly linkCase: { written: string; actual: string }[] = [];
  readonly home: Measured;
  gallery?: Measured;
  contact?: Measured;
  readonly optional: Measured[];
  /** Pages that count for navigation: the linked ones, plus orphans that hold a role. */
  readonly sitePages: Measured[];
  readonly galleryNote?: string;
  readonly contactNote?: string;

  constructor(
    readonly site: Site,
    readonly facts: SiteFacts,
    readonly pages: Measured[],
  ) {
    this.origin = new URL(site.baseUrl).origin;
    this.entryDir = path.posix.dirname(facts.entry) === '.' ? '' : `${path.posix.dirname(facts.entry)}/`;
    this.home = pages.find((p) => p.path === facts.entry) ?? pages[0];
    // The site's own folder: the common folder of its files (documents such as the README left out).
    const siteFiles = site.files.filter((f) => !/\.(docx?|pdf|md|txt|rtf|odt)$/i.test(f));
    const dirs = siteFiles.map((f) => f.split('/').slice(0, -1));
    const common: string[] = [];
    for (let i = 0; dirs.length && dirs.every((d) => d.length > i && d[i] === dirs[0][i]); i++) common.push(dirs[0][i]);
    this.siteRoot = common.length ? `${common.join('/')}/` : '';

    // Roles: by name (file, title, h1, the text of links to the page), then by content.
    const linkTexts = new Map<string, string[]>();
    for (const p of pages) {
      for (const l of p.static.links) {
        const target = this.classify(l.attr, l.href);
        if (target.kind === 'page') linkTexts.set(target.file, [...(linkTexts.get(target.file) ?? []), l.text]);
      }
    }
    const named = (p: Measured, re: RegExp) => [p.path.split('/').pop()!, p.static.title, p.static.h1, ...(linkTexts.get(p.path) ?? [])].some((t) => re.test(t));
    const others = pages.filter((p) => p !== this.home);
    const contentImages = (p: Measured) => new Set(p.static.images.filter((i) => i.content).map((i) => i.url)).size;
    const realForm = (p: Measured) => p.static.forms.some((f) => !f.search && f.fields.length >= 2);
    const byImages = (list: Measured[]) => [...list].sort((a, b) => contentImages(b) - contentImages(a));

    const galleryNamed = byImages(others.filter((p) => named(p, /galler|גלרי|תמונות|photo|pictures|album|אלבום/i)));
    this.gallery = galleryNamed[0] ?? byImages(others.filter((p) => !realForm(p) && contentImages(p) >= 5))[0];
    const contactNamed = others.filter((p) => p !== this.gallery && named(p, /contact|קשר|צור|צרו|פני(י)?ה/i));
    this.contact = contactNamed.find(realForm) ?? contactNamed[0] ?? others.find((p) => p !== this.gallery && realForm(p));
    // An orphan only takes a role nobody else has; it never counts as an optional page.
    this.optional = others.filter((p) => !p.orphan && p !== this.gallery && p !== this.contact);
    this.sitePages = pages.filter((p) => !p.orphan || p === this.gallery || p === this.contact);

    // Files the pages link to (e.g. a CV PDF) are site content, not unrelated files (cgroup50).
    site.linked = new Set(
      pages.flatMap((p) =>
        [...p.static.links.map((l) => l.href), ...p.static.images.map((i) => i.url)].flatMap((href) => {
          try {
            const url = new URL(href);
            const file = url.origin === this.origin ? resolveFile(site.files, url.pathname) : undefined;
            return file ? [file] : [];
          } catch {
            return [];
          }
        }),
      ),
    );

    if (!this.gallery && contentImages(this.home) >= 5) this.galleryNote = 'התמונות מוצגות כחלק מדף הבית ולא בדף גלריה נפרד';
    if (!this.contact && realForm(this.home)) this.contactNote = 'הטופס נמצא בדף הבית ולא בדף צור קשר נפרד';
  }

  /** Where a link leads: a page of the site, a missing file, the student's own computer, or elsewhere. */
  classify(attr: string, href: string): LinkKind {
    const a = attr.trim();
    if (!a || a.startsWith('#')) return { kind: 'other' };
    if (/^(file:|[a-z]:[\\/])/i.test(a)) return { kind: 'local', attr: a };
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return { kind: 'other' };
    }
    if (url.origin !== this.origin) return { kind: 'other' };
    const file = resolveFile(this.site.files, url.pathname);
    if (!file) return { kind: 'missing', attr: a };
    // Works on the course server (Windows) but not on servers that tell upper from lower case (cgroup61).
    let written = url.pathname.replace(/^\/+/, '');
    try {
      written = decodeURIComponent(written);
    } catch {}
    if (written && !written.endsWith('/') && written !== file && written.toLowerCase() === file.toLowerCase() && !this.linkCase.some((m) => m.written === written)) {
      this.linkCase.push({ written, actual: file });
    }
    return /\.html?$/i.test(file) ? { kind: 'page', file } : { kind: 'other' };
  }

  /** Files under the submission root, relative to the entry page's folder (how the student sees the site). */
  rel(file: string) {
    return this.entryDir && file.startsWith(this.entryDir) ? file.slice(this.entryDir.length) : file;
  }

  /** The student's own CSS files (linked or injected), relative to the root. */
  ownCssFiles(): string[] {
    const files = new Set<string>();
    for (const p of this.pages) {
      for (const sheet of p.static.sheets) {
        try {
          const url = new URL(sheet.href);
          const file = url.origin === this.origin ? resolveFile(this.site.files, url.pathname) : undefined;
          if (file && /\.css$/i.test(file)) files.add(file);
        } catch {}
      }
      if (p.injectedCss) files.add(p.injectedCss);
    }
    return [...files];
  }

  at(p: Measured, width: Width) {
    return p.widths[width];
  }
}

/** "page: detail, page: detail ועוד 2", with each page's path relative to the site's folder. */
let relPath = (file: string) => file;
const byPage = (items: { page: Measured | string; text: string }[], max = 4) =>
  summarize(
    items.map((i) => `${typeof i.page === 'string' ? i.page : relPath(i.page.path)}: ${i.text}`),
    max,
  );
const pagesList = (pages: Measured[], max = 4) => summarize(pages.map((p) => relPath(p.path)), max);

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;

/**
 * Whether `text` mentions a team member, given the roster's (Hebrew) name and email: a word of the
 * name, or, for names written in English, the email's letters (raphi.zerbib, idobu11; cgroup56) or an
 * English word of 5+ letters that starts them ("Abrar" for abrarosh404; cgroup69). A Hebrew word also
 * matches when spelled with other vowel letters (מחמד זאיד for מוחמד זייד; cgroup67). Email addresses in
 * the text don't count: a site that shows only the members' emails doesn't introduce them (cgroup62).
 */
export function memberMatcher(text: string) {
  const plain = text.toLowerCase().replace(EMAIL, ' ');
  const compact = plain.replace(/[^\p{L}]/gu, '');
  const words = [...new Set(plain.match(/[a-z]{5,}/g) ?? [])];
  // 4+ letters left: shorter skeletons match ordinary words (שמיר and שמור are both שמר).
  const skeletons = new Set((plain.match(/[א-ת]{4,}/g) ?? []).map(hebrewSkeleton).filter((s) => s.length >= 4));
  return (name: string, email?: string) => {
    const parts = name.split(/[\s-]+/).filter((w) => w.length >= 2);
    if (parts.some((w) => plain.includes(w.toLowerCase()))) return true;
    if (parts.some((w) => skeletons.has(hebrewSkeleton(w)))) return true;
    const letters = (email?.split('@')[0].toLowerCase().split(/[^a-z]+/) ?? []).filter((w) => w.length >= 5);
    return letters.some((l) => compact.includes(l) || words.some((w) => l.startsWith(w)));
  };
}

/** A Hebrew word without its vowel letters (ו, י, א) and with final letters made regular: מוחמד, מחמד → מחמד. */
const hebrewSkeleton = (word: string) =>
  word.replace(/[ויא]/g, '').replace(/[ךםןףץ]/g, (c) => ({ ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' })[c]!);

/** A select / radio group for choosing whom to write to: by its name / id, or by its label. */
const RECIPIENT_ATTR = /recipient|receiver|member|addressee|(^|[\s_-])(to|send-?to)($|[\s_-])|נמען/i;
const RECIPIENT_LABEL = /נמען|למי|אל מי|עם מי|חבר(י|ת)?\s*(ה)?(צוות|קבוצה)|recipient|send to|contact whom|team member|member/i;

// ---------------------------------------------------------------------------------------------
// Files, README, libraries

async function filesAndReadme(s: SiteView, g: Grader) {
  const { site } = s;
  await checkMainFileName(site, g, C);

  await g.check('קובץ README.docx', async () => {
    const readme = readReadme(site.submission.rootDir!, site.files);
    if (!readme.file) return g.flag(C.NO_README);
    if (readme.format !== 'docx') g.flag(C.README_FORMAT, `הקובץ שהוגש: ${readme.file}`);
    if (readme.error) return g.review(`לא ניתן לקרוא את ${readme.file} (${readme.error}) – יש לבדוק ידנית`);
    if (readme.text === undefined) return g.review(`קובץ ה-README הוא ${readme.file} – יש לבדוק את תוכנו ידנית`);
    if (!readme.links.length) {
      // No template, no link to give (6 of the first 9 groups said so; a review for each was noise).
      if (!saysNoTemplate(readme.text)) g.flag(C.NO_TEMPLATE_LINK, readme.file);
    }
    // AI help is allowed; AI-written code is not (spec 7c): that is for the grader to confirm.
    const ai = aiWroteCode(readme.text);
    if (ai) g.review(`לפי ה-README הקוד נכתב בעזרת כלי AI ("${ai.slice(0, 120)}") – לבדוק לפי סעיף 7ג (פסילה, הערה ${C.AI_GENERATED.no})`);
    const missing = missingSections(readme.text);
    if (missing.length) g.flag(C.README_INCOMPLETE, `חסרים: ${missing.join(', ')}`, { times: missing.length });
  });

  await g.check('מבנה קבצים מסודר', async () => {
    // Relative to the site's own folder: pages in htmlFiles/ next to css/ and images/ are in a folder (cgroup50).
    const inRoot = (f: string) => f.startsWith(s.siteRoot) && !f.slice(s.siteRoot.length).includes('/');
    const looseImages = site.files.filter((f) => inRoot(f) && /\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg)$/i.test(f) && !/^favicon/i.test(f.split('/').pop()!));
    if (looseImages.length) g.flag(C.FILE_STRUCTURE, `תמונות בתיקייה הראשית: ${summarize(looseImages.map((f) => s.rel(f)))}`);
    const otherPages = s.sitePages.filter((p) => p !== s.home);
    if (otherPages.length >= 2 && otherPages.every((p) => inRoot(p.path))) {
      g.flag(C.PAGES_NOT_IN_FOLDER, summarize(otherPages.map((p) => s.rel(p.path))));
    }
  });

  await g.check('שמות קבצים עם משמעות', async () => {
    // The exercise's own word for a page is not a name either: option1.html / option2.html (cgroup55).
    const generic = /^(page|htmlpage|untitled|new|copy|document|test|file|option(al)?|opt|דף|עמוד)[\s_-]*\d*(\s*\(\d+\))?\.html?$|copy|עותק|\(\d+\)\.html?$/i;
    // Camera and download names; "whatsapp.jpg" for a picture of WhatsApp is a fine name (cgroup64).
    const camera =
      /^(IMG|DSC|DSCN|DCIM|PXL|VID|MVIMG)[_-]?\d|^WhatsApp[\s_-]?(Image|Video)|^Screenshot[\s_-]?\d|^Screen Shot|^צילום מסך|^(image|img|photo|pic|picture|תמונה)[\s_-]?\d*\.\w+$|^download(\s*\(\d+\))?\.\w+$|^[0-9a-f]{8}-[0-9a-f]{4}-|^\[/i;
    // A number is a fine name inside a folder that says what it holds (gallery/1.jpg, cgroup56), not in images/.
    const numbered = (f: string) => /^\d+\.\w+$/.test(f.split('/').pop()!) && /^(|images?|imgs?|pics?|pictures?|photos?|assets|media|תמונות)$/i.test(f.split('/').slice(-2, -1)[0] ?? '');
    const pagesBad = site.files.filter((f) => /\.html?$/i.test(f) && generic.test(f.split('/').pop()!));
    const imagesBad = site.files.filter((f) => /\.(png|jpe?g|jfif|gif|webp|avif|bmp)$/i.test(f) && (camera.test(f.split('/').pop()!) || numbered(f)));
    const bad = [...pagesBad, ...imagesBad].map((f) => s.rel(f));
    if (bad.length) g.flag(C.FILE_NAMES, summarize(bad));
  });

  await g.check('ללא ספריות חיצוניות', async () => {
    const libraries = [...new Set(s.pages.flatMap((p) => p.static.libraries))];
    if (libraries.length) g.flag(C.EXTERNAL_LIBRARY, summarize(libraries.map((u) => decodeURIComponent(u.split('/').slice(-3).join('/')))));
  });

  await g.check('משקל התמונות', async () => {
    const root = site.submission.rootDir!;
    const sizeOf = (url: string) => {
      try {
        const u = new URL(url);
        if (u.origin !== s.origin) return 0;
        const file = resolveFile(site.files, u.pathname);
        return file ? fs.statSync(path.join(root, file)).size : 0;
      } catch {
        return 0;
      }
    };
    const MB = 1024 * 1024;
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const p of s.pages) {
      let total = 0;
      for (const img of p.static.images) {
        const size = sizeOf(img.url);
        total += size;
        if (seen.has(img.url)) continue;
        seen.add(img.url);
        const name = decodeURIComponent(new URL(img.url, s.origin).pathname.split('/').pop() ?? img.src);
        if (size > MB) problems.push(`${name} ${(size / MB).toFixed(1)}MB`);
        else if (size > 300 * 1024 && img.width > 0 && img.naturalWidth > 2.5 * img.width && img.naturalWidth > 1600) {
          problems.push(`${name} ${img.naturalWidth}px מוצגת ב-${Math.round(img.width)}px`);
        }
      }
      if (total > 5 * MB) problems.push(`${s.rel(p.path)}: ${(total / MB).toFixed(1)}MB תמונות בדף`);
    }
    if (problems.length) g.flag(C.HEAVY_IMAGES, summarize(problems, 3));
  });
}

// ---------------------------------------------------------------------------------------------
// Pages

async function sitePages(s: SiteView, g: Grader) {
  await g.check('דף גלריה', async () => {
    if (!s.gallery) g.flag(C.NO_GALLERY, s.galleryNote);
  });
  await g.check('דף צור קשר', async () => {
    if (!s.contact) g.flag(C.NO_CONTACT, s.contactNote);
  });
  await g.check('שני דפים אופציונליים', async () => {
    const n = s.optional.length;
    if (n < 2) g.flag(C.FEW_OPTIONAL_PAGES, n ? `נמצא דף אופציונלי אחד: ${s.rel(s.optional[0].path)}` : 'לא נמצאו דפים נוספים', { times: 2 - n });
  });

  await g.check('דפים עם תוכן', async () => {
    const thin = [s.home, ...s.optional].flatMap((p) => {
      const t = p.static;
      // Very little text, or little text and nothing else; a short landing page with a picture is fine (cgroup52).
      const little = t.mainText < 150 || (t.mainText < 300 && !t.mainImages && !t.forms.length && t.listItems < 3 && !t.tables);
      // A list of bare links (linked cards with descriptions are content, cgroup52's links page).
      const links = t.mainText >= 50 && t.mainLinkText / t.mainText >= 0.7 && t.mainLinkText / Math.max(1, t.mainLinks) < 40;
      return little || links ? [{ page: p, text: links ? 'כמעט רק קישורים' : `${t.mainText} תווים` }] : [];
    });
    if (thin.length) g.flag(C.THIN_PAGE, byPage(thin));
  });

  await g.check('מידע על חברי הקבוצה', async () => {
    const names = s.site.submission.studentNames ?? [];
    if (!names.length) return;
    const emails = s.site.submission.studentEmails ?? [];
    const mentions = memberMatcher(s.pages.map((p) => `${p.static.text} ${p.static.alts} ${p.static.title}`).join(' '));
    const missing = names.filter((n, i) => !mentions(n, emails[i]));
    if (missing.length === names.length) {
      g.flag(C.NO_TEAM_INFO, `לא נמצאו באתר השמות: ${names.join(', ')}`);
      g.review('לא נמצאו שמות חברי הקבוצה באתר (ייתכן שנכתבו באנגלית) – לבדוק ידנית');
    } else if (missing.length) g.flag(C.TEAM_PARTIAL, `לא נמצאו: ${missing.join(', ')}`);
  });

  await g.check('ניווט בין כל הדפים', async () => {
    const all = s.sitePages;
    if (all.length < 2) return;
    const incomplete = all.flatMap((p) => {
      const kinds = p.static.links.map((l) => s.classify(l.attr, l.href));
      const linked = new Set(kinds.flatMap((k) => (k.kind === 'page' ? [k.file] : [])));
      const broken = kinds.filter((k) => k.kind === 'missing' || k.kind === 'local').length;
      const missing = all.filter((o) => o !== p && !linked.has(o.path));
      // A broken link is reported on its own; it is probably the link to the page "missing" here.
      return missing.length > broken ? [{ page: p, text: `אין קישור ל-${summarize(missing.map((m) => s.rel(m.path)), 3)}` }] : [];
    });
    if (incomplete.length) g.flag(C.NAV_INCOMPLETE, byPage(incomplete, 3));
  });

  await g.check('קישורים שבורים', async () => {
    const broken = s.pages.flatMap((p) =>
      p.static.links.flatMap((l) => {
        const k = s.classify(l.attr, l.href);
        return k.kind === 'missing' ? [{ page: p, text: `"${k.attr}"` }] : k.kind === 'local' ? [{ page: p, text: `"${k.attr}" (נתיב מקומי במחשב שלכם)` }] : [];
      }),
    );
    if (broken.length) g.flag(C.BROKEN_LINKS, byPage(broken, 4));
  });

  await g.check('דפים ללא קישור אליהם', async () => {
    if (s.facts.orphans.length) g.flag(C.ORPHAN_PAGES, summarize(s.facts.orphans.map((f) => s.rel(f))));
  });
}

// ---------------------------------------------------------------------------------------------
// Gallery

async function galleryPage(s: SiteView, g: Grader) {
  const gallery = s.gallery;
  if (!gallery) return;
  const content = gallery.static.images.filter((i) => i.content);
  if (content.length && content.every((i) => /\.svg([?#]|$)/i.test(i.url))) {
    g.review(`כל תמונות הגלריה הן איורי SVG ולא תמונות – לבדוק אם הן תוכן מקורי של הקבוצה (הערה ${C.GENERIC_IMAGES.no})`);
  }
  const distinct = [...new Map(content.map((i) => [i.url, i])).values()];

  await g.check('יותר מ-4 תמונות', async () => {
    const n = distinct.length;
    if (n < 5) g.flag(C.GALLERY_FEW_IMAGES, `נמצאו ${n} תמונות בדף ${s.rel(gallery.path)}`, { times: 5 - n });
  });
  await g.check('כתוביות לתמונות', async () => {
    if (!distinct.length) return;
    const without = distinct.filter((i) => i.caption.trim().length < 2);
    if (without.length / distinct.length > 0.2) g.flag(C.GALLERY_NO_CAPTIONS, `${without.length} מתוך ${distinct.length} תמונות ללא כתובית`);
  });
  await g.check('תמונות בגודל אחיד', async () => {
    const w = gallery.widths[1920];
    if (!w) return;
    // A row: images whose tops line up (a masonry layout, with staggered tops, has no rows).
    const rows = new Map<number, number[]>();
    for (const img of w.images.filter((i) => i.content)) {
      const key = [...rows.keys()].find((top) => Math.abs(top - img.rect.top) <= 2) ?? img.rect.top;
      rows.set(key, [...(rows.get(key) ?? []), img.rect.height]);
    }
    const uneven = [...rows.values()].filter((hs) => hs.length >= 2 && Math.max(...hs) / Math.max(1, Math.min(...hs)) > 1.25);
    if (uneven.length) g.flag(C.GALLERY_UNEVEN, `ברוחב 1920px, גובה התמונות באותה שורה: ${summarize(uneven.map((hs) => hs.map((h) => `${Math.round(h)}px`).join('/')), 2)}`);
  });
}

// ---------------------------------------------------------------------------------------------
// Contact

async function contactPage(s: SiteView, g: Grader) {
  const contact = s.contact;
  if (!contact) return;
  const forms = contact.static.forms.filter((f) => !f.search);
  const form = [...forms].sort((a, b) => b.fields.length - a.fields.length)[0];

  await g.check('טופס יצירת קשר', async () => {
    if (!form || form.fields.length < 2) g.flag(C.CONTACT_NO_FORM, form ? `בטופס ${form.fields.length} שדות` : `אין form בדף ${s.rel(contact.path)}`);
  });
  await g.check('הטופס שלם (תוויות, סוגי שדות, כפתור שליחה)', async () => {
    if (!form || form.fields.length < 2) return;
    const problems = [
      ...form.fields.filter((f) => !f.labelled).map((f) => `${f.desc} ללא label`),
      ...form.fields.filter((f) => f.emailLike).map((f) => `${f.desc} מסוג ${f.type} במקום email`),
      ...(form.submit ? [] : ['אין כפתור שליחה']),
    ];
    if (problems.length) g.flag(C.FORM_INCOMPLETE, summarize(problems, 3));
  });
  await g.check('אמצעי פנייה לכל אחד מחברי הקבוצה', async () => {
    const size = s.site.submission.students?.length ?? 0;
    if (size < 2) return;
    // One means of the same kind per member: an email and a phone of the same person aren't two members' (cgroup53).
    const { emails, phones } = contact.static;
    const means = Math.max(emails.length, phones.length);
    // A form that lets the sender pick the member: addressed to a recipient, or its options name the members.
    // A list of subjects is not one, however long (cgroup51's "נושא הפנייה").
    const names = s.site.submission.studentNames ?? [];
    const chooser = forms.some((f) =>
      f.choosers.some((c) => {
        if (c.count < size) return false;
        if (RECIPIENT_ATTR.test(c.attrs) || RECIPIENT_LABEL.test(c.label)) return true;
        const mentions = memberMatcher(c.options);
        return names.filter((n, i) => mentions(n, s.site.submission.studentEmails?.[i])).length >= Math.min(2, names.length);
      }),
    );
    if (means < size && !chooser) {
      const found = [emails.length && `${emails.length} כתובות אימייל`, phones.length && `${phones.length} מספרי טלפון`].filter(Boolean).join(' ו-') || 'אין אימייל או טלפון';
      g.flag(C.CONTACT_PER_MEMBER, `בקבוצה ${size} חברים, בדף ${found} ואין בטופס בחירה של חבר הקבוצה`);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// HTML

async function html(s: SiteView, g: Grader) {
  const { site } = s;
  await g.check('קוד HTML תקני (html-validate)', async () => {
    const errors = await validateHtml(site.submission.rootDir!, s.pages.map((p) => p.path));
    if (!errors.length) return;
    const detail = `${errors.length} שגיאות: ${summarize(errors.map((e) => `${s.rel(e.file)}:${e.line} ${e.message}`), 3)}`;
    g.flag(errors.length >= 5 ? C.HTML_ERRORS_MANY : C.HTML_ERRORS_FEW, detail);
  });
  await g.check('שלד הדף (DOCTYPE, meta charset, title)', async () => {
    const missing = s.pages.flatMap((p) => {
      const m = [!p.static.doctype && 'DOCTYPE', !p.static.charset && 'meta charset', !p.static.title && 'title'].filter(Boolean);
      return m.length ? [{ page: p, text: m.join(', ') }] : [];
    });
    if (missing.length) g.flag(C.SKELETON, byPage(missing));
  });
  await g.check('תגית viewport', async () => {
    const without = s.pages.filter((p) => !/width\s*=\s*device-width/i.test(p.static.viewport ?? ''));
    if (without.length) g.flag(C.NO_VIEWPORT, pagesList(without));
  });
  await g.check('אלמנטים סמנטיים', async () => {
    const LANDMARKS = ['header', 'nav', 'main', 'footer'];
    const none = s.pages.filter((p) => !p.static.semantic.some((t) => LANDMARKS.includes(t)));
    if (none.length * 2 > s.pages.length) g.flag(C.NO_SEMANTIC, `ללא header/nav/main/footer: ${pagesList(none)}`);
  });
  await g.check('ריווח בעזרת <br> / &nbsp;', async () => {
    const runs = s.pages.flatMap((p) => {
      const parts = [p.static.brRuns && `${p.static.brRuns} רצפי <br>`, p.static.nbspRuns && `${p.static.nbspRuns} רצפי &nbsp;`].filter(Boolean);
      return parts.length ? [{ page: p, text: parts.join(', ') }] : [];
    });
    if (runs.length) g.flag(C.SPACING_WITH_BR, byPage(runs));
  });
  await g.check('קוד HTML מינימלי', async () => {
    // Empty elements only: a div around an image is often a layout item (cgroup60), not an unneeded tag.
    const items = s.pages.flatMap((p) => p.static.empty.map((e) => `${s.rel(p.path)}: ${e} ריק`));
    if (items.length >= 3) g.flag(C.UNNEEDED_TAGS, `${items.length} תגיות: ${summarize(items, 3)}`);
  });
  await g.check('alt לתמונות', async () => {
    const without = s.pages.flatMap((p) => p.static.images.filter((i) => i.alt === null).map((i) => ({ page: p, text: i.src })));
    if (without.length) g.flag(C.IMG_NO_ALT, byPage(without, 3));
  });
  await g.check('ללא עיצוב inline', async () => {
    const tags = s.pages.flatMap((p) => p.static.inline.map((t) => ({ page: p, text: t })));
    if (tags.length >= 4) g.flag(C.INLINE_MANY, `${tags.length} אלמנטים: ${byPage(tags, 3)}`);
    else if (tags.length) g.flag(C.INLINE_FEW, `${tags.length} אלמנטים: ${byPage(tags, 3)}`);
  });

  const hebrewPage = (p: Measured) => p.static.hebrew >= 50 && p.static.hebrew >= 0.5 * (p.static.hebrew + p.static.latin);
  // English text under Hebrew headings is quoted content (descriptions of English tools, cgroup52), not an English page.
  const englishPage = (p: Measured) =>
    p.static.latin >= 200 && p.static.hebrew < 0.2 * (p.static.hebrew + p.static.latin) && p.static.headingLatin >= p.static.headingHebrew;
  await g.check('כיוון מימין לשמאל באתר בעברית', async () => {
    const ltr = s.pages.filter((p) => hebrewPage(p) && p.static.direction !== 'rtl');
    if (ltr.length) g.flag(C.NO_RTL, pagesList(ltr));
  });
  await g.check('שפה אחידה בכל הדפים', async () => {
    const he = s.pages.filter(hebrewPage);
    const en = s.pages.filter(englishPage);
    if (he.length && en.length) g.flag(C.MIXED_LANGUAGE, `בעברית: ${pagesList(he, 2)}; באנגלית: ${pagesList(en, 2)}`);
  });
  await g.check('lang בתגית html', async () => {
    const without = s.pages.filter((p) => !p.static.lang.trim());
    if (without.length) g.flag(C.NO_LANG, pagesList(without));
  });
  await g.check('נתיבים עם / ולא \\', async () => {
    const paths = s.pages.flatMap((p) => [...p.static.links.map((l) => l.attr), ...p.static.images.map((i) => i.src), ...p.static.sheets.map((x) => x.attr)]);
    const backslash = [...new Set(paths.filter((x) => x.includes('\\') && !/^(file:|[a-z]:\\)/i.test(x.trim())))];
    if (backslash.length) g.flag(C.PATH_BACKSLASH, summarize(backslash));
  });
  await g.check('אותיות גדולות/קטנות בנתיבים', async () => {
    const mismatches = [
      ...new Set([
        ...site.caseMismatches.map((m) => `כתוב "${s.rel(m.requested)}" אך שם הקובץ "${s.rel(m.actual)}"`),
        ...s.linkCase.map((m) => `קישור ל-"${s.rel(m.written)}" אך שם הקובץ "${s.rel(m.actual)}"`),
      ]),
    ];
    if (mismatches.length) g.flag(C.PATH_CASE, summarize(mismatches, 3));
  });
  await g.check('הערות בקוד ה-HTML', async () => {
    if (!s.pages.some((p) => p.static.htmlComments > 0)) g.flag(C.NO_HTML_COMMENTS);
  });
}

// ---------------------------------------------------------------------------------------------
// CSS

async function css(s: SiteView, g: Grader) {
  const { site } = s;
  const root = site.submission.rootDir!;
  const cssFiles = s.ownCssFiles();

  await g.check('קובץ CSS חיצוני בכל דף', async () => {
    const without = s.pages.flatMap((p) => {
      const own = p.static.sheets.some((x) => x.rules > 0 && x.href.startsWith(s.origin));
      if (own || p.injectedCss) return [];
      return [{ page: p, text: p.static.styleTags ? 'העיצוב בתגית <style>' : 'לא מקושר קובץ CSS' }];
    });
    if (without.length) g.flag(C.NO_EXTERNAL_CSS, byPage(without));
  });
  await g.check('הקישור לקובץ ה-CSS תקין', async () => {
    const broken = s.pages.flatMap((p) => p.brokenCss.map((attr) => ({ page: p, text: `href="${attr}"${/^(file:|[a-z]:[\\/])/i.test(attr) ? ' (נתיב מקומי במחשב שלכם)' : ''}` })));
    if (broken.length) g.flag(C.CSS_LINK_BROKEN, byPage(broken, 3));
  });

  await g.check('עימוד בעזרת Grid / Flexbox', async () => {
    const without = s.pages.filter((p) => !p.static.flexGrid.length);
    if (without.length === s.pages.length) g.flag(C.NO_FLEX_GRID, 'אף דף אינו משתמש ב-display: flex / grid לעימוד');
    else if (without.length) g.flag(C.FLEX_GRID_PARTIAL, pagesList(without));
  });

  await g.check('בחירת צבעים (לא פחות מ-3, לא יותר מדי)', async () => {
    const { palette, families } = colorPalette(s.pages.flatMap((p) => p.static.colors));
    if (palette.length < 3) g.flag(C.FEW_COLORS, `${palette.length} צבעים: ${palette.join(', ')}`);
    if (families.length > 6) g.flag(C.TOO_MANY_COLORS, `${families.length} גוונים שונים: ${summarize(families, 8)}`);
  });
  await g.check('ניגודיות בין הטקסט לרקע', async () => {
    const low = s.pages.flatMap((p) => p.static.lowContrast.map((l) => ({ page: p, text: `"${l.text}" ${l.ratio}:1 (${l.fg} על ${l.bg})` })));
    if (low.length >= 3) g.flag(C.LOW_CONTRAST, `${low.length} טקסטים: ${byPage(low, 3)}`);
  });

  await g.check('פונט עקבי לכל האתר', async () => {
    const bodyFont = (p: Measured) => {
      const body = p.static.fonts.filter((f) => !f.heading);
      const chars = body.reduce((n, f) => n + f.chars, 0);
      if (chars < 100) return undefined;
      return [...body].sort((a, b) => b.chars - a.chars)[0]?.family;
    };
    const fonts = s.pages.map((p) => ({ page: p, font: bodyFont(p) })).filter((x): x is { page: Measured; font: string } => !!x.font);
    if (fonts.length && fonts.every((f) => f.font === f.page.static.initialFont) && !s.pages.some((p) => p.static.fontDeclared)) {
      return g.flag(C.NO_FONT, `הגופן: ${fonts[0].font}`);
    }
    const distinctBody = [...new Set(fonts.map((f) => f.font))];
    const totals = new Map<string, number>();
    for (const f of s.pages.flatMap((p) => p.static.fonts)) totals.set(f.family, (totals.get(f.family) ?? 0) + f.chars);
    const sum = [...totals.values()].reduce((a, b) => a + b, 0);
    const families = [...totals].filter(([, n]) => n >= 0.03 * sum).map(([f]) => f);
    if (distinctBody.length > 1) g.flag(C.INCONSISTENT_FONT, `גופן הטקסט בדפים: ${byPage(fonts.map((f) => ({ page: f.page, text: f.font })))}`);
    else if (families.length > 3) g.flag(C.INCONSISTENT_FONT, `${families.length} גופנים: ${families.join(', ')}`);
  });

  await g.check('hover מעל קישורים וכפתורים', async () => {
    const tested = s.pages.flatMap((p) => p.hover?.tested ?? []);
    if (!tested.length) return;
    const kinds = (['link', 'button'] as const).filter((k) => tested.some((t) => t.kind === k));
    const withHover = kinds.filter((k) => tested.some((t) => t.kind === k && t.changed.length));
    const name = { link: 'קישורי התפריט', button: 'כפתורים' };
    if (!withHover.length) g.flag(C.NO_HOVER, `נבדקו: ${summarize(tested.map((t) => t.label || t.kind), 4)}`);
    else if (withHover.length < kinds.length) {
      const without = kinds.filter((k) => !withHover.includes(k));
      g.flag(C.HOVER_PARTIAL, `ללא hover: ${without.map((k) => name[k]).join(', ')} (${summarize(tested.filter((t) => without.includes(t.kind as 'link')).map((t) => t.label), 3)})`);
    }
  });

  // Every rule of the student's CSS, once (a rule is used if it matches on any page).
  const rules = new Map<string, { selector: string; sheet: string; media: string; decls: string; important: number; used: boolean }>();
  for (const p of s.pages) {
    for (const r of p.cssom.rules) {
      const known = rules.get(r.key);
      if (known) known.used ||= r.used;
      else rules.set(r.key, { ...r });
    }
  }
  const all = [...rules.values()];

  await g.check('כללי CSS מיותרים', async () => {
    const js = site.files.filter((f) => /\.m?js$/i.test(f)).map((f) => readText(path.join(root, f))).join('\n');
    const inlineJs = s.pages.some((p) => p.static.ownScripts > 0);
    const byJs = (selector: string) => (inlineJs || js) && (selector.match(/[.#][\w-]+/g) ?? []).some((name) => js.includes(name.slice(1)) || inlineJs);
    const unused = all.filter((r) => !r.used && !byJs(r.selector));
    if (unused.length >= 5 && unused.length >= 0.15 * all.length) {
      g.flag(C.UNUSED_CSS, `${unused.length} מתוך ${all.length} כללים: ${summarize(unused.map((r) => r.selector), 4)}`);
    }
  });

  await g.check('ארגון CSS יעיל', async () => {
    const problems: string[] = [];
    const groups = <K>(key: (r: (typeof all)[number]) => K) => {
      const m = new Map<K, typeof all>();
      for (const r of all) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
      return [...m.values()];
    };
    const repeated = groups((r) => `${r.sheet}|${r.media}|${r.selector}`).filter((list) => list.length >= 2);
    if (repeated.length >= 3) problems.push(`סלקטורים שמוגדרים כמה פעמים: ${summarize(repeated.map((l) => l[0].selector), 3)}`);
    const sameBlock = groups((r) => `${r.sheet}|${r.media}|${r.decls}`).filter(
      (list) => list.length >= 2 && (list[0].decls.match(/;/g) ?? []).length >= 3 && new Set(list.map((r) => r.selector)).size >= 2,
    );
    if (sameBlock.length >= 2) problems.push(`הגדרות זהות שלא אוחדו: ${summarize(sameBlock.map((l) => l.map((r) => r.selector).join(' / ')), 2)}`);
    const important = all.reduce((n, r) => n + r.important, 0);
    if (important >= 5) problems.push(`${important} פעמים !important`);
    const sheets = groups((r) => r.sheet).filter((l) => l.length >= 10);
    for (let i = 0; i < sheets.length; i++) {
      for (let j = i + 1; j < sheets.length; j++) {
        const a = new Set(sheets[i].map((r) => `${r.media}|${r.selector}|${r.decls}`));
        const common = sheets[j].filter((r) => a.has(`${r.media}|${r.selector}|${r.decls}`)).length;
        if (common >= 0.5 * Math.min(a.size, sheets[j].length)) problems.push(`אותם כללים הועתקו ל-${sheets[i][0].sheet} ול-${sheets[j][0].sheet}`);
      }
    }
    const styleTags = s.pages.filter((p) => p.static.styleTags && p.static.sheets.some((x) => x.rules > 0));
    if (styleTags.length) problems.push(`תגית <style> בדפים: ${pagesList(styleTags, 3)}`);
    if (problems.length) g.flag(C.CSS_NOT_EFFICIENT, problems.join('; '));
  });

  await g.check('שמות מחלקות עם משמעות', async () => {
    if (g.has(C.EXTERNAL_LIBRARY)) return; // a library's class names aren't the student's
    const classes = [...new Set(s.pages.flatMap((p) => p.static.classes))];
    const meaningless = classes.filter(
      (c) =>
        /^[a-z]$/i.test(c) ||
        (/^[a-z]{1,2}\d+$/i.test(c) && !/^h[1-6]$/i.test(c)) ||
        /^(div|class|style|box|item|span|section|part|elem|element|container|text|img|pic|image|row|col)[-_]?\d+$/i.test(c) ||
        /^(test|temp|tmp|abc|aaa|xxx|xyz|asdf|stam|bla|blabla|foo|bar|qwe|qwerty)\d*$/i.test(c),
    );
    if (meaningless.length >= 3) g.flag(C.MEANINGLESS_CLASSES, summarize(meaningless, 6));
  });

  await g.check('הערות בקוד ה-CSS', async () => {
    if (!cssFiles.length) return;
    const comments = cssFiles.reduce((n, f) => n + cssComments(readText(path.join(root, f))), 0);
    const ruleCount = all.length;
    if (comments === 0) g.flag(C.NO_CSS_COMMENTS, `${summarize(cssFiles.map((f) => s.rel(f)))}: ${ruleCount} כללים ללא הערות`);
    else if (ruleCount >= 20 && comments * 20 < ruleCount) g.flag(C.FEW_CSS_COMMENTS, `${comments} הערות ל-${ruleCount} כללים`);
  });

  await g.check('טקסט ללא ג\'יבריש (קידוד)', async () => {
    const found = [
      ...s.pages.flatMap((p) => p.static.mojibake.map((m) => ({ page: p, text: m }))),
      ...cssFiles.flatMap((f) => {
        const m = mojibakeIn(readText(path.join(root, f)));
        return m ? [{ page: s.rel(f), text: m }] : [];
      }),
    ];
    if (found.length) g.flag(C.GIBBERISH, byPage(found, 3));
  });

  await g.check('אינדנטציה מסודרת', async () => {
    const scores = [
      ...s.pages.map((p) => htmlIndent(p.path, readText(path.join(root, p.path)))),
      ...cssFiles.map((f) => cssIndent(f, readText(path.join(root, f)))),
    ];
    const bad = scores.filter((x) => x.minified || x.score < 0.75);
    if (bad.length) g.flag(C.BAD_INDENT, summarize(bad.map((x) => `${s.rel(x.file)}: ${x.minified ? 'קוד בשורה אחת' : `${Math.round(x.score * 100)}% מהשורות מוזחות לפי הקינון`}`), 3));
  });
}

/**
 * The site's palette: colors clustered by how different they look (CIE Lab ΔE ≤ 12, so white and
 * off-white are one color but dark green and dark gray are two), keeping those used by at least two
 * elements or covering at least 0.5% of the weight; and the chromatic ones grouped into hue families.
 */
export function colorPalette(colors: { rgba: [number, number, number, number]; weight: number }[]) {
  const flat = (c: [number, number, number, number]): RGBA => {
    const a = c[3];
    const mix = (v: number) => Math.round(v * a + 255 * (1 - a));
    return { r: mix(c[0]), g: mix(c[1]), b: mix(c[2]), a: 1 };
  };
  const total = colors.reduce((n, c) => n + c.weight, 0) || 1;
  const clusters: { color: RGBA; lab: number[]; weight: number; count: number }[] = [];
  for (const c of [...colors].sort((a, b) => b.weight - a.weight)) {
    if (c.rgba[3] < 0.1) continue;
    const color = flat(c.rgba);
    const lab = toLab(color);
    const near = clusters.find((k) => Math.hypot(k.lab[0] - lab[0], k.lab[1] - lab[1], k.lab[2] - lab[2]) <= 12);
    if (near) {
      near.weight += c.weight;
      near.count++;
    } else clusters.push({ color, lab, weight: c.weight, count: 1 });
  }
  const used = clusters.filter((k) => k.count >= 2 || k.weight >= 0.005 * total);
  const hex = (c: RGBA) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const families: { hue: number; color: RGBA }[] = [];
  for (const k of used) {
    const { h, s, l } = toHsl(k.color);
    if (s < 25 || l < 15 || l > 90) continue;
    if (!families.some((f) => Math.min(Math.abs(f.hue - h), 360 - Math.abs(f.hue - h)) <= 30)) families.push({ hue: h, color: k.color });
  }
  return { palette: used.map((k) => hex(k.color)), families: families.map((f) => hex(f.color)) };
}

/** sRGB → CIE L*a*b* (D65). */
function toLab({ r, g, b }: RGBA): number[] {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const xyz = [(0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, 0.2126 * R + 0.7152 * G + 0.0722 * B, (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = xyz.map(f);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

// ---------------------------------------------------------------------------------------------
// Responsive design

async function responsive(s: SiteView, g: Grader) {
  const eachWidth = <T>(fn: (p: Measured, width: Width) => T[]) => s.pages.flatMap((p) => WIDTHS.flatMap((w) => (p.widths[w] ? fn(p, w) : [])));

  await g.check('media queries', async () => {
    if (!s.pages.some((p) => p.cssom.mediaWidth.length)) g.flag(C.NO_MEDIA_QUERIES);
  });
  await g.check('ללא גלילה אופקית', async () => {
    const wide = eachWidth((p, w) => {
      const f = p.widths[w]!;
      const others = f.overflowers.filter((o) => o.cause === 'other');
      const why = others.length ? ` (${summarize(others.map((o) => o.desc), 2)})` : '';
      return f.scroll > 1 && (others.length || !f.overflowers.length) ? [{ page: p, text: `ברוחב ${w}px הדף רחב ב-${f.scroll}px${why}` }] : [];
    });
    if (wide.length) g.flag(C.HORIZONTAL_SCROLL, byPage(wide, 3));
  });
  await g.check('עימוד מותאם למובייל (375px)', async () => {
    const cramped = s.pages.flatMap((p) => (p.widths[PHONE]?.cramped ?? []).map((c) => ({ page: p, text: c })));
    const galleryRow = s.gallery?.widths[PHONE];
    if (galleryRow) {
      const rects = galleryRow.images.filter((i) => i.content).map((i) => i.rect);
      const tight = lines(rects).filter((l) => l.length >= 3 && l.every((i) => rects[i].width < 100));
      if (tight.length) cramped.push({ page: s.gallery!, text: `${tight[0].length} תמונות בשורה, כל אחת צרה מ-100px` });
    }
    if (cramped.length) g.flag(C.MOBILE_NOT_ADAPTED, byPage(cramped, 3));
  });
  await g.check('התפריט נגיש בטלפון', async () => {
    const hidden = s.pages.filter((p) => {
      const f = p.widths[PHONE];
      return f && f.navTotal >= 2 && f.navVisible === 0 && !f.navOpenable;
    });
    if (hidden.length) g.flag(C.NAV_HIDDEN_MOBILE, `ברוחב ${PHONE}px: ${pagesList(hidden)}`);
  });
  await g.check('טקסט קריא בכל גדלי המסך', async () => {
    const small = eachWidth((p, w) => {
      const f = p.widths[w]!;
      return f.chars >= 100 && f.smallChars / f.chars > 0.15
        ? [{ page: p, text: `ברוחב ${w}px ${Math.round((100 * f.smallChars) / f.chars)}% מהטקסט קטן מ-12px (${f.smallExamples.slice(0, 2).join(', ')})` }]
        : [];
    });
    if (small.length) g.flag(C.SMALL_TEXT, byPage(small, 3));
  });
  await g.check('טקסט שמוסתר על ידי אלמנטים אחרים', async () => {
    const hidden = eachWidth((p, w) => p.widths[w]!.hidden.map((h) => ({ page: p, text: `ברוחב ${w}px "${h.text}" מתחת ל-${h.by}` })));
    if (hidden.length) g.flag(C.TEXT_HIDDEN, byPage(hidden, 3));
  });
  await g.check('טקסט בתוך גבולות האלמנט', async () => {
    const over = eachWidth((p, w) => p.widths[w]!.boxOverflow.map((b) => ({ page: p, text: `ברוחב ${w}px "${b.label}" חורג ב-${b.px}px` })));
    if (over.length) g.flag(C.CONTENT_OVERFLOW, byPage(over, 3));
  });
  await g.check('תמונות רספונסיביות', async () => {
    const wide = s.pages.flatMap((p) =>
      [PHONE, TABLET].flatMap((w) => {
        const f = p.widths[w];
        if (!f) return [];
        const imgs = f.images.filter((i) => i.overflow > 2).map((i) => `${i.src} (${Math.round(i.width)}px)`);
        const scrollByImages = f.scroll > 1 && f.overflowers.length > 0 && f.overflowers.every((o) => o.cause === 'img');
        return imgs.length || scrollByImages ? [{ page: p, text: `ברוחב ${w}px: ${summarize(imgs, 2) || 'תמונות רחבות מהמסך'}` }] : [];
      }),
    );
    if (wide.length) g.flag(C.IMG_NOT_RESPONSIVE, byPage(wide, 3));
  });
}

// ---------------------------------------------------------------------------------------------
// Images

async function images(s: SiteView, g: Grader) {
  const failed = new Set(s.site.failedRequests.map((r) => r.url));
  await g.check('כל התמונות מוצגות', async () => {
    const isSvg = (url: string) => /\.svg([?#]|$)/i.test(url);
    const broken = new Map<string, string>();
    for (const p of s.pages) {
      for (const i of p.static.images) {
        if (i.src.trim() === '' || failed.has(i.url) || !(i.loaded || isSvg(i.url))) {
          broken.set(i.url || `${p.path}:${i.src}`, `${s.rel(p.path)}: ${i.src.trim() === '' ? '(src ריק)' : /^(file:|[a-z]:[\\/])/i.test(i.src) ? `${i.src} (נתיב מקומי במחשב שלכם)` : i.src}`);
        }
      }
    }
    // Background images in the CSS that don't load.
    const imgUrls = new Set(s.pages.flatMap((p) => p.static.images.map((i) => i.url)));
    for (const r of s.site.failedRequests) {
      if (r.resourceType === 'image' && !imgUrls.has(r.url) && r.url.startsWith(s.origin) && !/favicon\.ico$/i.test(r.url)) {
        broken.set(r.url, `${decodeURIComponent(new URL(r.url).pathname)} (תמונת רקע ב-CSS)`);
      }
    }
    const list = [...broken.values()];
    if (list.length === 1) g.flag(C.IMG_BROKEN_ONE, list[0]);
    else if (list.length > 1) g.flag(C.IMG_BROKEN_MANY, `${list.length} תמונות: ${summarize(list, 3)}`);
  });
  await g.check('התמונות אינן מעוותות', async () => {
    const stretched = new Map<string, string>();
    for (const p of s.pages) {
      for (const w of WIDTHS) {
        for (const i of p.widths[w]?.images ?? []) {
          if (!stretched.has(i.src) && isStretched(i)) {
            stretched.set(i.src, `${s.rel(p.path)}: ${i.src} ברוחב ${w}px (${Math.round(i.width)}×${Math.round(i.height)} במקום יחס ${i.naturalWidth}×${i.naturalHeight})`);
          }
        }
      }
    }
    if (stretched.size) g.flag(C.IMG_STRETCHED, summarize([...stretched.values()], 3));
  });
}

// ---------------------------------------------------------------------------------------------
// Extras

async function extras(s: SiteView, g: Grader) {
  await g.check('תוספות מעבר לדרישות הבסיס', async () => {
    const found = [
      s.pages.some((p) => p.static.animations.some((a) => p.cssom.keyframes.includes(a))) && 'אנימציות CSS',
      s.pages.some((p) => p.static.transitions > 0) && 'transition',
      s.pages.some((p) => p.cssom.hoverTransforms.length) && 'transform ב-hover',
      s.pages.some((p) => p.cssom.interactive.length) && 'רכיבים אינטראקטיביים ב-CSS',
      s.pages.some((p) => p.static.details > 0) && 'details/summary',
      s.pages.some((p) => p.cssom.colorScheme) && 'מצב כהה/בהיר',
      s.pages.some((p) => p.static.ownScripts > 0) && 'JavaScript',
    ].filter(Boolean);
    if (!found.length) g.flag(C.NO_EXTRAS);
  });
}

// ---------------------------------------------------------------------------------------------

/** Indexes of `rects` grouped into visual rows (a box starting below the current row's shortest box starts a new row). */
function lines(rects: Rect[]): number[][] {
  const order = rects.map((_, i) => i).sort((a, b) => rects[a].top - rects[b].top || rects[a].left - rects[b].left);
  const out: number[][] = [];
  let bottom = -Infinity;
  for (const i of order) {
    const r = rects[i];
    if (out.length && r.top < bottom - 2) {
      out[out.length - 1].push(i);
      bottom = Math.min(bottom, r.bottom);
    } else {
      out.push([i]);
      bottom = r.bottom;
    }
  }
  return out;
}
