# Exercise 3 comments table – versions

Each version is a file in this folder; `../comments.ts` selects the active one.
Comment numbers stay the same in every version; new comments are appended.
The submission-procedure comments (101+) are shared by all exercises (`grader/protocol-comments.ts`), and so is the AI honeypot (107 `AI_HONEYPOT`, 100 points), so a new trap never renumbers this table.

## v1 (2026-11-24)

First table. It is based on the exercise document (`exercise 3/ex3.docx`), the lectures in `exercise 3/lectures/`, and last year's ex3 grading table (`exercise 3/last_year_grades_ex3.xlsx`, git-ignored: student IDs). Only last year's comments 3 and 68–79 had points, and those points are reused. Its comments 1–67 had no points: they show which topics were graded, and their points here are proposals.

### Taken from last year (same points)

| Last year | Points | This table |
|---|---|---|
| 3: no gallery page | 7 | 4 `NO_GALLERY` (and 5 `NO_CONTACT`, same weight) |
| 68: the gallery isn't RTL, captions not adapted to Hebrew | 5 | 39 `NO_RTL` (a page that is at least 50% Hebrew, shown left to right) |
| 69: generic images that aren't the group's own | 5 | 3 `GENERIC_IMAGES` (given by hand) |
| 70: no separate contact method for each member | 3 | 18 `CONTACT_PER_MEMBER` |
| 71: the link leads to exercise 2 | – | shared 106 `PREVIOUS_EXERCISE` |
| 72: mobile layout not responsive, menu not adapted | 7 | 65 `MOBILE_NOT_ADAPTED` |
| 73: no README | 8 | 20 `NO_README` |
| 74: no template link | 6 | 22 `NO_TEMPLATE_LINK` |
| 76: horizontal scroll, elements not adapted to small screens | 5 | 64 `HORIZONTAL_SCROLL` |
| 77: text hidden by elements | 2 | 68 `TEXT_HIDDEN` |
| 78: images not aligned to the right size | 2 | 73 `IMG_STRETCHED` (and 15 `GALLERY_UNEVEN`, 1) |
| 79: no information about the team members | 6 | 8 `NO_TEAM_INFO` |

### Last year's topics without points (proposed points)

| Last year | This table |
|---|---|
| 5, 6 (missing optional pages), 36 (pages are sections of one page) | 6 `FEW_OPTIONAL_PAGES` 5 per page, at most 10 |
| 7 semantic elements | 33 `NO_SEMANTIC` 2 |
| 8 file structure, 9 meaningful page names | 24 `FILE_STRUCTURE` 2, 25 `PAGES_NOT_IN_FOLDER` 1, 26 `FILE_NAMES` 1 |
| 10 valid HTML, 11 minimal HTML, 42 `<br>` for spacing | 29/30 `HTML_ERRORS_FEW`/`MANY` 1/3, 35 `UNNEEDED_TAGS` 1, 34 `SPACING_WITH_BR` 1 |
| 12 media queries | 63 `NO_MEDIA_QUERIES` 4 |
| 13, 39, 43 layout with Grid/Flexbox | 47 `NO_FLEX_GRID` 10, 48 `FLEX_GRID_PARTIAL` 3 |
| 14, 61 colors | 49 `FEW_COLORS` 2, 50 `TOO_MANY_COLORS` 1 |
| 15 consistent font | 53 `INCONSISTENT_FONT` 2 (52 `NO_FONT` 1, as in ex1) |
| 16 hover | 54 `NO_HOVER` 3, 55 `HOVER_PARTIAL` 1 |
| 17, 19 organized and efficient CSS, 26 unused CSS | 57 `CSS_NOT_EFFICIENT` 1, 56 `UNUSED_CSS` 1 |
| 18 meaningful class names | 58 `MEANINGLESS_CLASSES` 1 |
| 20 CSS comments | 59 `NO_CSS_COMMENTS` 2, 60 `FEW_CSS_COMMENTS` 1 |
| 21 responsive images | 70 `IMG_NOT_RESPONSIVE` 2 |
| 22, 37, 51, 56 text too small | 67 `SMALL_TEXT` 3 |
| 23, 29, 45 no extras beyond the base requirements | 74 `NO_EXTRAS` 3 |
| 24, 25 images not shown | 72 `IMG_BROKEN_MANY` 3, 71 `IMG_BROKEN_ONE` 1 |
| 28, 47 the mobile menu | 66 `NAV_HIDDEN_MOBILE` 3 (overflowing menus are 64) |
| 30 one language for the whole site | 40 `MIXED_LANGUAGE` 2 |
| 32, 46, 55 not every page reachable from the menu | 10 `NAV_INCOMPLETE` 3 |
| 33 text hard to read over its background | 51 `LOW_CONTRAST` 2 |
| 34 gibberish comments | 61 `GIBBERISH` 1 |
| 48 no external CSS, 53 CSS linked from the student's computer | 45 `NO_EXTERNAL_CSS` 3, 46 `CSS_LINK_BROKEN` 2 |
| 52 links to the student's computer | 11 `BROKEN_LINKS` 3 |
| 62 Bootstrap | 27 `EXTERNAL_LIBRARY` 5 |
| 65 pages of images and external links | 7 `THIN_PAGE` 2 |
| 67 title sticking out of the header's background | 69 `CONTENT_OVERFLOW` 1 |

### New this year

From the exercise document:
- `NO_VIEWPORT` 2
- `README_FORMAT` 1
- `README_INCOMPLETE` 1 per missing part, at most 3
- `GALLERY_FEW_IMAGES` 1 per missing image, at most 4
- `GALLERY_NO_CAPTIONS` 2
- `CONTACT_NO_FORM` 5
- `FORM_INCOMPLETE` 1 (labels and input types, from the forms lecture)
- `HEAVY_IMAGES` 2 (item 7g)
- `NO_HTML_COMMENTS` 1 (item 7e)
- `BAD_INDENT` 2 (item 7f)
- `IMG_NO_ALT` 1

By hand only:
- `AI_GENERATED` 100 and `OFF_TOPIC` 100 (items 7c and the topic rule).

Notes (0 points):
- `TEAM_PARTIAL`
- `ORPHAN_PAGES`
- `NO_LANG`
- `PATH_BACKSLASH`
- `PATH_CASE`

### Thresholds to calibrate on the real submissions

These were set on the reference solution and on the 20 ex2 submissions graded with this rubric. No ex3 submission existed yet.

| Comment | Threshold |
|---|---|
| `FEW_COLORS` / `TOO_MANY_COLORS` | Colors clustered by Lab ΔE ≤ 12 and used by 2+ elements or 0.5% of the weight: fewer than 3 clusters, more than 6 hue families 30° apart. |
| `LOW_CONTRAST` | 3+ text elements below 3:1 against their background color; text over an image or a background image is skipped. |
| `SMALL_TEXT` | More than 15% of a page's characters smaller than 12px, at any width. |
| `TEXT_HIDDEN` | 2 of 3 points of a text line covered by an opaque element that isn't related to it; fixed/sticky bars only at the top of the page. |
| `MOBILE_NOT_ADAPTED` | At 375px: side-by-side boxes with 40+ characters narrower than 120px, or 3+ gallery images in a row each under 100px. |
| `UNUSED_CSS` | 5+ rules and 15%+ of the rules match nothing on any page (pseudo-classes removed). |
| `BAD_INDENT` | Under 75% of the indentation steps follow the nesting. |
| `THIN_PAGE` | Under 300 characters, under 2 images, no form/table/list; or 70%+ of the text is links. |
| `HTML_ERRORS_*` | html-validate rules listed in `../source.ts` (errors only, no style rules). 5+ errors is MANY. |
| `HEAVY_IMAGES` | An image over 1MB, or 5MB of images on a page, or a 300KB+ image shown at under 40% of its width. |
| `NO_EXTRAS` | None of: keyframe animation, transition, transform on hover, CSS state selectors (`:target`, `:checked`, `:has`...), details, `prefers-color-scheme`, own JavaScript. |

### Calibrated against the hand grading of the first 9 submissions (2026-11-25)

The 9 groups fetched by 2026-11-25 (cgroup50, 52, 56, 57, 60, 61, 64, 66, 68) were graded by hand first, independently of the script. Every page was rendered at 375/720/1366px, and every page's source, CSS and README was read. The result is in `submissions/ex3/.manual.json` (Hebrew notes), and the report in `results/ex3/calibration.md`. Before: 0/9 agreed; after: 9/9.

The hand grading lists only comments the script can give. The by-hand comments (AI_GENERATED, OFF_TOPIC, GENERIC_IMAGES) are suggestions in the notes, so they don't show up as a difference in every calibration. No comment was added or renumbered; v1 was edited in place (no ex3 grades had been published).

Hand grading corrected, the script was right (objective findings a reader can't see on the page):

| Group | Script finding |
|---|---|
| cgroup50 | `action=""` on the form is invalid HTML (HTML_ERRORS_FEW) |
| cgroup57, cgroup68 | The same selectors defined twice; identical declaration blocks not grouped (CSS_NOT_EFFICIENT) |
| cgroup60 | A missing space between attributes; images stretched at 720px; paths with `\` (HTML_ERRORS_FEW, IMG_STRETCHED, PATH_BACKSLASH) |
| cgroup61 | Spaces in the view link's folder name: the shared procedure rule (SUBMIT_LINKS) |
| cgroup64 | The active nav link is white on sky blue, 1.7:1 (LOW_CONTRAST) |
| cgroup66 | The README does say "לא השתמשנו בטמפלייט" (the hand grading read only its start) |

Check fixes:

| Group | Case | Fix |
|---|---|---|
| cgroup60, cgroup66 | No index.html: the alphabetically first page (Articles.html, blog.html) was taken as the home page, and the live page compared with the wrong page | `findEntryHtml` (shared, `grader/prepare.ts`): without an index.html, the page the mail's view link names, then a home-like name (home/main/default/בית). |
| cgroup50, 66, 68 | All pages in htmlFiles/ or pages/ (index.html too) were "all in the root" | PAGES_NOT_IN_FOLDER and FILE_STRUCTURE are judged in the site's own folder (the common folder of its files), not the entry page's. |
| cgroup57, cgroup64 | "לא הורד ולא שולב טמפלייט", "\*\*\*לא נעשה שימוש בטמפלייט\*\*\*" were missed | `saysNoTemplate`: any line with a template word and a negation. No template → no link and no review: 6 of the 9 groups said so. |
| cgroup57 | The README says AI tools helped with a draft ("נעשה שימוש בסיוע כלי AI") | AI help is allowed; only AI-written code is not (course policy). `aiWroteCode`: a manual-review reason only when a README sentence names an AI tool together with the code (comment 1, spec 7c). cgroup57 is not deducted. |
| cgroup57 | The gallery is six SVG drawings | Manual-review reason (comment 3 GENERIC_IMAGES is given by hand). |
| cgroup57 | A skip link under the sticky header counted as hidden text | Skip links and screen-reader-only text are left out of TEXT_HIDDEN. |
| cgroup64 | A fixed footer counted as hiding the text under it at every scroll position | A fixed/sticky bar at the top counts only at the top of the page (the content must start below it). A bar at the bottom counts only at the end (the last content must end above it). The scan includes the end of the page. |
| cgroup60 | A line of `=====` running off a phone gave CONTENT_OVERFLOW besides HORIZONTAL_SCROLL | CONTENT_OVERFLOW ignores text that runs off the screen. |
| cgroup68 | A table scrolling inside an `overflow-x: auto` wrapper counted as overflowing its section | CONTENT_OVERFLOW ignores text inside a scrolling or clipping descendant. |
| cgroup60 | Paragraphs in ~150px columns side by side on a phone were not "cramped" (threshold 120px) | MOBILE_NOT_ADAPTED also counts columns under 160px holding 80+ characters. |
| cgroup60 | `div > img` wrappers counted as unneeded tags | UNNEEDED_TAGS counts empty elements only: a wrapper is often a layout item. |
| cgroup52 | A landing page of 231 characters with a picture, and a page of linked cards with descriptions, were THIN_PAGE | Thin: under 150 characters, or under 300 with no image/list/table/form; a links page only when the links are short (no descriptions). |
| cgroup52 | English tool descriptions under Hebrew headings made the page "English" (MIXED_LANGUAGE) | A page is English only when its h1–h3 headings are too. |
| cgroup56, cgroup64 | `gallery/1.jpg` and `whatsapp.jpg` (a picture of WhatsApp) were meaningless names | Numbers count only in a generic folder (images/, pics/…); WhatsApp/Screenshot only as camera names (`WhatsApp Image…`, `Screenshot 2026…`); `download.jpg`, UUIDs and `[site]` names added. |
| cgroup56 | Names written in English, the roster's in Hebrew → NO_TEAM_INFO | The roster's email local parts (5+ letters) are also looked for in the site's text without spaces (`Submission.studentEmails`). |
| cgroup61 | A link to `pages/Contact.html` for `contact.html` was not reported | PATH_CASE also covers links (the crawler opens the real file). |
| cgroup60, cgroup50 | The exercise's own PDF in the zip was allowed; CV PDFs linked from a page must stay allowed | `README_FILE` allows PDFs only when named readme. Files the pages link to are site content: `Site.linked`, read by `checkProtocol`. |

Each fix has a self-test in `exercises/ex3/selftest.spec.ts`, under "Calibrated against the hand grading of the first 9 submissions". The 130MB of videos in cgroup50 (preload="metadata") were not deducted by hand; HEAVY_IMAGES still measures images only.

### Calibrated against the hand grading of 9 more submissions (round 2, 2026-11-26)

The groups fetched by 2026-11-26 add cgroup51, 53, 55, 59, 62, 67, 69, 70 and 74. They were graded by hand first, the same way as round 1 (every page at 375/720/1366px, every source file, CSS, README and mail). The round-1 groups were graded again with the same hand grades. Before: 10/18 agreed. Of the new groups 2/9 agreed. cgroup61 from round 1 no longer agreed, because it sent a new mail with a fixed link. After: 18/18. v1 was edited in place (no ex3 grades had been published), and no comment was added or renumbered.

Hand grading corrected, the script was right:

| Group | Script finding |
|---|---|
| cgroup51, cgroup53 | White on salmon in the nav and buttons; coral headings on light grey. Both 2.29:1, below round 1's cgroup61 (2.33:1, hand-graded as hard to read). (LOW_CONTRAST) |
| cgroup53, 55, 62, 70 | Identical blocks per page that were never merged (`.contact-intro`/`.jobs-intro`, four `.X-intro` blocks, three page h2s). A second block at the end of the CSS redefines body, header, .menu_item, .btn, footer. (CSS_NOT_EFFICIENT) |
| cgroup55 | A confirmation message shown with `:target`, written in CSS only, is an extra ("כל רעיון שנראה לכם מתאים שתכתבו בעצמכם"). (NO_EXTRAS removed) |
| cgroup61 | Sent a new mail on 26.11, with approval, after renaming the folder: its links no longer have a space. (SUBMIT_LINKS removed) |
| cgroup67 | stadium.png is 16:9 among 4:3 photos, 288px next to 385px (GALLERY_UNEVEN). The send control is `<input type="button">`, which doesn't send the form (FORM_INCOMPLETE). |
| cgroup70 | `Images/staryboy.jpg` for the file `Staryboy.jpg` (PATH_CASE, 0 points) |

Check fixes:

| Group | Case | Fix |
|---|---|---|
| cgroup53 | The page's only email and phone were the same member's, and they counted as two members' means | CONTACT_PER_MEMBER counts one kind of means per member: `max(emails, phones)`, not their sum. |
| cgroup53 | A `tel:+972-50…` link and its text `050-…` counted as two numbers | The crawler writes every phone number in one form (digits, 972 → 0). |
| cgroup51 | A select of three message subjects counted as a way to reach each member | A form control is a member chooser only when its name/id or label says recipient (`to`, `recipient`, `member`, נמען, למי…) or its options name at least two members. `FormFact.choosers` replaces `choices`. |
| cgroup62 | The members' email addresses on the contact page counted as introducing the team | `memberMatcher` removes email addresses from the text before matching names. |
| cgroup69 | "Abrar" on the site, abrarosh404 in the roster: not found | An English word of 5+ letters that starts the email's letters also matches. |
| cgroup67 | "מחמד זאיד" on the site, "מוחמד זייד" in the roster: found before only through his email on the page | Hebrew words also match without the vowel letters ו/י/א, when 4+ letters are left (shorter ones match ordinary words: שמיר/שמור). |
| cgroup55 | Optional pages named `option1.html` / `option2.html` | FILE_NAMES: `option`, `optional`, `opt` are generic page names. |
| cgroup55 (fetch) | The mail's text showed `tar3` links, its clickable links went to `tar2` (the ex2 submission), and the tar2 zip was downloaded | `classifyLinks(links, exercise)` (shared): links into the resolved exercise's `tarN` folder come first. The other folder is recorded as a violation in the fetch report. |

Each fix has a self-test in `exercises/ex3/selftest.spec.ts`, under "round 2". `classifyLinks` has a unit test.

cgroup69: the course staff allowed its two students (Abrar, Sivan) to submit separately in ex3. `manual-submissions/ex3/group-members.json` keeps Abrar alone in cgroup69 (TEAM_PARTIAL and CONTACT_PER_MEMBER no longer apply: 97). Sivan is graded under her student ID once she submits (`applyGroupMembers`, shared; test in the ex1 self-tests).

Open questions for the course staff (not graded by the script):
- cgroup55's mail linked to the ex2 folder. Is that a SUBMIT_LINKS deduction?
- cgroup59 submitted one minute late, and cgroup61 resubmitted on 26.11 with approval. No comment in the table deducts for lateness.
