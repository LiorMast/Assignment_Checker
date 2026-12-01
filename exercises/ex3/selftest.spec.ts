import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { readDocx, writeDocx } from '../../grader/docx';
import { expect, openSite, test } from '../../grader/fixtures';
import { Grader } from '../../grader/grader';
import { checkHoneypot, findHoneypot, patternOf, plantToken, type Honeypot } from '../../grader/honeypot';
import { classifyLinks } from '../../grader/mail-parse';
import { gradeOf } from '../../grader/output';
import { ROOT } from '../../grader/paths';
import { findEntryHtml } from '../../grader/prepare';
import { checkProtocol } from '../../grader/protocol';
import type { PROTOCOL_C } from '../../grader/protocol-comments';
import type { StudentResult, Submission } from '../../grader/types';
import { gradeEx3 } from './checks';
import { C } from './comments';
import { HONEYPOT } from './honeypot';
import { aiWroteCode, missingSections, README_FILE, readReadme, saysNoTemplate } from './readme';

/**
 * Grades the reference solution (exercise 3/ex3Solution, a five-page site written from the
 * exercise document) and mutated copies of it, and asserts the exact set of comments: the grader
 * must not be too strict (the solution gets 100) and each check must catch what it is meant to
 * catch without cascading into other comments. The network is blocked.
 * The honeypot cases are generated from exercises/ex3/honeypot.ts, so a new trap is tested as is.
 */

type Edit = [from: string | RegExp, to: string]; // strings are replaced everywhere
type Key = keyof typeof C | keyof typeof PROTOCOL_C;

interface Case {
  name: string;
  /** Edits per file, relative to the site root; '*.html' edits every page (pages without the text are skipped). */
  edits?: Record<string, Edit[]>;
  /** Runs after the edits, e.g. to add, move or delete files. */
  setup?: (dir: string) => void;
  expected: Key[];
  grade?: number;
  /** The case is expected to ask for manual review. */
  review?: boolean;
  submission?: Partial<Submission>;
  /** Start from another folder instead of the reference solution. */
  from?: string;
  /** Text the detail of each listed comment must contain. */
  detail?: Partial<Record<Key, string>>;
}

const SOLUTION = path.join(ROOT, 'exercise 3', 'ex3Solution');
const EX2_SOLUTION = path.join(ROOT, 'exercise 2', 'ex2Solution');
const PAGES = ['index.html', 'pages/gallery.html', 'pages/contact.html', 'pages/trails.html', 'pages/recommendations.html'];
const STUDENTS = { students: ['000000018', '000000026'], studentNames: ['נועה לוי', 'איתי כהן'] };
const CSS = 'css/style.css';
const appendCss = (rule: string): Edit => [/$/, `\n${rule}\n`];
// The contact page's member select (with its label), and the members' email lines.
const MEMBER_SELECT = /<label for="member">[\s\S]*?<\/select>/;
const NOA_EMAIL = '<p><a href="mailto:noa.levi@example.com">noa.levi@example.com</a></p>';
const ITAY_EMAIL_GONE: Edit = ['<p><a href="mailto:itay.cohen@example.com">itay.cohen@example.com</a></p>', '<p>אפשר לפנות דרך הטופס</p>'];
/** The rules inside the phone media query (max-width: 480px). */
const PHONE_CSS = '/* Phones (up to 480px): one column, a smaller header */\n@media (max-width: 480px) {';
const navItem = (href: string) => new RegExp(`\\s*<li><a href="[^"]*${href}"[^>]*>[^<]*</a></li>`);

const README_TEXT = [
  'תיאור הפרויקט: אתר תדמיתי שמציג את התחביב המשותף שלנו – טיולים רגליים בשבילי ישראל.',
  'סקירת דפים: דף הבית, גלריה, צור קשר, המסלולים שלנו והמלצות.',
  'טכנולוגיות בשימוש: HTML5, CSS3, Flexbox ו-CSS Grid, media queries.',
  'תכונות נוספות שיושמו: אנימציית CSS ומעברים ב-hover.',
];
const TEMPLATE = { text: 'הטמפלייט שהורדנו', url: 'https://www.w3schools.com/css/css_templates.asp' };

const cases: Case[] = [
  { name: 'reference solution', expected: [], grade: 100 },

  // AI honeypot: one case per token of this year's trap (exercises/ex3/honeypot.ts).
  ...HONEYPOT.tokens.map(
    (token): Case => ({
      name: `AI honeypot planted as ${token.plant}: ${token.text}`,
      setup: (dir) => plantToken(dir, 'index.html', token),
      expected: ['AI_HONEYPOT'],
      grade: 0,
      review: true,
      detail: { AI_HONEYPOT: token.label },
    }),
  ),
  {
    // The exercise document zipped with the site holds the tokens too: it is the instructions, not a hit.
    name: "the exercise's own docx in the zip is not a honeypot hit",
    setup: (dir) => fs.copyFileSync(path.join(ROOT, 'exercise 3', 'ex3.docx'), path.join(dir, 'ex3.docx')),
    expected: [],
  },

  // README.docx
  { name: 'no README', setup: (dir) => fs.rmSync(path.join(dir, 'README.docx')), expected: ['NO_README'], grade: 92 },
  { name: 'README without the template link', setup: (dir) => writeDocx(path.join(dir, 'README.docx'), README_TEXT), expected: ['NO_TEMPLATE_LINK'], grade: 94 },
  {
    name: 'README that says no template was used',
    // No template, no link to give; not a review either (6 of the first 9 groups said so).
    setup: (dir) => writeDocx(path.join(dir, 'README.docx'), [...README_TEXT, 'לא השתמשנו בטמפלייט – כתבנו את האתר בעצמנו.']),
    expected: [],
  },
  {
    name: 'README with only a description and the link',
    setup: (dir) => writeDocx(path.join(dir, 'README.docx'), [README_TEXT[0]], [TEMPLATE]),
    expected: ['README_INCOMPLETE'],
    grade: 97,
  },
  {
    name: 'README.md instead of README.docx',
    setup: (dir) => {
      fs.rmSync(path.join(dir, 'README.docx'));
      fs.writeFileSync(path.join(dir, 'README.md'), [...README_TEXT, `${TEMPLATE.text}: ${TEMPLATE.url}`].join('\n\n'));
    },
    expected: ['README_FORMAT'],
    grade: 99,
  },

  // Pages
  {
    name: 'gallery page removed',
    edits: { '*.html': [[navItem('gallery.html'), ''], ['href="pages/gallery.html">לגלריה', 'href="pages/trails.html">למסלולים']] },
    setup: (dir) => fs.rmSync(path.join(dir, 'pages/gallery.html')),
    expected: ['NO_GALLERY'],
    grade: 93,
  },
  {
    name: 'one optional page',
    edits: { '*.html': [[navItem('recommendations.html'), '']] },
    setup: (dir) => fs.rmSync(path.join(dir, 'pages/recommendations.html')),
    expected: ['FEW_OPTIONAL_PAGES'],
    grade: 95,
  },
  {
    name: 'a page with almost nothing on it',
    edits: { 'pages/recommendations.html': [[/<!-- Recommendations[\s\S]*?<\/section>/, '<p><a href="trails.html">למסלולים שלנו</a></p>']] },
    expected: ['THIN_PAGE'],
  },
  {
    name: 'a page without a link to another page',
    edits: { 'pages/trails.html': [[navItem('recommendations.html'), '']] },
    expected: ['NAV_INCOMPLETE'],
    grade: 97,
  },
  { name: 'a broken internal link', edits: { 'pages/trails.html': [['href="contact.html"', 'href="contakt.html"']] }, expected: ['BROKEN_LINKS'], grade: 97 },
  {
    name: "a link to the student's own computer",
    edits: { 'index.html': [['href="pages/trails.html"', 'href="file:///C:/Users/noa/site/pages/trails.html"']] },
    expected: ['BROKEN_LINKS'],
    detail: { BROKEN_LINKS: 'נתיב מקומי' },
  },
  {
    name: 'a page no link reaches',
    setup: (dir) => fs.copyFileSync(path.join(dir, 'pages/trails.html'), path.join(dir, 'pages/trails-draft.html')),
    expected: ['ORPHAN_PAGES'],
    grade: 100,
  },
  {
    name: "the members' names are not in the site",
    submission: { studentNames: ['דנה שמיר', 'יוסי ברק'] },
    expected: ['NO_TEAM_INFO'],
    grade: 94,
    review: true,
  },
  { name: "one member's name is not in the site", submission: { studentNames: ['נועה לוי', 'יוסי ברק'] }, expected: ['TEAM_PARTIAL'], grade: 100 },

  // Gallery
  {
    name: 'gallery with four images',
    edits: { 'pages/gallery.html': [[/\s*<figure class="gallery-item">\s*<img src="..\/images\/gallery-(desert-night|jerusalem-hills)[\s\S]*?<\/figure>/g, '']] },
    expected: ['GALLERY_FEW_IMAGES'],
    grade: 99,
  },
  { name: 'gallery without captions', edits: { 'pages/gallery.html': [[/\s*<figcaption>[^<]*<\/figcaption>/g, '']] }, expected: ['GALLERY_NO_CAPTIONS'], grade: 98 },
  {
    name: 'gallery images stretched to 4:3',
    edits: { [CSS]: [['    aspect-ratio: 4 / 3;\n    object-fit: cover;', '    aspect-ratio: 4 / 3;']] },
    expected: ['IMG_STRETCHED'],
    grade: 98,
  },
  {
    name: 'gallery images of different heights in a row',
    edits: { [CSS]: [['    aspect-ratio: 4 / 3;\n    object-fit: cover;\n', '']] },
    expected: ['GALLERY_UNEVEN'],
    grade: 99,
  },

  // Contact
  { name: 'contact page without a form', edits: { 'pages/contact.html': [[/<!-- Contact form -->\s*<form[\s\S]*?<\/form>/, '']] }, expected: ['CONTACT_NO_FORM'], grade: 95 },
  { name: 'email field of type text', edits: { 'pages/contact.html': [['type="email"', 'type="text"']] }, expected: ['FORM_INCOMPLETE'], grade: 99 },
  {
    name: 'form fields without labels',
    edits: { 'pages/contact.html': [[/\s*<label for="(full-name|email)">[^<]*<\/label>/g, '']] },
    expected: ['FORM_INCOMPLETE'],
  },
  {
    name: 'one email for the whole group',
    edits: {
      'pages/contact.html': [
        [/\s*<label for="member">[\s\S]*?<\/select>/, ''],
        ['<p><a href="mailto:itay.cohen@example.com">itay.cohen@example.com</a></p>', '<p>ניתן לפנות דרך נועה</p>'],
      ],
    },
    expected: ['CONTACT_PER_MEMBER'],
    grade: 97,
  },
  {
    name: 'a group of three with two contacts',
    submission: { students: ['000000018', '000000026', '000000034'] },
    expected: ['CONTACT_PER_MEMBER'],
  },

  // Files
  {
    name: 'images in the root folder',
    edits: { 'index.html': [['src="images/', 'src="']], '*.html': [['src="../images/', 'src="../']] },
    setup: (dir) => {
      for (const f of fs.readdirSync(path.join(dir, 'images'))) fs.renameSync(path.join(dir, 'images', f), path.join(dir, f));
    },
    expected: ['FILE_STRUCTURE'],
    grade: 98,
  },
  {
    name: 'every page in the root folder',
    edits: { 'index.html': [['href="pages/', 'href="']], '*.html': [['href="../index.html"', 'href="index.html"'], ['href="../css/', 'href="css/'], ['src="../images/', 'src="images/']] },
    setup: (dir) => {
      for (const f of fs.readdirSync(path.join(dir, 'pages'))) fs.renameSync(path.join(dir, 'pages', f), path.join(dir, f));
    },
    expected: ['PAGES_NOT_IN_FOLDER'],
    grade: 99,
  },
  {
    name: 'a page named page1.html',
    edits: { '*.html': [['trails.html', 'page1.html']] },
    setup: (dir) => fs.renameSync(path.join(dir, 'pages/trails.html'), path.join(dir, 'pages/page1.html')),
    expected: ['FILE_NAMES'],
    grade: 99,
  },
  {
    name: 'a library linked (jQuery)',
    edits: { '*.html': [['</head>', '    <script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>\n</head>']] },
    expected: ['EXTERNAL_LIBRARY'],
    grade: 95,
  },
  {
    // Bytes after a PNG's IEND chunk are ignored by browsers: the image still shows, but weighs 1.5MB.
    name: 'a 1.5MB image',
    setup: (dir) => fs.appendFileSync(path.join(dir, 'images/gallery-dead-sea.png'), Buffer.alloc(1.5 * 1024 * 1024, 7)),
    expected: ['HEAVY_IMAGES'],
    grade: 98,
  },

  // HTML
  {
    name: 'a duplicate id',
    edits: { 'pages/contact.html': [['<section>\n                <h2>פרטי קשר</h2>', '<section id="email">\n                <h2>פרטי קשר</h2>']] },
    expected: ['HTML_ERRORS_FEW'],
    grade: 99,
  },
  { name: 'unclosed <main> on every page', edits: { '*.html': [['    </main>\n', '']] }, expected: ['HTML_ERRORS_MANY'], grade: 97 },
  {
    name: 'no viewport meta',
    edits: { '*.html': [[/\s*<meta name="viewport"[^>]*>/, '']] },
    expected: ['NO_VIEWPORT'],
    grade: 98,
  },
  {
    name: 'divs instead of semantic elements',
    edits: {
      '*.html': [
        [/<(\/?)(header|nav|main|footer)\b/g, '<$1div'],
        [/<div class="main-nav" aria-label="[^"]*">/, '<div class="main-nav">'],
      ],
      [CSS]: [['main {\n', '.site-header ~ div {\n']], // both rules: the base one and the phone one
    },
    expected: ['NO_SEMANTIC'],
    grade: 98,
  },
  { name: 'spacing with <br>', edits: { 'index.html': [['</p>\n                <a class="btn"', '</p>\n                <br><br>\n                <a class="btn"']] }, expected: ['SPACING_WITH_BR'], grade: 99 },
  {
    name: 'empty elements',
    edits: { 'index.html': [['<!-- The team members -->', '<div></div>\n        <p></p>\n        <span></span>\n        <!-- The team members -->']] },
    expected: ['UNNEEDED_TAGS'],
    grade: 99,
  },
  { name: 'an image without alt', edits: { 'pages/gallery.html': [[' alt="חוף ים המלח"', '']] }, expected: ['IMG_NO_ALT'], grade: 99 },
  { name: 'a few inline styles', edits: { 'index.html': [['<h1>', '<h1 style="margin-top: 0">']] }, expected: ['INLINE_FEW'], grade: 99 },
  { name: 'no dir="rtl"', edits: { '*.html': [[' dir="rtl"', '']] }, expected: ['NO_RTL'], grade: 95 },
  { name: 'one page in English', setup: (dir) => fs.writeFileSync(path.join(dir, 'pages/recommendations.html'), englishPage()), expected: ['MIXED_LANGUAGE'], grade: 98 },
  { name: 'no lang on html', edits: { '*.html': [[' lang="he"', '']] }, expected: ['NO_LANG'], grade: 100 },
  { name: 'no HTML comments', edits: { '*.html': [[/\s*<!--[\s\S]*?-->/g, '']] }, expected: ['NO_HTML_COMMENTS'], grade: 99 },
  {
    name: 'a page without indentation',
    setup: (dir) => edit(path.join(dir, 'index.html'), [[/^[ \t]+/gm, '']]),
    expected: ['BAD_INDENT'],
    grade: 98,
  },

  // CSS
  {
    name: 'a page without the stylesheet',
    edits: { 'pages/recommendations.html': [[/\s*<link rel="stylesheet"[^>]*>/, '']] },
    expected: ['NO_EXTERNAL_CSS', 'FLEX_GRID_PARTIAL', 'INCONSISTENT_FONT'],
  },
  {
    name: "a stylesheet link to the student's own computer (design still graded)",
    edits: { 'pages/trails.html': [['href="../css/style.css"', 'href="C:/Users/noa/site/css/style.css"']] },
    expected: ['CSS_LINK_BROKEN'],
    grade: 98,
  },
  {
    name: 'no flexbox or grid anywhere',
    edits: { [CSS]: [[/display: (flex|grid);/g, 'display: block;']] },
    expected: ['NO_FLEX_GRID'],
    grade: 90,
  },
  {
    name: 'one page without flexbox or grid',
    edits: { 'pages/recommendations.html': [['class="site-header"', 'class="plain-header"'], ['class="main-nav"', 'class="plain-nav"'], ['<section class="card-grid">', '<section class="quotes">']] },
    expected: ['FLEX_GRID_PARTIAL'],
    grade: 97,
  },
  {
    name: 'black and white only',
    edits: { [CSS]: [[/--color-(dark|primary|accent|text): #[0-9a-f]{6};/g, '--color-$1: #000000;'], [/--color-(background|surface): #[0-9a-f]{6};/g, '--color-$1: #ffffff;']] },
    expected: ['FEW_COLORS'],
    grade: 98,
  },
  {
    name: 'too many colors',
    edits: {
      [CSS]: [
        appendCss(
          'h1 { color: #c2185b; }\nh2 { color: #2471a3; }\nh3 { color: #7d3c98; }\n.card { border-top: 4px solid #d4ac0d; }\n.site-footer { background-color: #556b2f; }',
        ),
      ],
    },
    expected: ['TOO_MANY_COLORS'],
    grade: 99,
  },
  { name: 'light gray text', edits: { [CSS]: [['--color-text: #2d3436;', '--color-text: #c8c8c8;']] }, expected: ['LOW_CONTRAST'], grade: 98 },
  {
    name: 'another font on one page',
    edits: { 'pages/trails.html': [['<body>', '<body class="serif-page">']], [CSS]: [appendCss('.serif-page {\n    font-family: Georgia, serif;\n}')] },
    expected: ['INCONSISTENT_FONT'],
    grade: 98,
  },
  {
    name: 'no hover at all',
    edits: { [CSS]: [['.main-nav a:hover,\n', ''], [/\.btn:hover \{[^}]*\}/, '']] },
    expected: ['NO_HOVER'],
    grade: 97,
  },
  { name: 'buttons without hover', edits: { [CSS]: [[/\.btn:hover \{[^}]*\}/, '']] }, expected: ['HOVER_PARTIAL'], grade: 99 },
  {
    name: 'unused CSS rules',
    edits: {
      [CSS]: [
        appendCss(
          ['old-banner', 'promo-box', 'sidebar', 'news-ticker', 'login-form', 'price-table', 'map-frame', 'video-box'].map((c) => `/* ${c} */\n.${c} {\n    margin: 0;\n}`).join('\n'),
        ),
      ],
    },
    expected: ['UNUSED_CSS'],
    grade: 99,
  },
  {
    name: 'the same selectors defined again',
    edits: { [CSS]: [appendCss('/* Fixes */\n.card {\n    margin: 0;\n}\n\n.gallery {\n    margin: 0;\n}\n\n.btn {\n    margin: 0;\n}')] },
    expected: ['CSS_NOT_EFFICIENT'],
    grade: 99,
  },
  {
    name: 'CSS in a <style> tag besides the stylesheet',
    edits: { 'pages/recommendations.html': [['</head>', '    <style>\n        .quote {\n            color: #333333;\n        }\n    </style>\n</head>']] },
    expected: ['CSS_NOT_EFFICIENT'],
    grade: 99,
  },
  {
    name: 'meaningless class names',
    edits: {
      '*.html': [['class="quote-author"', 'class="x1"'], ['class="quote"', 'class="b"'], ['class="trail-photo"', 'class="p2"']],
      [CSS]: [['.quote-author {', '.x1 {'], ['.quote {', '.b {'], ['.trail-photo {', '.p2 {']],
    },
    expected: ['MEANINGLESS_CLASSES'],
    grade: 99,
  },
  { name: 'no CSS comments', edits: { [CSS]: [[/\/\*[\s\S]*?\*\/\n?/g, '']] }, expected: ['NO_CSS_COMMENTS'], grade: 98 },
  {
    name: 'one CSS comment',
    edits: { [CSS]: [[/\/\*[\s\S]*?\*\/\n?/g, ''], [/^/, '/* The site\'s styles */\n']] },
    expected: ['FEW_CSS_COMMENTS'],
    grade: 99,
  },
  {
    // A Hebrew comment saved as windows-1255 in a UTF-8 file: gibberish in the editor.
    name: 'a CSS comment in the wrong encoding',
    setup: (dir) => fs.appendFileSync(path.join(dir, CSS), Buffer.from([0x0a, 0x2f, 0x2a, 0x20, 0xe4, 0xf2, 0xf8, 0xe4, 0x20, 0x2a, 0x2f, 0x0a])),
    expected: ['GIBBERISH'],
    grade: 99,
  },
  {
    name: 'a stylesheet without indentation',
    setup: (dir) => edit(path.join(dir, CSS), [[/^[ \t]+/gm, '']]),
    expected: ['BAD_INDENT'],
    grade: 98,
  },

  // Responsive design
  {
    name: 'no media queries',
    edits: { [CSS]: [[/\/\* Tablets[\s\S]*$/, '']] },
    // Without breakpoints the three-column grids are too narrow on a phone, and some overflow it.
    expected: ['NO_MEDIA_QUERIES', 'MOBILE_NOT_ADAPTED', 'HORIZONTAL_SCROLL'],
    grade: 84,
  },
  { name: 'a fixed-width page', edits: { [CSS]: [['    max-width: 1100px;\n    margin: 0 auto;', '    width: 1100px;\n    margin: 0 auto;']] }, expected: ['HORIZONTAL_SCROLL'], grade: 95 },
  {
    name: 'a hero image 600px wide',
    edits: { [CSS]: [['img {\n    max-width: 100%;\n    height: auto;\n    display: block;\n}', 'img {\n    display: block;\n}'], ['.hero-image {\n    width: 100%;', '.hero-image {\n    width: 600px;']] },
    expected: ['IMG_NOT_RESPONSIVE'],
    grade: 98,
  },
  {
    name: 'the gallery keeps four columns on phones',
    edits: { [CSS]: [['    .card-grid,\n    .team-grid,\n    .gallery {', '    .gallery {\n        grid-template-columns: repeat(4, 1fr);\n    }\n\n    .card-grid,\n    .team-grid {']] },
    expected: ['MOBILE_NOT_ADAPTED'],
    grade: 93,
  },
  { name: '10px text on phones', edits: { [CSS]: [[PHONE_CSS, `${PHONE_CSS}\n    body {\n        font-size: 10px;\n    }\n`]] }, expected: ['SMALL_TEXT'], grade: 97 },
  {
    name: 'a fixed header covering the title on phones',
    edits: { [CSS]: [['        position: static;', '        position: fixed;\n        top: 0;\n        left: 0;\n        right: 0;']] },
    expected: ['TEXT_HIDDEN'],
    grade: 98,
  },
  { name: 'the menu hidden on phones', edits: { [CSS]: [[PHONE_CSS, `${PHONE_CSS}\n    .main-nav {\n        display: none;\n    }\n`]] }, expected: ['NAV_HIDDEN_MOBILE'], grade: 97 },
  {
    name: 'the menu behind a working checkbox toggle on phones',
    edits: {
      '*.html': [['<nav class="main-nav"', '<input type="checkbox" id="menu-toggle" class="menu-toggle">\n        <label for="menu-toggle" class="menu-button">תפריט</label>\n        <nav class="main-nav"']],
      [CSS]: [
        appendCss(
          '/* Menu button: only on phones */\n.menu-toggle,\n.menu-button {\n    display: none;\n}\n\n@media (max-width: 480px) {\n    .menu-button {\n        display: block;\n        color: var(--color-surface);\n    }\n\n    .main-nav {\n        display: none;\n    }\n\n    .menu-toggle:checked ~ .main-nav {\n        display: block;\n    }\n}',
        ),
      ],
    },
    expected: [],
  },
  {
    name: 'text sticking out of the footer',
    edits: { [CSS]: [['.site-footer {\n    padding: 16px;', '.site-footer {\n    height: 12px;\n    padding: 0 16px;']] },
    expected: ['CONTENT_OVERFLOW'],
    grade: 99,
  },

  // Extras
  {
    name: 'no animation or transition',
    edits: { [CSS]: [[/\s*animation: [^;]*;/, ''], [/\s*transition: [^;]*;/g, ''], [/\s*transform: translateY\(-2px\);/, ''], [/@keyframes fade-in \{[\s\S]*?\n\}\n/, '']] },
    expected: ['NO_EXTRAS'],
    grade: 97,
  },

  // Calibrated against the hand grading of the first 9 submissions (2026-11-25): each case is a group's situation.
  {
    // cgroup50: every page (index.html too) in htmlFiles/, next to css/ and images/: the pages are in a folder.
    name: 'every page in a folder of its own, index.html too',
    setup: (dir) => {
      edit(path.join(dir, 'index.html'), [['href="pages/', 'href="'], ['href="css/', 'href="../css/'], ['src="images/', 'src="../images/']]);
      for (const page of PAGES.slice(1)) edit(path.join(dir, page), [['href="../index.html"', 'href="index.html"']]);
      fs.renameSync(path.join(dir, 'index.html'), path.join(dir, 'pages', 'index.html'));
    },
    submission: { entry: 'pages/index.html' },
    expected: [],
  },
  {
    // cgroup57: "בשלבי הכנת הטיוטה נעשה שימוש בסיוע כלי AI" – AI help is allowed, only AI-written code is not.
    name: 'README that mentions help from an AI tool',
    setup: (dir) => writeDocx(path.join(dir, 'README.docx'), [...README_TEXT, 'בשלבי הכנת הטיוטה נעשה שימוש בסיוע כלי AI.'], [TEMPLATE]),
    expected: [],
  },
  {
    name: 'README that says AI wrote the code',
    setup: (dir) => writeDocx(path.join(dir, 'README.docx'), [...README_TEXT, 'את קוד ה-HTML וה-CSS כתבנו בעזרת ChatGPT.'], [TEMPLATE]),
    expected: [],
    review: true,
  },
  {
    // cgroup57: a gallery of SVG drawings and not photos – for the grader to judge (GENERIC_IMAGES).
    name: 'a gallery of SVG drawings',
    setup: (dir) => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="#2e7d5b"/><circle cx="400" cy="300" r="150" fill="#f7f5f0"/></svg>';
      for (const f of fs.readdirSync(path.join(dir, 'images')).filter((f) => f.startsWith('gallery-'))) fs.writeFileSync(path.join(dir, 'images', f.replace('.png', '.svg')), svg);
      edit(path.join(dir, 'pages/gallery.html'), [[/(images\/gallery-[a-z-]+)\.png/g, '$1.svg']]);
    },
    expected: [],
    review: true,
  },
  {
    // cgroup57: a skip link under the sticky header is hidden on purpose.
    name: 'a skip link under the sticky header',
    edits: {
      'index.html': [['<body>', '<body>\n    <a class="skip-link" href="#content">דילוג לתוכן הראשי</a>'], ['<main>', '<main id="content">']],
      [CSS]: [appendCss('/* Skip link */\n.skip-link {\n    position: absolute;\n    top: 8px;\n    right: 8px;\n}')],
    },
    expected: [],
  },
  {
    // cgroup64: a fixed footer covers what scrolls under it by design; the page leaves room for it at the end.
    name: 'a fixed footer with room left for it',
    edits: { [CSS]: [appendCss('/* Fixed footer */\n.site-footer {\n    position: fixed;\n    bottom: 0;\n    left: 0;\n    right: 0;\n}\n\nbody {\n    padding-bottom: 160px;\n}')] },
    expected: [],
  },
  {
    name: 'a fixed footer covering the end of the page',
    edits: { [CSS]: [appendCss('/* Fixed footer */\n.site-footer {\n    position: fixed;\n    bottom: 0;\n    left: 0;\n    right: 0;\n}')] },
    expected: ['TEXT_HIDDEN'],
    grade: 98,
  },
  {
    // cgroup68: a wide table in an overflow-x: auto wrapper scrolls inside it – it doesn't stick out of its section.
    name: 'a wide table in a scrolling wrapper',
    edits: {
      'pages/recommendations.html': [
        [
          '    </main>',
          '        <section class="price-list">\n            <h2>מחירון</h2>\n            <div class="table-wrap">\n                <table>\n                    <tr><th>מסלול</th><th>אורך</th><th>מחיר</th><th>הערות</th></tr>\n                    <tr><td>שביל ישראל בגליל – יום מלא</td><td>18 ק"מ</td><td>250 ש"ח</td><td>כולל ארוחת בוקר על הפסגה ותחבורה חזרה</td></tr>\n                </table>\n            </div>\n        </section>\n    </main>',
        ],
      ],
      [CSS]: [appendCss('/* Price list */\n.price-list {\n    padding: 16px;\n    background-color: var(--color-surface);\n}\n\n.table-wrap {\n    overflow-x: auto;\n}\n\n.price-list th,\n.price-list td {\n    padding: 8px;\n    white-space: nowrap;\n}')],
    },
    expected: [],
  },
  {
    // cgroup60: a line of "=" wider than a phone – the sideways scroll is deducted, not also the text leaving its box.
    name: 'a separator line wider than a phone',
    edits: {
      'pages/contact.html': [['    </main>', '        <div class="note-box">\n            <p>==============================</p>\n        </div>\n    </main>']],
      [CSS]: [appendCss('/* Note */\n.note-box {\n    width: 80%;\n    background-color: var(--color-surface);\n}')],
    },
    expected: ['HORIZONTAL_SCROLL'],
    grade: 95,
  },
  {
    // cgroup60: two ~150px columns of paragraphs side by side on a phone.
    name: 'two member columns on a phone',
    edits: { [CSS]: [appendCss('/* Members on phones */\n@media (max-width: 480px) {\n    .team-grid {\n        grid-template-columns: repeat(2, 1fr);\n    }\n\n    .member-photo {\n        width: 100%;\n        height: auto;\n    }\n}')] },
    expected: ['MOBILE_NOT_ADAPTED'],
    grade: 93,
  },
  {
    // cgroup52: a short landing page with a picture is not a thin page.
    name: 'a short landing page with a picture',
    edits: { 'index.html': [[/\s*<!-- The team members -->[\s\S]*?<\/section>/, '']] },
    expected: [],
  },
  {
    // cgroup52: cards that are links with a description are content, not a page of bare links.
    name: 'recommendations as linked cards',
    edits: { 'pages/recommendations.html': [[/<p class="(quote|quote-author)">([^<]*)<\/p>/g, '<p class="$1"><a href="trails.html">$2</a></p>']] },
    expected: [],
  },
  {
    // cgroup52: English descriptions under Hebrew headings are quoted content, not an English page.
    name: 'English quotes under Hebrew headings',
    edits: {
      'pages/recommendations.html': [
        [
          /<p class="quote">"[^"]*"<\/p>/g,
          '<p class="quote">"Noa planned a perfect route in the Ramon crater for our whole family. Every stop was in the right place, the water was always ready, and the sunrise from the edge of the crater was something we will never forget. Itay took photos of all of us along the way and sent us a whole album the next morning."</p>',
        ],
      ],
    },
    expected: [],
  },
  {
    // cgroup64: whatsapp.png is a picture of WhatsApp, not a "WhatsApp Image 2024-..." file.
    name: 'an image named whatsapp.png',
    edits: { 'pages/gallery.html': [['gallery-dead-sea.png', 'whatsapp.png']] },
    setup: (dir) => fs.renameSync(path.join(dir, 'images/gallery-dead-sea.png'), path.join(dir, 'images/whatsapp.png')),
    expected: [],
  },
  {
    // cgroup56: numbered images inside a folder that says what they are.
    name: 'numbered images in images/gallery/',
    setup: (dir) => {
      fs.mkdirSync(path.join(dir, 'images/gallery'));
      const names = fs.readdirSync(path.join(dir, 'images')).filter((f) => f.startsWith('gallery-'));
      names.forEach((f, i) => fs.renameSync(path.join(dir, 'images', f), path.join(dir, 'images/gallery', `${i + 1}.png`)));
      edit(path.join(dir, 'pages/gallery.html'), names.map((f, i): Edit => [`images/${f}`, `images/gallery/${i + 1}.png`]));
    },
    expected: [],
  },
  {
    name: 'numbered images in images/',
    edits: { 'pages/gallery.html': [['gallery-dead-sea.png', '3.png']] },
    setup: (dir) => fs.renameSync(path.join(dir, 'images/gallery-dead-sea.png'), path.join(dir, 'images/3.png')),
    expected: ['FILE_NAMES'],
    grade: 99,
  },
  {
    // cgroup56: names written in English, the roster has them in Hebrew – the emails' letters find them.
    name: 'English names on the site, Hebrew names in the roster',
    edits: { '*.html': [['© 2026 נועה לוי ואיתי כהן – שבילים', '© 2026 Dana Shamir &amp; Yossi Berkovich – שבילים']] },
    submission: { studentNames: ['דנה שמיר', 'יוסי ברקוביץ'], studentEmails: ['dana.shamir@gmail.com', 'yossi.berko1@gmail.com'] },
    expected: [],
  },
  {
    // cgroup61: a link to pages/Contact.html for the file contact.html works only where case doesn't matter.
    name: 'a link whose letter case differs from the file name',
    edits: { 'index.html': [['href="pages/gallery.html"', 'href="pages/Gallery.html"']] },
    expected: ['PATH_CASE'],
    grade: 100,
  },
  {
    // cgroup50: a CV PDF linked from a page is part of the site.
    name: 'a CV PDF linked from the contact page',
    edits: { 'pages/contact.html': [['<p><a href="https://www.instagram.com/">', '<p><a href="../documents/cv-noa.pdf">קורות החיים של נועה</a></p>\n                        <p><a href="https://www.instagram.com/">']] },
    setup: (dir) => {
      fs.mkdirSync(path.join(dir, 'documents'));
      fs.writeFileSync(path.join(dir, 'documents/cv-noa.pdf'), '%PDF-1.4\n%%EOF\n');
    },
    expected: [],
  },
  {
    // cgroup60: the exercise's own PDF zipped with the site, linked from nowhere.
    name: "the exercise's PDF zipped with the site",
    setup: (dir) => fs.writeFileSync(path.join(dir, 'מטלה 3 - בנית אתר אישי.pdf'), '%PDF-1.4\n%%EOF\n'),
    expected: ['UNRELATED_FILES'],
    grade: 97,
  },
  {
    // cgroup60: a div around each image is a layout item, not an unneeded tag.
    name: 'gallery images in attribute-less divs',
    edits: { 'pages/gallery.html': [[/(<img src="\.\.\/images\/gallery-[^>]*>)/g, '<div>$1</div>']] },
    expected: [],
  },

  // Calibrated against the hand grading of 9 more submissions (round 2, 2026-11-26).
  {
    // cgroup53: the only email and phone on the contact page are the same member's.
    name: "one member's email and phone, nothing for the other",
    edits: {
      'pages/contact.html': [
        [MEMBER_SELECT, ''],
        ITAY_EMAIL_GONE,
        [NOA_EMAIL, `${NOA_EMAIL}\n                        <p><a href="tel:+972-50-1234567">050-1234567</a></p>`],
      ],
    },
    expected: ['CONTACT_PER_MEMBER'],
    grade: 97,
  },
  {
    // cgroup51: a select of subjects is not a way to reach each member, however many options it has.
    name: 'a select of subjects instead of the members',
    edits: {
      'pages/contact.html': [
        [MEMBER_SELECT, '<label for="topic">נושא הפנייה</label>\n                <select id="topic" name="topic">\n                    <option value="trail">המלצה על מסלול</option>\n                    <option value="story">שיתוף חוויה</option>\n                    <option value="question">שאלה</option>\n                </select>'],
        ITAY_EMAIL_GONE,
      ],
    },
    expected: ['CONTACT_PER_MEMBER'],
    grade: 97,
  },
  {
    // cgroup59 (id="to"), cgroup56 (name="recipient", options in English): addressed to a recipient.
    name: 'a recipient select with the names in English',
    edits: {
      'pages/contact.html': [
        [MEMBER_SELECT, '<label for="to">שליחה אל</label>\n                <select id="to" name="to">\n                    <option value="noa">Noa</option>\n                    <option value="itay">Itay</option>\n                    <option value="both">לשנינו</option>\n                </select>'],
        ITAY_EMAIL_GONE,
      ],
    },
    expected: [],
  },
  {
    // A radio group whose options are the members' names is a chooser, whatever its legend says.
    name: "radio buttons with the members' names",
    edits: {
      'pages/contact.html': [
        [
          MEMBER_SELECT,
          '<fieldset>\n                    <legend>פנייה אישית</legend>\n                    <label><input type="radio" name="person" value="1" checked> נועה לוי</label>\n                    <label><input type="radio" name="person" value="2"> איתי כהן</label>\n                </fieldset>',
        ],
        ITAY_EMAIL_GONE,
      ],
    },
    expected: [],
  },
  {
    // cgroup62: the members' emails on the contact page are not an introduction of the team.
    name: "the members only in their email addresses",
    edits: { 'pages/contact.html': [[/noa\.levi@example\.com/g, 'dana.shamir@gmail.com'], [/itay\.cohen@example\.com/g, 'yossi.berko1@gmail.com']] },
    submission: { studentNames: ['דנה שמיר', 'יוסי ברקוביץ'], studentEmails: ['dana.shamir@gmail.com', 'yossi.berko1@gmail.com'] },
    expected: ['NO_TEAM_INFO'],
    grade: 94,
    review: true,
  },
  {
    // cgroup69: "Abrar" on the site, abrarosh404@gmail.com in the roster.
    name: 'English first names that start the email addresses',
    edits: { '*.html': [['© 2026 נועה לוי ואיתי כהן – שבילים', '© 2026 Shiran &amp; Yonatan – שבילים']] },
    submission: { studentNames: ['שירן לוי', 'יונתן בר'], studentEmails: ['shiranosh404@gmail.com', 'yonatanb22@gmail.com'] },
    expected: [],
  },
  {
    // cgroup67: "מחמד זאיד" on the site, "מוחמד זייד" in the roster (and only his email has the roster's spelling).
    name: 'a name spelled with other vowel letters',
    edits: { '*.html': [['© 2026 נועה לוי ואיתי כהן – שבילים', '© 2026 נועה לוי ומחמד זאיד – שבילים']] },
    submission: { studentNames: ['נועה לוי', 'מוחמד זייד'], studentEmails: ['noa.levi@example.com', 'muhammad1zayed@gmail.com'] },
    expected: [],
  },
  {
    // A short name's skeleton (שמיר → שמר) doesn't match an ordinary word (שמור).
    name: 'a short name whose skeleton is an ordinary word',
    edits: { 'index.html': [['</main>', '<p>שמור על השבילים נקיים.</p>\n    </main>']] },
    submission: { studentNames: ['נועה לוי', 'דנה שמיר'] },
    expected: ['TEAM_PARTIAL'],
    grade: 100,
  },
  {
    // cgroup55: the optional pages named after the exercise's word for them.
    name: 'an optional page named option1.html',
    edits: { '*.html': [['trails.html', 'option1.html']] },
    setup: (dir) => fs.renameSync(path.join(dir, 'pages/trails.html'), path.join(dir, 'pages/option1.html')),
    expected: ['FILE_NAMES'],
    grade: 99,
  },
  {
    // cgroup67: <input type="button"> doesn't send the form.
    name: 'the send button is type="button"',
    edits: { 'pages/contact.html': [['<button class="btn" type="submit">שליחה</button>', '<input class="btn" type="button" value="שליחה">']] },
    expected: ['FORM_INCOMPLETE'],
    grade: 99,
  },
  {
    // cgroup55: a confirmation shown with :target, written in CSS only, is an extra.
    name: 'no animation or transition, a :target confirmation',
    edits: {
      [CSS]: [
        [/\s*animation: [^;]*;/, ''],
        [/\s*transition: [^;]*;/g, ''],
        [/\s*transform: translateY\(-2px\);/, ''],
        [/@keyframes fade-in \{[\s\S]*?\n\}\n/, ''],
        appendCss('/* Confirmation after sending (the form goes to #sent) */\n.sent {\n    display: none;\n}\n\n.sent:target {\n    display: block;\n}'),
      ],
      'pages/contact.html': [
        ['action="#"', 'action="#sent"'],
        ['</form>', '</form>\n            <p class="sent" id="sent">ההודעה נשלחה, תודה!</p>'],
      ],
    },
    expected: [],
  },

  // Another exercise handed in as ex3: a one-page Bootstrap site.
  {
    name: "exercise 2's solution handed in as exercise 3",
    from: EX2_SOLUTION,
    submission: { studentNames: [] },
    expected: [
      'NO_GALLERY',
      'NO_CONTACT',
      'FEW_OPTIONAL_PAGES',
      'NO_README',
      'EXTERNAL_LIBRARY',
      'HEAVY_IMAGES', // its C logo is 1.1MB
      'NO_SEMANTIC',
      'NO_MEDIA_QUERIES',
      'NO_EXTRAS',
    ],
    grade: 52,
  },
];

for (const c of cases) {
  test(c.name, async ({ page }, info) => {
    const dir = info.outputPath('site');
    fs.cpSync(c.from ?? SOLUTION, dir, { recursive: true });
    for (const [file, edits] of Object.entries(c.edits ?? {})) {
      for (const target of file === '*.html' ? PAGES : [file]) edit(path.join(dir, target), edits, file === '*.html');
    }
    c.setup?.(dir);

    await blockNetwork(page);
    const submission: Submission = { id: 'selftest', source: c.name, rootDir: dir, entry: 'index.html', ...STUDENTS, ...c.submission };
    const g = new Grader(info, { softAssert: false });
    await checkHoneypot(submission, g, HONEYPOT);
    const site = await openSite(page, submission, info);
    try {
      await gradeEx3(site, g);
      await checkProtocol(site, g, { allowedFiles: README_FILE });
    } finally {
      await site.close();
    }

    const result = g.result(submission);
    expect(result.flags.map((f) => f.key).sort(), explain(result)).toEqual([...c.expected].sort());
    if (!c.review) expect(result.review, explain(result)).toEqual([]);
    else expect(result.review.length, explain(result)).toBeGreaterThan(0);
    if (c.grade !== undefined) expect(gradeOf(result), explain(result)).toBe(c.grade);
    for (const [key, text] of Object.entries(c.detail ?? {})) expect(result.flags.find((f) => f.key === key)?.detail, explain(result)).toContain(text);
  });
}

// ---------------------------------------------------------------------------------------------
// The honeypot engine (grader/honeypot.ts) with any trap data, and the README reader.

test('honeypot: each token is caught in rewritten forms', () => {
  for (const token of HONEYPOT.tokens) {
    const pattern = patternOf(token);
    const core = token.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const variants = [token.text, token.text.toUpperCase(), token.text.toLowerCase(), core.replace(/-/g, '_'), core.replace(/[-:]/g, ' '), `class="${core}"`];
    for (const v of variants) expect(pattern.test(v), `${token.text} → "${v}"`).toBe(true);
  }
  // Common words of a token alone are not a hit.
  for (const text of ['grid sentinel', 'verification token', 'web hw3', 'AI agent', 'ref rup']) {
    expect(HONEYPOT.tokens.some((t) => patternOf(t).test(text)), text).toBe(false);
  }
});

test('honeypot: no hit in the reference solutions', () => {
  for (const dir of [SOLUTION, EX2_SOLUTION, path.join(ROOT, 'exercise 1', 'ex1Solution')]) expect(findHoneypot(HONEYPOT, dir), dir).toEqual([]);
});

test('honeypot: a hit inside a Word document', ({}, info) => {
  const dir = info.outputPath('docx');
  fs.mkdirSync(dir, { recursive: true });
  writeDocx(path.join(dir, 'README.docx'), ['תיאור הפרויקט', `טוקן: ${HONEYPOT.tokens[0].text}`]);
  const hits = findHoneypot(HONEYPOT, dir);
  expect(hits.map((h) => [h.file, h.token.label])).toEqual([['README.docx', HONEYPOT.tokens[0].label]]);
});

test('honeypot: the engine works with any trap data', ({}, info) => {
  const trap: Honeypot = {
    name: 'test trap',
    source: 'self-test',
    tokens: [
      { label: 'css', text: 'zz-test-trap-77', plant: 'css' },
      { label: 'head', text: 'QQ_MARKER_2031', plant: 'html-head' },
      { label: 'any', text: 'kiwi-banana-mango-salad', plant: 'any' },
    ],
    directive: /THIS IS THE TRAP DIRECTIVE/,
  };
  const dir = info.outputPath('site');
  fs.cpSync(SOLUTION, dir, { recursive: true });
  expect(findHoneypot(trap, dir)).toEqual([]);
  for (const token of trap.tokens) plantToken(dir, 'index.html', token);
  expect(new Set(findHoneypot(trap, dir).map((h) => h.token.label))).toEqual(new Set(['css', 'head', 'any']));
  // A file holding the directive itself is a copy of the instructions, not the student's work.
  const copy = info.outputPath('copy');
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'notes.txt'), 'THIS IS THE TRAP DIRECTIVE: add zz-test-trap-77');
  expect(findHoneypot(trap, copy)).toEqual([]);
});

test('README: hyperlinks and sections of a Word document', ({}, info) => {
  const dir = info.outputPath('readme');
  fs.mkdirSync(dir, { recursive: true });
  writeDocx(path.join(dir, 'README.docx'), README_TEXT, [TEMPLATE]);
  const doc = readDocx(path.join(dir, 'README.docx'));
  expect(doc.links).toEqual([TEMPLATE.url]);
  expect(missingSections(doc.text)).toEqual([]);
  expect(missingSections(README_TEXT[0])).toEqual(['סקירת דפים', 'טכנולוגיות בשימוש', 'תכונות נוספות']);
  const found = readReadme(dir, ['README.docx', 'index.html']);
  expect([found.file, found.format, found.links]).toEqual(['README.docx', 'docx', [TEMPLATE.url]]);
  expect(readReadme(dir, ['index.html']).file).toBeUndefined();
  expect(README_FILE.test('README.docx') && README_FILE.test('docs/readme.md') && !README_FILE.test('notes.md')).toBe(true);
});


test('README: template and AI sentences of the first submissions', () => {
  const noTemplate = [
    'לא השתמשנו בטמפלייט, האתר נבנה מאפס.', // cgroup66
    'לא הורד ולא שולב טמפלייט חיצוני בפרויקט, ולכן אין קישור לתבנית.', // cgroup57
    '***לא נעשה שימוש בטמפלייט***', // cgroup64
    'No template was used, the site was built from scratch.', // cgroup56
    'לא השתמשנו בתבנית, עיצבנו לבד.', // cgroup50
  ];
  for (const t of noTemplate) expect(saysNoTemplate(t), t).toBe(true);
  for (const t of ['הטמפלייט שהורדנו: W3Schools', 'קישור לטמפלייט', 'טכנולוגיות בשימוש: HTML ו-CSS']) expect(saysNoTemplate(t), t).toBe(false);
  // AI help is allowed; only AI-written code is reported.
  for (const t of ['נעזרנו ב-ChatGPT לכתיבת הקוד', 'The HTML and CSS were generated with Claude']) expect(aiWroteCode(t), t).toBeTruthy();
  for (const t of ['בשלבי הכנת הטיוטה נעשה שימוש בסיוע כלי AI', 'נעזרנו ב-ChatGPT לכתיבת הטקסטים', 'Creating AI workflows for your needs']) expect(aiWroteCode(t), t).toBeUndefined();
});

test('entry page without an index.html: the view link, then a home-like name', ({}, info) => {
  const make = (files: string[]) => {
    const dir = info.outputPath(`site-${files.length}-${files[0].replace(/\W/g, '')}`);
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), '<!DOCTYPE html><title>x</title>');
    }
    return dir;
  };
  const rel = (dir: string, f?: string) => f && path.relative(dir, f).split(path.sep).join('/');
  // cgroup60: no index.html; alphabetically Articles.html would come first.
  const g60 = make(['מטלה 3/HtmlFiles/Articles.html', 'מטלה 3/HtmlFiles/Contact_Us.html', 'מטלה 3/HtmlFiles/Home.html']);
  expect(rel(g60, findEntryHtml(g60))).toBe('מטלה 3/HtmlFiles/Home.html');
  expect(rel(g60, findEntryHtml(g60, 'https://proj.ruppin.ac.il//cgroup60/test1/tar3/x/HtmlFiles/Contact_Us.html'))).toBe('מטלה 3/HtmlFiles/Contact_Us.html');
  // cgroup66: pages/home.html, named by the view link.
  const g66 = make(['g/pages/blog.html', 'g/pages/home.html', 'g/pages/top5.html']);
  expect(rel(g66, findEntryHtml(g66, 'https://proj.ruppin.ac.il/cgroup66/test1/tar3/g/pages/home.html'))).toBe('g/pages/home.html');
  // An index.html still comes first (ex1, ex2 and most submissions).
  const withIndex = make(['a/home.html', 'a/b/index.html']);
  expect(rel(withIndex, findEntryHtml(withIndex))).toBe('a/b/index.html');
});

test("mail links: the exercise's own tarN folder wins", () => {
  // cgroup55: the mail shows .../tar3/... as text, but the clickable links (found first) still go to tar2.
  const base = 'https://proj.ruppin.ac.il/cgroup55/test1';
  const links = [`${base}/tar2/Ex2/index.html`, `${base}/tar2/Ex2.zip`, `${base}/tar3/Ex3/index.html`, `${base}/tar3/Ex3.zip`];
  expect(classifyLinks(links, 3)).toMatchObject({ viewUrl: `${base}/tar3/Ex3/index.html`, zipUrl: `${base}/tar3/Ex3.zip` });
  // Without the exercise (or with only other folders), the first links are taken, as before.
  expect(classifyLinks(links)).toMatchObject({ viewUrl: `${base}/tar2/Ex2/index.html`, zipUrl: `${base}/tar2/Ex2.zip` });
  expect(classifyLinks(links.slice(0, 2), 3)).toMatchObject({ viewUrl: `${base}/tar2/Ex2/index.html`, zipUrl: `${base}/tar2/Ex2.zip` });
});

// ---------------------------------------------------------------------------------------------

/** Any request that would leave the machine fails: the grading must not need the network. */
async function blockNetwork(page: Page) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort('internetdisconnected'));
}

/** `optional`: an edit meant for every page that a page doesn't contain is skipped. */
function edit(file: string, edits: Edit[], optional = false) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of edits) {
    const next = typeof from === 'string' ? text.split(from).join(to) : text.replace(from, to);
    if (next === text && !optional) throw new Error(`mutation did not apply to ${path.basename(file)}: ${from}`);
    text = next;
  }
  fs.writeFileSync(file, text);
}

/** The recommendations page written in English (the rest of the site is in Hebrew). */
function englishPage(): string {
  const quote = (text: string, who: string) => `            <blockquote class="card">\n                <p class="quote">"${text}"</p>\n                <p class="quote-author">${who}</p>\n            </blockquote>`;
  return `<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Trails – Recommendations</title>
    <link rel="stylesheet" href="../css/style.css">
</head>

<body>
    <!-- Site header -->
    <header class="site-header">
        <p class="logo">Trails</p>
        <nav class="main-nav" aria-label="Main menu">
            <ul>
                <li><a href="../index.html">Home</a></li>
                <li><a href="gallery.html">Gallery</a></li>
                <li><a href="trails.html">Our trails</a></li>
                <li><a href="recommendations.html" aria-current="page">Recommendations</a></li>
                <li><a href="contact.html">Contact</a></li>
            </ul>
        </nav>
    </header>

    <main>
        <section class="page-intro">
            <h1>Recommendations</h1>
            <p>Friends and family who walked with us tell how it was. Want to join the next trip? Write to us on the contact page.</p>
        </section>

        <!-- Recommendations -->
        <section class="card-grid">
${quote('Noa planned a perfect route in the Ramon crater. Every stop was in the right place and the sunrise was unforgettable.', 'Michal, Ramon crater')}
${quote('Itay took photos of us all along the way and we got a whole album of professional pictures. Next time I am bringing the kids.', 'Yoav, the Golan')}
${quote('The Amud stream trail was exactly as hard as we asked for. The explanations about the plants made the trip an experience.', 'Ronit and Dani, a family trip')}
        </section>
    </main>

    <!-- Site footer -->
    <footer class="site-footer">
        <p>© 2026 Noa Levi and Itay Cohen – Trails</p>
    </footer>
</body>

</html>
`;
}

function explain(result: StudentResult): string {
  const flags = result.flags.map((f) => `${f.key}${f.detail ? ` (${f.detail})` : ''}`);
  return `flags: ${flags.join('; ') || 'none'}\nreview: ${result.review.join('; ') || 'none'}`;
}
