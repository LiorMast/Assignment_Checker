# Online grades sheet: publish, sync, settings

## Context

The course's real grades live in a Google Sheet (test copy: `1StVbm9aG4FwgWzYSjNG5bql_KVbgWD24WAWNXKW12uY`, "Copy of ציוני מטלות תשפ"ז צד לקוח"). Today the grader downloads `publish.xlsx` from the grades tab and someone uploads it by hand. Staff then edit the sheet directly, so it drifts from the local data. Examples found in ex3: cgroup59 is 92 with comment 20 online but 91 with 20,50 locally, and cgroup60 is 70 online but 66 locally.

The goal is for the control panel to publish an exercise straight to that sheet, and to sync local grades from it. **The sheet is the source of truth**: sync makes the local data match the sheet, and publish never overwrites online edits that haven't been synced.

**What the sheet looks like (read with the Sheets connector).** It has one tab per exercise, named `ציוני מטלה N` (= `ExerciseInfo.sheetName`), and it is exactly the output of `publishWorkbook` (`grader/output.ts:293`):
- RTL, 2 frozen rows; merges A1:C1 (the title) and E1:G1 ("טבלת הערות").
- Row 2 headers: זהות / ציון מטלה N / מספרי הערות (…), then מספר הערה / תוכן הערה / ניקוד להפחתה in E–G. Column D is empty.
- One row per student ID (group members repeat the group's row). B holds the grade value (not a formula); C holds `29` or `"39,41,101"`.
- E–G hold only the comments in use. Points are numbers or labels such as `"5 לכל פריט (עד 10)"`; hand comments are 201+.
- Colours and column widths are the publish template's (D9D2E9, F4CCCC, FFF2CC, FCE5CD; widths 97/83/404/119/119/664/125 px).

**Decisions made with the user:** Google access goes through a **service account** (JSON key file, sheet shared with its email). **Publish refuses** when the sheet changed since the last publish or sync, and asks for a sync first.

## Design

### 1. Settings (data root, git-ignored)
- New `grader/settings.ts`: reads and writes `settings.json` in `DATA_ROOT` (`{ onlineSheet?: string; lastYearSheet?: string }`, written with `writeFileAtomic`). It also has `spreadsheetIdOf(urlOrId)`, which takes the id from `/spreadsheets/d/<id>` or a bare id, and returns undefined when the input is invalid.
- The service-account key goes in `DATA_ROOT/google-service-account.json`. Add both files to `.gitignore`.
- API (`gui/api/overview.ts`):
  - `GET /api/settings` adds `online: { sheet, lastYearSheet, key: { present, email } }`. The key's `client_email` is shown so the user knows who to share the sheet with; the private key never leaves the server.
  - `PUT /api/settings` (JSON, `X-Grader`) validates both links with `spreadsheetIdOf` (400 in Hebrew when invalid) and broadcasts `changed: settings`.
  - `POST /api/settings/online-check` opens the sheet. It returns its title, or a Hebrew error ("שתפו את הגיליון עם <email> כעורך").
- Settings page (`gui/client/pages/settings.ts`) gets a new card **"מיקום פרסום מקוון"**:
  - a link input with a save button and a "בדיקת חיבור" button;
  - the key status, with Hebrew setup steps when the key is missing;
  - a second field **"ציוני השנה שעברה"** for last year's spreadsheet link.

### 2. Google Sheets client (no new dependency)
New `grader/google-sheets.ts`:
- `accessToken()`: a service-account JWT (RS256 via `node:crypto` `createSign`), POSTed to the token URL, scope `spreadsheets`. The token is cached until it expires.
- A few REST calls through `fetch`: `tabs(id)` (`spreadsheets.get`, fields `sheets.properties`), `readTab(id, title)` (`values.get` `'<title>'!A1:G`, `UNFORMATTED_VALUE`) and `batchUpdate(id, requests)`.
- The base URLs come from `GRADER_SHEETS_API` and `GRADER_GOOGLE_TOKEN_URL` (tests only, like `GRADER_SCHEDULE_FILE`).
- Errors become Hebrew `HttpError`s: 403 means "not shared with <email>", 404 means "no such spreadsheet", a network failure means "no connection".
- A tab is matched by its trimmed title (last year's workbook has `" ציוני מטלה 6"` with a leading space).

### 3. One publish grid, shared by the xlsx and the online tab
- Pull the content of `publishWorkbook` into a pure `publishGrid(exercise, automatic, edits)` in `grader/output.ts`. It returns `{ title, gradeHeader, rows: [id, grade, numbers][], table: [no, text, pointsLabel][] }`, built with `gradeRows` and `idCell`.
- `publishWorkbook` keeps its styling and fills cells from the grid.
- New pure `grader/online-sheet.ts` holds:
  - `publishRequests(grid, sheetId, oldRowCount)`: `updateCells` for A1:C and E1:G (values **and** formats), padded with blank rows up to the old row count so leftover rows are cleared. Column D and columns H onward are never touched.
  - when the tab is new: `addSheet` (RTL, `frozenRowCount` 2, placed after the highest `ציוני מטלה K` with K < N), `mergeCells`, and column widths.
  - the colours and fonts as constants taken from the existing tab (the same values as `publishWorkbook`).

### 4. Comparing a sheet with local data (shared with the Excel import)
- Move the pure part of `readExcelChanges` (`grader/excel-import.ts:126-229`) to a new `grader/sheet-changes.ts`: `compareSheet(grid, exercise, base, current)`. `excel-import.ts` keeps the ExcelJS reading and the hidden-sheet merge base, and passes a grid in. The types become `SheetChanges` / `SheetGroupChange` / `SheetCommentChange`, and `excelChangesToEdits` becomes `changesToEdits`. Update the importers: `grader/output.ts`, `gui/api/grades.ts`, `gui/client/grades/page.ts`, `gui/excel.selftest.spec.ts`.
- Additions that the online sheet needs (they are harmless for Excel):
  - **Rows per student, no group column.** A result's rows are found by its `gradeRows` IDs. When the students' rows disagree, that is a Hebrew warning and the group is skipped. IDs on the sheet that match no result are a warning.
  - **New hand comments online** (a number not in the local table, 201+) become a comment change `{ no, text, points, added: true }`. The points are the number, or 0 with a warning when the cell holds a label. Groups may then use these comments.
  - **Clearing a hand grade**: when the local result has `manualGrade` but the sheet's grade equals the computed one, the change is `clearGrade: true`, and `changesToEdits` deletes `group.grade`.
- Sync compares the online tab with the **current** local data (applied edits). The sheet wins, so local changes made since the last publish are replaced. The preview lists them before anything is applied.

### 5. Guard: what was last published or synced
- `results/<ex>/.online-sheet.json` holds `{ spreadsheetId, title, grid, at }`: the normalized A1:G values (trimmed strings, trailing empty rows dropped) as last written by publish or read by sync.
- **"Changed online"** means the current online grid differs from the snapshot. With no snapshot (or a different spreadsheet), an existing tab counts as changed unless it already equals what publish would write. That forces a first sync for ex1–ex3, which were uploaded by hand.

### 6. Server routes (`gui/api/online.ts`, registered in `gui/server.ts`)
- `GET /api/exercises/:ex/online` returns `{ configured, url (link to the tab's gid), tabExists, changedOnline, changes: SheetChanges | null }`. This is the sync preview; it is loaded on demand, not with every grades load.
- `POST /api/exercises/:ex/online/sync`:
  - takes the same `lockedBy` → 409 BUSY check as `excel-import`;
  - recomputes the changes, saves `changesToEdits(...)` with `saveEdits` and broadcasts `edits`;
  - writes the snapshot from the online grid and runs `rebuilder.runNow` (no `overwriteExcel`).
- `POST /api/exercises/:ex/online/publish`:
  - with no setting → 400; when changed online → **409 `{ changedOnline: true, changes }`**;
  - otherwise it builds `publishGrid` and runs `publishRequests` through one `batchUpdate`, re-reads the tab, saves the snapshot, and returns `{ url, rows }`.

### 7. Grades tab (`gui/client/grades/page.ts`)
- New buttons in `.actions` next to "גרסה לפרסום": **"פרסום מקוון"** and **"סנכרון מהגיליון"**. They are disabled with a tooltip when no link is set; the setting comes from `GET /api/settings`.
- A banner like the Excel box (`renderExcel`, lines 778–841) is generalized into one `renderChanges(box, title, changes, buttons)` used by both:
  - Sync opens the preview, with "החלת השינויים מהגיליון" and "ביטול" buttons.
  - A refused publish shows the same banner, headed "בגיליון המקוון יש שינויים שלא סונכרנו – סנכרנו לפני פרסום".
- Applying goes through `sync.fromExcel`, renamed `fromServer` (`gui/client/grades/sync.ts:224`), so pending saves and the reload behave as they do for the Excel import.
- A successful publish shows a toast with a link to the tab.

### 8. Last year's grades (for building new exercises)
- `npm run last-year -- exN` (`grader/last-year.ts`, a `package.json` script) reads the `ציוני מטלה N` tab of `settings.lastYearSheet` through the service account. It writes `exercise N/last_year_grades_exN.xlsx`, the name already used for ex3 and ex4.
- Add `exercise */last_year_grades_*.xlsx` to `.gitignore`.
- CLAUDE.md "Adding an exercise": first get last year's grades with this command (or read the sheet with the Sheets connector).

### 9. Docs
- Commit this design as `docs/superpowers/specs/2026-12-05-online-sheet-design.md`.
- Update CLAUDE.md: pipeline step 5 (online publish and sync, the guard, the snapshot file), the control panel's settings and routes, the Data section (`settings.json`, the key file) and the test-only env vars.

## Critical files
- New: `grader/settings.ts`, `grader/google-sheets.ts`, `grader/online-sheet.ts`, `grader/sheet-changes.ts`, `grader/last-year.ts`, `gui/api/online.ts`, `gui/test-sheets.ts` (a fake Sheets/token HTTP server), `gui/online.selftest.spec.ts`.
- Changed: `grader/output.ts` (`publishGrid`), `grader/excel-import.ts` (uses `compareSheet`), `gui/api/overview.ts` (settings), `gui/api/grades.ts`, `gui/server.ts`, `gui/client/pages/settings.ts`, `gui/client/grades/page.ts`, `gui/client/grades/sync.ts`, `gui/events.ts` (the `settings` event), `.gitignore`, `package.json`, `CLAUDE.md`.

## Verification
1. `npx tsc --noEmit`.
2. New `gui/online.selftest.spec.ts`. The server runs on a temp data root with `GRADER_SHEETS_API` and `GRADER_GOOGLE_TOKEN_URL` pointing at `gui/test-sheets.ts`: an in-memory spreadsheet that checks the JWT signature with a key pair made in the test and applies `addSheet`, `updateCells` and `mergeCells`. The cases:
   - settings PUT/GET and bad links;
   - publish into a new tab: the values equal `publishGrid`, the tab is placed after its predecessor, and D and H+ are left alone;
   - editing the fake online and then publishing gives 409 with changes;
   - sync covers a removed comment, a typed grade, a cleared grade, a new 201 comment, and students that disagree (warning);
   - after a sync, publish succeeds.
3. `gui/excel.selftest.spec.ts` keeps passing unchanged, which shows the refactor of the shared comparison kept the Excel behaviour.
4. `npm run selftest`.
5. A live check against the test sheet, after the user adds the key and shares the sheet:
   - set the link in settings, then "בדיקת חיבור";
   - on ex3, "סנכרון מהגיליון" should list cgroup59 (comment 50 removed) and cgroup60 (grade 70); apply it;
   - "פרסום מקוון" → read the tab back with the Sheets connector and compare;
   - edit a cell online → publish is refused → sync → publish;
   - publish ex4 → a new tab "ציוני מטלה 4" appears after tab 3, with the same formatting.
6. `codegraph sync`.

## Decisions made while building

- **The sheet's grade wins online** (`compareSheet(..., { sheetGrades: true })`). The Excel import treats a grade cell that was left unchanged as "follows the comments". Online, that rule never settles: once synced, the next sync would read the same cell as a typed grade. Online, every grade is taken as it is. A grade that differs from what the comments give becomes a hand grade; one that matches them again clears it.
- **Blocking content.** Some sheet content has no local form: students of one group graded differently, a number that is no comment, a grade out of range. It is `SheetChanges.blocking`. A sync applies the rest but saves no snapshot, so publishing stays refused until that content is fixed in the sheet and nothing is written over it.
- **Rows the app has no data for are kept.** A publish keeps online rows whose ID has no local result (e.g. a student the staff added by hand), with the comments they use (`keepOnlineRows`).
- **A new tab gets its own sheetId**, chosen before the request, so adding and filling the tab is one `batchUpdate`.

## Found in the live test (2026-12-05)

- **The tab is read as shown, not as raw values.** In ex2, cgroup51's cell "205,105" is stored by Sheets as the number 205105 with a thousands format. `readTab` asks for FORMATTED_VALUE, and `shownValue` turns plain numbers back into numbers.
- **Points changed in the tab's table now count in the grade the comments give.** Before this, 207417445 (ex1) was synced without its hand grade of 91, and publishing wrote 88.
- **Comments no student has are dropped from the tab's table** (the user's call, after ex1 lost such rows in the test): the table lists only the comments in use, including those used by rows kept from the sheet.
- **A group's student with no row in the tab** (ex2 cgroup69: 324188234) is a warning, since publishing adds the row.
- After these fixes, a sync followed by a publish of ex1–ex3 kept every grade. Only cosmetic cells changed: comment numbers sorted, one per-item points label now includes its limit, and the ex2 row mentioned above was added. A new tab (ex4) came out with the same layout and formatting as the course's tabs.
