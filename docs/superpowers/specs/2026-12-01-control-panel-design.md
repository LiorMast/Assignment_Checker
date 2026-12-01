# Control panel (לוח בקרה) for the grading pipeline: design

## Context

Today the grading workflow is spread over:
- CLI commands (`npm run fetch / grade / report / calibrate / selftest`), each with flags the grader has to look up;
- a standalone `grades-viewer.html`, opened per exercise: import grades.xlsx, pick the project folder, save, then run `npm run report` by hand. In practice ex1's `grades.xlsx` was edited in Excel instead, and no `grade-edits.json` exists for any exercise;
- hand-edited JSON files for group fixes (`group-members.json`, `mail-groups.json`, `links.txt`, folders of zips);
- the roster in `groups.xlsx`.

Nothing shows a group or student across exercises.

The goal is one web app, run with `npm run gui`, reachable from this machine and from other devices on the local network, that turns the whole workflow into buttons and forms:
- every pipeline step is a button, with its options as Hebrew labels, a live log, and a stop button;
- the grades viewer becomes the exercise's "ציונים" (grades) tab, with no import and no folder picker; changes are saved to disk and the reports are rebuilt automatically;
- group info can be browsed and edited: the roster (now owned by the app) and the per-exercise fixes;
- cross-exercise views: a semester grade table and a page per group.

## Decisions made with the user

- Pain points: too many places, error-prone group-data JSON, no cross-exercise view, save/report friction, looking up commands.
- **The app owns the roster.** `groups.xlsx` is imported into `roster.json`, which the app edits and the pipeline reads.
- **Old exercises keep their grouping.** A student who moves group keeps their old group's grades for exercises already graded; the move applies from a chosen exercise onwards.
- **The grades viewer moves into the app.** `grades-viewer.html` is ported and then deleted.
- **Local network, with no password for any part of the app.** Users are the grader alone, sometimes on two devices at once; no names are recorded.

## Approaches considered

1. **(chosen) A Node server with TypeScript browser code.**
   - The server uses `node:http` with no framework, which matches the repo.
   - The browser code is TypeScript, bundled in memory by esbuild when the server starts. esbuild 0.28 is already installed through tsx; it will be added as an explicit devDependency.
   - The UI is plain DOM code ported from grades-viewer.html, so its interface and behaviour carry over.
   - The browser code imports the grader's **pure** modules (`applyEdits`, `gradeOf`, `pointsLabel`, types), so the viewer's second JS copy of `applyEdits` and its parity self-test go away.
   - `tsc --noEmit` checks the browser code too.
2. **React/Preact with Vite.** Nicer components, but it adds a build toolchain and many dependencies to a repo that deliberately has none, and the viewer would be rewritten rather than ported.
3. **Server-rendered HTML forms with little JS.** The simplest server, but a poor fit for the viewer's instant editing (undo/redo, live grade) and the streaming logs.

## Goals / non-goals / anti-goals

**Goals:** everything in Context. The UI is Hebrew, right-to-left, and keeps the current viewer's look (its CSS tokens, light and dark themes).

**Non-goals:**
- editing the versioned comments tables in code (`exercises/<ex>/comments/vN.ts`); changes to the comments table stay in grade-edits.json, as the viewer does now;
- editing `exercises/schedule.md` (shown read-only);
- adding exercises;
- editing `.env` credentials from the browser;
- internet exposure or HTTPS;
- logins or user accounts;
- exporting the roster back to xlsx.

**Anti-goals:**
- the app never changes grading logic or automatic results (`results.json` stays the script's output);
- no grading logic is duplicated in the browser;
- a web page from another site can't drive the app through the grader's browser, and neither can a student's site opened in the preview;
- a failed or stopped write never leaves a half-written file;
- changes made in Excel are never silently overwritten.

## Design

### Layout (Hebrew, RTL)

```
┌ לוח בקרה ─ [סמסטר] [קבוצות] [הגדרות] ──────────── job: בדיקה ex3 ●┐
│ Semester: one card per exercise in schedule.md: dates, submitted/   │
│ graded/to-review/checked counts, the next step; below, the semester │
│ table: groups × exercises (grade, status), click → group page       │
└─────────────────────────────────────────────────────────────────────┘
Exercise page (ex3): tabs  [שלבים] [ציונים] [הגשות] [דוחות]
  שלבים:  [הורדת מיילים] → [בדיקה] → [עדכון דוחות]  (+ [כיול] when .manual.json exists)
          each opens a small form (dates, "בלי תוויות ב-Gmail", "בלי בדיקה מקוונת",
          "רק קבוצה …", workers) and streams its log; [עצירה]
  ציונים: the ported grades viewer (stats, search/#43, filters, per-group comments,
          comment-table dialog, undo/redo, hand grade, checked) + screenshot and
          local preview per group; downloads: grades.xlsx, גרסה לפרסום
  הגשות:  .groups.json as a table (mail date, late, violations, links, assigned-by
          notes, earlier mails, mail text) with the per-exercise fixes
  דוחות:  links to summary.html, submissions.html, students.xlsx, calibration.html,
          playwright-report
Group page (cgroup58): students (editable), then one block per exercise: the
  members it was graded with, grade, comments, review reasons, late/violations,
  links, screenshot, [ערוך בציונים] → the ציונים tab opened on this group, and
  that exercise's fixes
```

**"Needs re-run" hints.** The app compares file times and offers the matching button:

| What changed | Offered step |
|---|---|
| `mail-groups.json` or `group-members.json` is newer than `.groups.json` | הורדת מיילים (fetch) |
| `links.txt` was pasted | הורדת מיילים (fetch): only fetch downloads its zip |
| a hand-added zip is newer than `results.json` | בדיקה of that group |
| the roster is newer than `students.xlsx` | עדכון דוחות |

### Server (`gui/server.ts`, `npm run gui`)

- **Basics.** `node:http`, a small router, a JSON API, server-sent events (SSE) for logs and change events, and static files. The grader modules are imported in-process: the registry, `loadSchedule`, `loadExerciseRoster`, `loadEdits`, `applyEdits`, `writeOutputs`, `loadManifest`, `findGroup`, `manualFolderId`.
- **Network.**
  - Listens on `0.0.0.0`; the port comes from `--port` or `GUI_PORT` (default 5170). It prints the localhost and LAN URLs. `--local` listens on 127.0.0.1 only.
  - **No password.** Protections the grader never sees stay in place:
    - The `Host` header must be localhost, the machine's hostname, or an IP literal. DNS rebinding needs a hostname, so IP literals are safe to allow, and this also covers a Windows portproxy.
    - Requests that change anything must be JSON and carry a custom header, so other sites can't post forms to the app.
    - No CORS.
  - Plain HTTP on the LAN is a stated limitation.
- **WSL2.** This machine runs WSL2 in NAT mode (`C:\Users\liorm\.wslconfig` doesn't exist), so devices on the LAN can't reach the server until one of these is set up once:
  - recommended: `[wsl2] networkingMode=mirrored`, then `wsl --shutdown`, plus a Windows firewall rule for the port;
  - or a `netsh portproxy` rule.

  The server detects NAT mode and prints these steps, and the README documents them. The app doesn't change Windows settings.
- **Jobs.**
  - An allowlist: fetch, grade, report, calibrate, selftest. Arguments are validated: exercise keys come from the schedule or registry, groups go through `findGroup`, dates must be ISO.
  - Spawned without a shell through the project's `tsx`, with `FORCE_COLOR=0`, in their own process group so Stop also kills Playwright and its browsers.
  - Output is streamed over SSE, kept in memory for recent jobs, and written to `results/<ex>/logs/<time>-<kind>.log`.
- **Locking (my call).** The CLI may still be run in a terminal while the app is up.
  - A per-exercise lock file (`results/<ex>/.lock`: pid and kind; stale when the pid is dead) is taken by `cli.ts`, `report.ts`, `fetch-mail.ts` and the app's report rebuild. A second writer waits or refuses with a clear message.
  - In the app, one job runs at a time. A rebuild that is already writing finishes before a grade job starts. Rebuilds are deferred while a grade job for that exercise runs; the job's own report includes the edits.
- **Change events** (SSE `/api/events`). After a job, an edit save, or a roster change, open pages on both devices refresh. If the grades tab has a change not yet saved, it shows "תוצאות חדשות – רענון" instead of discarding it.
- **Files.**
  - Served read-only from a fixed allowlist: `results/<ex>/`, `.work/<ex>/<id>/` (the local preview of the graded copy) and `submissions/<ex>/.mail/`. Path traversal is rejected.
  - Previews are served with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-modals` (no `allow-same-origin`), so a student's JavaScript gets an opaque origin and can't call the API.
  - Every write the app makes goes through a temp file plus rename.

### Grades tab (the viewer, moved into the app)

- **Port** `grades-viewer.html` into `gui/client/grades/`: state, ops, undo/redo, the list, the group body, the comment-table dialog, copying feedback, check-and-next, keyboard shortcuts. **Drop:** reading and writing xlsx/zip, File System Access, IndexedDB, import and drag-drop, the embedded warning.
- **Load.** `GET /api/exercises/:ex/grades` returns `{ meta, results (results.json), comments (exercise table), edits (grade-edits.json), version }`. The browser computes the view with the shared `applyEdits` and `gradeOf`.
- **Save.**
  - Automatic, about 1 s after each change, as a **patch per group or per comment** (`PATCH /api/exercises/:ex/edits`) carrying the version it was based on. Two devices editing different groups don't overwrite each other. A stale patch for the same group is refused, and the browser reloads that group.
  - The server validates with `editsProblem`, writes `grade-edits.json`, then rebuilds the reports in-process with `writeOutputs`: about 5 s after the last save, under the lock.
  - Status line: "נשמר · הדוחות עודכנו".
- **Publish edition.** `buildPublishXlsx` moves to the server with ExcelJS (`grader/output.ts`) and is downloaded from `/api/exercises/:ex/publish.xlsx`. `grades.xlsx` keeps its current layout; its hidden `grader-data` sheet stays for now, though nothing reads it any more.
- **Deep link.** `#/ex3/grades/cgroup58` opens that group.

### Changes made in Excel (my call, prompted by ex1)

- **Import.** "ייבוא שינויים מ-Excel" reads the visible grades sheet of `results/<ex>/grades.xlsx` on the server (ExcelJS), using the same columns as the viewer's `readVisibleSheets`: זהות, ציון, מספרי הערות, קבוצה. It compares each group with the applied results and shows the differences: comment numbers removed or added, and grades that don't follow the deductions. On confirm they become grade-edits:
  - a removed comment → `flags[no] = null`;
  - an added comment → its points from the table;
  - a grade that doesn't follow the deductions → `grade`.
- **Guard.** Before any rebuild, if `grades.xlsx` was saved after the app last wrote it (the app keeps its own write time and a content hash), or `~$grades.xlsx` exists (open in Excel), the rebuild stops for that exercise and the grades tab offers the import (or "discard Excel's changes"). Rebuilds resume once the grader chooses.
- ex1's current Excel changes are brought in this way the first time ex1 is opened.

### Roster (`roster.json`, owned by the app, with membership history)

- **Location.** `roster.json` at the project root, git-ignored:
  ```
  { version: 1, importedFrom, importedAt,
    groups: [{ group, students: [{ name, id, email }] }],      // current membership
    moves:  [{ student: {name,id,email}, from: group|null, to: group|null,
               exercise: "ex4", at: ISO }] }                    // from null = joined, to null = left
  ```
- **Roster for exercise X.** The current roster with every move whose `exercise` comes after X in schedule order undone, newest first. Corrections to a student's name, email or ID apply to every exercise and aren't moves; an ID change also updates the moves that name it.
- **In `grader/roster.ts`:**
  - `loadRoster()` with no file argument reads `roster.json` when it exists (the current roster), else `groups.xlsx` as today. With an explicit file it still reads that xlsx, which the selftest at `exercises/ex1/selftest.spec.ts:291` relies on.
  - `loadExerciseRoster(ex)` takes the roster for that exercise, then applies `group-members.json` as today.

  Fetch, prepare, the reports and calibration all go through these, so old exercises keep their grouping.
- **Editing.** Add or remove a group; add, edit, remove or move a student.
  - IDs are 8–9 digits and unique, emails are unique, and group names are normalized by `findGroup`.
  - A move, join or leave asks "from which exercise". The default is the first exercise in schedule.md without a `results.json`.
- **Import from `groups.xlsx`** (from disk or uploaded from the browser):
  - The first import is the baseline, with no moves.
  - A later import shows each difference from the current roster, with a checkbox. Membership changes become moves with a chosen exercise; detail changes become corrections. Edits made in the app are never dropped silently.
  - The app warns when `groups.xlsx` is newer than `roster.json`, since the pipeline ignores the xlsx once the JSON exists.
- **Wording.** Messages that name `groups.xlsx` name the actual source instead: the fetch console, `output.ts:52`, the students.xlsx footer (`output.ts:116`), `calibrate.ts:18`, and the submissions-report labels.

### Per-exercise group fixes (forms that write the existing files)

- **Students graded apart:** `manual-submissions/<ex>/group-members.json`.
- **Mail → group by sender:** `manual-submissions/<ex>/mail-groups.json`, offered from the mails fetch found.
- **Hand-added submission:** upload a zip (raw body upload, no multipart library) to `manual-submissions/<ex>/<cgroupNN|ID>/`, or paste the links into `links.txt`; or delete it.
- **Fix in `grader/prepare.ts`:** `manualSubmissions` skips `grade-edits.json` (prepare.ts:121-124). Otherwise every grade run would warn about it once the app saves edits.

## Implementation phases

0. Save the design part of this file to `docs/superpowers/specs/2026-12-01-control-panel-design.md`, then write the detailed task plan (writing-plans) before coding.
1. **Groundwork.**
   - Move the pure parts of `grader/edits.ts` (types, `applyEdits`, `editedComments`, `editsProblem`, `FIRST_MANUAL_NO`) to `grader/apply-edits.ts`, and move `gradeOf` out of `grader/output.ts` into a pure module. Both stay re-exported from their old places, so callers don't change.
   - `writeOutputs` writes each file through temp plus rename, keeps going after one output fails (collecting warnings), and runs under the exercise lock.
   - The lock helper, used in `cli.ts`, `report.ts` and `fetch-mail.ts`.
   - `roster.json` with history in `grader/roster.ts` (`rosterFor(ex)`, import diff) and the message wording above.
   - The `prepare.ts` skip.
   - A data-root override in `grader/paths.ts` for tests (`GRADER_DATA_ROOT`: data folders only; the code stays put).
   - Config: `.gitignore` gets `roster.json`; tsconfig `include` gets `gui`; esbuild becomes a devDependency; `"gui": "tsx gui/server.ts"`; the Playwright `selftest` project also matches `gui/**/selftest.spec.ts` (`testDir` is `./exercises` today, `playwright.config.ts:7,28`).
2. **Server skeleton.** Router, static files, the esbuild bundle, the Host and header checks, the read APIs (overview, exercise, grades, groups, group), SSE events.
3. **Jobs.** The runner (spawn, stream, stop, logs, lock) and the שלבים tab.
4. **Grades tab.**
   - Port the viewer; the edits PATCH; the report rebuild; the publish xlsx on the server; the Excel-changes import and guard.
   - Delete `grades-viewer.html` and the two self-tests that open it: the parity test (`exercises/ex1/selftest.spec.ts:466`) and the publish test (`:596`). Both are replaced by GUI self-tests.
5. **Groups.** The roster page with import diff and editor (moves "from exercise"); the group page with per-exercise membership; the per-exercise fixes; the re-run hints; the הגשות tab.
6. **The rest.** The semester view, the דוחות tab, and the settings page (whether Gmail credentials are set, the roster source, LAN URLs with the WSL hint, a self-test button).
7. **Docs.** CLAUDE.md (the new entry point, roster.json and its history, the grades-viewer section rewritten), the README, `manual-submissions/README.md`; then `codegraph sync`.

## Verification

- `npx tsc --noEmit` and `npm run selftest` (the existing exercise self-tests are unchanged apart from the two viewer tests above).
- New tests in `gui/selftest.spec.ts`, run against a temp data root with fixture results and roster:
  - **Roster:**
    - JSON and xlsx give the same `Roster`;
    - a move from ex2 leaves `loadExerciseRoster('ex1')` unchanged and changes ex2;
    - students.xlsx for ex1 keeps the old group's grade;
    - import diff; validation errors.
  - **Grades tab** (Playwright): remove or add a comment, set a hand grade, dismiss or add a review reason, change a comments-table entry, mark checked. Then check:
    - `grade-edits.json` holds what's expected;
    - the grades shown equal `gradeOf(applyEdits(...))`;
    - the reports were rebuilt.
  - **Excel import:** a grades.xlsx with a removed and an added comment number and a typed grade gives the expected edits; the guard blocks the rebuild until the grader chooses.
  - **Patches:** patches to different groups from two clients both survive; a stale patch for the same group is refused.
  - **Publish xlsx:** headers, merges, and only the comments in use.
  - **Jobs and locks:** a stub command streams lines and is stopped (its process group is gone); arguments off the allowlist are rejected; the lock makes a second writer wait or refuse.
  - **Security:** a wrong Host gets 403; a request that changes something without the custom header gets 403; path traversal gets 404; a preview response carries the sandbox CSP.
- **By hand:**
  - `npm run gui`; open it from the Windows browser at localhost, and from another device on the LAN after the WSL step.
  - From the buttons: `fetch ex3 --no-label`, then `grade ex3 --group <one> --offline`.
  - Edit grades and watch summary.html update.
  - Import ex1's Excel changes and compare with the xlsx.
  - Import groups.xlsx and check the diff; move a student from ex4 on and check that ex1–ex3's students.xlsx don't change.
