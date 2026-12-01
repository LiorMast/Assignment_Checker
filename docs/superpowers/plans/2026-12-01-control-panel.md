# Control Panel (לוח בקרה) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One local-network web app (`npm run gui`) that runs the grading pipeline with buttons, contains the grades viewer, owns the roster (with membership history), edits the per-exercise group fixes, and shows groups and students across exercises.

**Architecture:**
- **Server:** a `node:http` server (`gui/server.ts`, run by tsx) imports the grader modules in-process for reads, edits and report rebuilds. It spawns the existing CLIs as jobs.
- **Browser code:** TypeScript under `gui/client/`, bundled in memory by esbuild at startup. It shares the grader's pure modules (`apply-edits`, `grade`, `comments`, `mail-parse`), so no grading logic is duplicated.
- **Data:** all state stays in the existing files, plus `roster.json`.

**Tech Stack:** Node ≥ 20.12, TypeScript (tsx), esbuild 0.28 (devDependency), ExcelJS, Playwright test runner for self-tests. No other new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-control-panel-design.md`

## Global Constraints

- **Dependencies:** no new runtime dependencies. Only `"esbuild": "^0.28.2"` is added (devDependency). No web framework, no multipart library.
- **Language:** the UI text is Hebrew and the page is RTL (`<html lang="he" dir="rtl">`). Console output is English. Keep the viewer's CSS tokens (`grades-viewer.html:8-24`) and light/dark themes.
- **Network:** listens on `0.0.0.0`, port `--port` > `GUI_PORT` > `5170`. `--local` binds `127.0.0.1`. No password, no login.
- **Allowed Host header:** `localhost`, `127.0.0.1`, `[::1]`, any IPv4 literal, any bracketed IPv6 literal, `os.hostname()`, `${os.hostname()}.local`, and the comma-separated names in `GUI_HOSTS`. Anything else gets 403.
- **Requests that change state** (POST/PUT/PATCH/DELETE) must carry `X-Grader: 1`, or get 403. JSON bodies need `Content-Type: application/json`. No CORS headers anywhere, and OPTIONS gets 405.
- **Student previews** are served with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-modals`. Every file response gets `X-Content-Type-Options: nosniff`.
- **Writes:** every write by the app and by `writeOutputs` goes through `writeFileAtomic` (temp file in the same folder, then rename).
- **Exercise lock:** `results/<ex>/.lock` is taken by `cli.ts` (grade), `report.ts`, `fetch-mail.ts` and the app's rebuild. A lock is stale when its pid is not alive.
- **Timing:** the browser saves about 800 ms after a change; the server rebuilds the reports 5 s after the last save.
- **Paths:** `GRADER_DATA_ROOT` (tests only) moves the data folders and the roster files; code and `exercises/schedule.md` stay at `ROOT`.
- **Roster files:** `roster.json` lives at the data root and is git-ignored. `groups.xlsx` is read only when `roster.json` doesn't exist, or when a file path is passed explicitly.
- **Existing self-tests stay green**, except the two `grades-viewer.html` tests, which Task 14 replaces.
- **After code changes,** run `codegraph sync`.
- **Commits:** the user's rule is "commit only when asked". Ask once before the first commit step whether to commit task by task on branch `ex3-grader`; if they say no, skip every commit step.

## Review Focus

1. **A grading run finishes while the grades tab has changes not yet saved.** The changes must be kept, not lost, and a "תוצאות חדשות – רענון" banner shows. Test in Task 14.
2. **An exercise in the schedule that has no results, no `.groups.json` and no grader** (ex4, ex5a) renders "nothing yet" cards and pages, with fetch allowed and grade disabled, not an error. Test in Task 10.
3. **A CLI run in a terminal holds the lock while a rebuild in the app is due.** The rebuild waits and retries instead of writing. Test in Task 13.
4. **A hand-added zip uploaded with a Hebrew name, spaces, or a non-zip body** is stored under a safe name ending `.zip`; a non-zip body is rejected; an aborted upload leaves no temp file. Test in Task 16.
5. **A roster student with a name but no ID** can be moved and edited (keyed by name), and group names typed as `7` / `cgroup7` are normalized to `cgroup07`. Test in Task 7.

---

## File Structure

```
grader/
  apply-edits.ts      NEW  pure: GradeEdits types, editsProblem, applyEdits, FIRST_MANUAL_NO (moved from edits.ts)
  grade.ts            NEW  pure: gradeOf, feedbackText (moved from output.ts)
  files.ts            NEW  writeFileAtomic, sha256
  lock.ts             NEW  per-exercise lock file
  excel-import.ts     NEW  read changes made in grades.xlsx → grade edits
  roster-file.ts      NEW  pure: roster.json model, validation, history, ops, import diff
  edits.ts            MOD  re-exports apply-edits; loadEdits; saveEdits
  output.ts           MOD  atomic writes, Excel guard, publishWorkbook, uses grade.ts
  roster.ts           MOD  roster.json support, loadRosterFile/saveRosterFile, rosterSource
  paths.ts            MOD  DATA_ROOT
  schedule.ts         MOD  exerciseOrder()
  cli.ts report.ts fetch-mail.ts   MOD  lock; roster-source wording
  prepare.ts calibrate.ts submissions-report.ts   MOD  skip grade-edits.json; wording
gui/
  server.ts           entry + startServer
  http.ts             router, body readers, HttpError, request checks
  files.ts            static/allowlisted file serving
  bundle.ts           esbuild client bundle
  events.ts           SSE hub + file watcher
  status.ts           exercise overview, re-run hints, semester table
  jobs.ts             job argument validation + runner
  rebuild.ts          debounced, locked report rebuilds
  api/grades.ts api/roster.ts api/groups.ts api/jobs.ts api/overview.ts   route registration
  shared/edits-patch.ts   pure, used by client and server
  public/index.html public/app.css
  client/main.ts api.ts dom.ts events.ts
  client/pages/semester.ts exercise.ts steps.ts submissions.ts reports.ts groups.ts group.ts settings.ts
  client/grades/model.ts page.ts pool.ts sync.ts
  test-server.ts test-fixtures.ts                  test helpers
  edits.selftest.spec.ts roster.selftest.spec.ts excel.selftest.spec.ts
  jobs.selftest.spec.ts server.selftest.spec.ts ui.selftest.spec.ts
```

---

## Phase 1: Groundwork

### Task 1: Pure modules and project config

**Files:**
- Create: `grader/apply-edits.ts`, `grader/grade.ts`, `grader/files.ts`
- Modify: `grader/edits.ts` (keep `loadEdits`; move the rest), `grader/output.ts:10-15,226-241`, `package.json`, `tsconfig.json`, `playwright.config.ts:24-29`, `.gitignore`
- Test: existing `exercises/ex1/selftest.spec.ts` ("hand edits" describe)

**Interfaces:**
- Produces:
  - `grader/apply-edits.ts`: `GradeEdits`, `CommentEdit`, `GroupEdits`, `FlagEdit`, `AppliedEdits`, `FIRST_MANUAL_NO = 201`, `editsProblem(data: unknown): string | undefined`, `applyEdits(results, comments, edits?): AppliedEdits`. No `node:` imports.
  - `grader/grade.ts`: `gradeOf(r: StudentResult): number | undefined`, `feedbackText(title: string, r: StudentResult): string` (the body of `output.ts` `feedback()`, keyed on the title). No `node:` imports.
  - `grader/files.ts`: `writeFileAtomic(file: string, data: string | Uint8Array): void` (mkdir -p, write `${file}.${pid}.tmp`, rename; on error unlink the temp and rethrow), `sha256(data: string | Uint8Array): string`.
  - `grader/edits.ts` re-exports everything from `apply-edits`, keeps `loadEdits`, and adds `saveEdits(exercise: string, edits: GradeEdits): void`, which validates with `editsProblem` (throwing on a problem) and writes 2-space JSON plus a newline atomically.
  - `grader/output.ts` re-exports `gradeOf`.

- [ ] **Step 1:** Move the code as listed. Make `output.ts` `feedback()` call `feedbackText(exercise.title, r)`.
- [ ] **Step 2: Config.**
  - Add `"esbuild": "^0.28.2"` to devDependencies and `"gui": "tsx gui/server.ts"` to scripts; run `npm install`.
  - Add `"gui"` to tsconfig `include`.
  - Add `roster.json` to `.gitignore`, under "Student data".
  - Make the selftest project `{ name: 'selftest', testDir: '.', testMatch: /(exercises\/[^/]+\/selftest|gui\/[^/]+\.selftest)\.spec\.ts$/ }`.
- [ ] **Step 3: Verify.** Run `npx tsc --noEmit && npx playwright test --project=selftest --list | tail -1`. Expected: no type errors, and the same test count as before the change (`git stash` to compare if needed).
- [ ] **Step 4:** Run `npx playwright test --project=selftest -g "hand edits|edits file"`. Expected: PASS.
- [ ] **Step 5:** Commit: `refactor: pure edit/grade modules for sharing with the GUI`.

### Task 2: Edits patch (shared by client and server)

**Files:**
- Create: `gui/shared/edits-patch.ts`
- Test: `gui/edits.selftest.spec.ts`

**Interfaces:**
- Consumes: `GradeEdits`, `GroupEdits`, `CommentEdit` from `grader/apply-edits.ts`.
- Produces:
  - `interface EditsPatch { groups?: Record<string, GroupEdits | null>; comments?: Record<string, CommentEdit | null> }`
  - `stableJson(value: unknown): string` (sorted object keys)
  - `diffEdits(before: GradeEdits, after: GradeEdits): { patch: EditsPatch; base: EditsPatch } | undefined`: every changed group/comment key. `patch` holds the after-values (`null` = absent) and `base` the before-values; undefined when nothing changed.
  - `mergeEditsPatch(current: GradeEdits, patch: EditsPatch, base: EditsPatch): { edits: GradeEdits } | { conflicts: EditsPatch }`: a conflict is a key whose current value (`null` when absent) ≠ its base value by `stableJson`; `conflicts` holds the current values of those keys. On success, `null` deletes the key, and empty `groups`/`comments` objects are dropped.

- [ ] **Step 1: Write the failing tests** in `gui/edits.selftest.spec.ts` (`test.describe('edits patch')`):
  - `diffEdits finds changed groups and comments`: before `{version:1, groups:{a:{grade:90}}, comments:{201:{text:'x',points:1}}}`, after `{version:1, groups:{a:{grade:95}, b:{checked:true}}}` → patch `{groups:{a:{grade:95}, b:{checked:true}}, comments:{201:null}}`, base `{groups:{a:{grade:90}, b:null}, comments:{201:{text:'x',points:1}}}`.
  - `diffEdits ignores key order`: `{groups:{a:{grade:1,checked:true}}}` vs `{groups:{a:{checked:true,grade:1}}}` → `undefined`.
  - `merge applies patches to different groups from two devices`: two diffs made from the same start, merged one after the other, both survive.
  - `merge refuses a stale patch for the same group`: returns `conflicts.groups.a` equal to the current value.
- [ ] **Step 2:** Run `npx playwright test --project=selftest gui/edits.selftest.spec.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `gui/shared/edits-patch.ts`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): per-group edits patch with conflict detection`.

### Task 3: Import changes made in Excel

**Files:**
- Create: `grader/excel-import.ts`, `gui/test-fixtures.ts` (with `ex1Results(): StudentResult[]`, the three results of `exercises/ex1/selftest.spec.ts:410-414`; Task 9 adds `makeDataRoot`)
- Test: `gui/excel.selftest.spec.ts`

**Interfaces:**
- Consumes: `applyEdits`, `gradeOf`, `pointsLabel`.
- Produces:
  - `interface ExcelGroupChange { name: string; removed: number[]; added: number[]; grade?: number }`
  - `interface ExcelCommentChange { no: number; text?: string; points?: number }`
  - `interface ExcelChanges { groups: ExcelGroupChange[]; comments: ExcelCommentChange[]; warnings: string[] }` (warnings in Hebrew)
  - `readExcelChanges(file: string, exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): Promise<ExcelChanges>`
  - `isEmptyChanges(c: ExcelChanges): boolean`
  - `excelChangesToEdits(changes: ExcelChanges, edits: GradeEdits | undefined, automatic: StudentResult[]): GradeEdits`

**Algorithm (`readExcelChanges`):**
- Find the sheet named `exercise.sheetName`. Columns come from row 2 by header text: `זהות`, the header starting `ציון`, the one starting `מספרי הערות`, `קבוצה`, `מספר הערה`, `תוכן הערה`, `ניקוד להפחתה`.
- **Rows ≥ 3, grade rows:**
  - The key is the `קבוצה` cell, else `זהות`. Use the first row per key; a later row of the same key whose numbers or grade differ adds a warning.
  - Numbers are a number or a `,`-separated string.
- **Rows ≥ 3, the comments table:** compare text, and points for comments that are not per unit, with `applyEdits(...).comments` → `ExcelCommentChange`.
- **Per applied result** (key `r.group ?? r.id`):
  - `removed` = its flag numbers missing from the sheet; `added` = sheet numbers it lacks that are in the table. Numbers not in the table add a warning and are skipped.
  - Then compute the grade those changes would give (table points for added flags). If the sheet grade is a number and differs from it, or the result is ungraded, set `grade`.
- A result with no row in the sheet adds a warning.
- Only groups with a change are listed.

**`excelChangesToEdits`:** start from a clone of `edits ?? {version:1}`.
- `removed` → `flags[no] = null`.
- `added` → `flags[no] = {}`; for a number that was automatically removed (`null`), delete the `null` instead.
- `grade` → `grade`.
- Comment changes → `comments[no].text/points`.
- The result passes `editsProblem`.

- [ ] **Step 1: Write the failing tests** (`test.describe('excel import')`):
  - **Fixture:** `ex1Results()` with `writeWorkbook` at a temp path. Then edit with ExcelJS:
    - cgroup01: drop `no('BOX_NO_LIST')` from C;
    - 444444442: set C to `${no('NO_RTL')}`;
    - cgroup02: set B to 77;
    - the H cell of comment `no('NO_HEADER')` gets `'נוסח מ-Excel'`.
  - `reads the differences`: `groups` equals `[{name:'cgroup01', removed:[no('BOX_NO_LIST')], added:[]}, {name:'cgroup02', removed:[], added:[], grade:77}, {name:'444444442', removed:[], added:[no('NO_RTL')]}]` (sorted by name); `comments` equals `[{no:no('NO_HEADER'), text:'נוסח מ-Excel'}]`.
  - `the edits reproduce the sheet`: for every group, `applyEdits(results, ex.comments, excelChangesToEdits(...))` gives the sheet's numbers and grades.
  - `a file written by the pipeline has no changes`: `isEmptyChanges` is true.
  - `unknown comment numbers are warnings`: C = `999` gives a warning naming 999, and no change.
- [ ] **Step 2:** Run with `-g "excel import"`. Expected: FAIL.
- [ ] **Step 3:** Implement `grader/excel-import.ts`.
- [ ] **Step 4:** Run `gui/excel.selftest.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: import grade changes made in grades.xlsx in Excel`.

### Task 4: Atomic report writes and the Excel guard

**Files:**
- Modify: `grader/output.ts:22-36` (`writeOutputs`), `:38-56` (`printSummary`), `:94-118`, `:146-224` (workbook writers → buffers)
- Test: `gui/excel.selftest.spec.ts`

**Interfaces:**
- Consumes: `writeFileAtomic`, `sha256` (Task 1); `readExcelChanges`, `isEmptyChanges` (Task 3).
- Produces:
  - `GRADES_HASH_FILE = '.grades-xlsx.sha256'`, kept in the results dir and holding the hash of the last grades.xlsx this code wrote.
  - `writeGradesWorkbook(dir: string, exercise: ExerciseInfo, automatic: StudentResult[], edits: GradeEdits | undefined, overwriteExcel: boolean): Promise<{ written: boolean; reason?: 'open' | 'changed' }>`, decided in this order:
    1. `~$grades.xlsx` exists and `!overwriteExcel` → `open`;
    2. the file exists and its hash ≠ the hash file (or there is no hash file) and `!overwriteExcel` and `readExcelChanges` is not empty → `changed`;
    3. otherwise write the file and the hash.
  - `interface OutputReport extends AppliedEdits { failed: string[]; excelBlocked?: 'open' | 'changed' }`
  - `writeOutputs(dir, exercise, results, options?: { overwriteExcel?: boolean }): Promise<OutputReport>`: every output is attempted. A failure is pushed to `failed` (English, file name plus message), and the rest still run.
  - `printSummary(dir, report: OutputReport)` prints `failed` and, when blocked, `grades.xlsx was not rewritten: it was changed in Excel (import the changes in the GUI, ציונים tab) / it is open in Excel`.
- [ ] **Step 1: Write the failing tests** (`test.describe('excel guard')`), each in `info.outputPath()`:
  - `writes and records the hash`: `written: true`, and the hash file equals `sha256` of the file.
  - `an unchanged file without a hash file is overwritten`: delete the hash file, call again → `written: true`.
  - `a file changed in Excel is kept`: open the written file with ExcelJS, clear the numbers cell of the first group (C3), save → `{written:false, reason:'changed'}`, and the file bytes are unchanged.
  - `an open file is kept`: create `~$grades.xlsx` → `reason: 'open'`.
  - `overwriteExcel writes anyway`.
- [ ] **Step 2:** Run `npx playwright test --project=selftest gui/excel.selftest.spec.ts -g "excel guard"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Switch ExcelJS writes from `xlsx.writeFile` to `writeBuffer()` + `writeFileAtomic`, and every `fs.writeFileSync` in `writeOutputs` to `writeFileAtomic`.
  - `writeWorkbook` keeps its signature (used by the tests).
  - `report.ts` and `reporter.ts` pass the report on to `printSummary`.
- [ ] **Step 4:** Run the excel-guard tests, then `-g "hand edits"`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: atomic report writes; never overwrite a grades.xlsx changed in Excel`.

### Task 5: Publish workbook on the server

**Files:**
- Modify: `grader/output.ts` (add `publishWorkbook`)
- Test: `gui/excel.selftest.spec.ts` (ported from `exercises/ex1/selftest.spec.ts:596-660`)

**Interfaces:**
- Produces: `publishWorkbook(exercise: ExerciseInfo, automatic: StudentResult[], edits?: GradeEdits): Promise<Buffer>`. It reproduces `buildPublishXlsx` (`grades-viewer.html:1647-1694`):
  - one sheet named `exercise.sheetName`, RTL, frozen 2 rows;
  - merges `A1:C1` (title) and `E1:G1` (`טבלת הערות`);
  - row 2 headers: A `זהות`, B `exercise.gradeHeader`, C `מספרי הערות  (מתוך טבלת הערות בצד שמאל)`, E `מספר הערה`, F `תוכן הערה`, G `ניקוד להפחתה`;
  - rows from 3: one per student (`gradeRows`); in the comments table, only the comment numbers some result has after the edits, in table order;
  - widths `[14, 12, 57.86, 17.14, 17.14, 95, 18]`; Arial fonts (11, 12 bold, 16 bold, 11 bold); fills title `FFD9D2E9`, pool title `FFF4CCCC`, header `FFFFF2CC`, pool header `FFFCE5CD`; thin black borders on the used cells;
  - the alignments as in the viewer.
- [ ] **Step 1:** Port the test "the publish download has only the grades and the used comments" to call `publishWorkbook` directly (load the buffer with ExcelJS), keeping all its assertions. Add assertions for the merges and fills.
- [ ] **Step 2:** Run it. Expected: FAIL (not exported).
- [ ] **Step 3:** Implement with ExcelJS.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: publish edition of the grades written on the server`.

### Task 6: Exercise lock

**Files:**
- Create: `grader/lock.ts`
- Modify: `grader/paths.ts` (`DATA_ROOT = process.env.GRADER_DATA_ROOT ? path.resolve(process.env.GRADER_DATA_ROOT) : ROOT`, used by submissionsDir, workDir, resultsDir, manualDir, unzippedDir), `grader/cli.ts:33-58`, `grader/report.ts:17-36`, `grader/fetch-mail.ts:76+` (around the work after argument parsing)
- Test: `gui/jobs.selftest.spec.ts`

**Interfaces:**
- Produces:
  - `interface LockInfo { pid: number; kind: string; at: string }`
  - `lockFile(exercise: string): string` → `resultsDir(exercise)/.lock`
  - `tryLock(exercise: string, kind: string): { release(): void } | { heldBy: LockInfo }`: created with `fs.openSync(file, 'wx')`. An existing lock whose pid is dead (`process.kill(pid, 0)` throws ESRCH) or the current pid's own is removed, and the call retries once. `release` also runs on `process.on('exit')`.
  - `lockedBy(exercise: string): LockInfo | undefined`
  - `busyMessage(exercise: string, info: LockInfo): string` → `ex3 is busy: grade (pid 1234) since 12:03`.
- [ ] **Step 1: Write the failing tests** (`test.describe('exercise lock')`), using `GRADER_DATA_ROOT` through a child process: spawn `tsx -e` scripts via `child_process.execFileSync(process.execPath, [require.resolve('tsx/cli'), '-e', code])` with the env set.
  - `a second lock is refused while the first is held`.
  - `a lock left by a dead process is taken over`: write `.lock` with pid 999999 → `tryLock` succeeds.
  - `npm run report refuses while the exercise is locked`: hold a lock in the test process and run `tsx grader/report.ts ex1` with the same data root → exit code 1, stderr contains `is busy`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `cli.ts` takes `grade` around prepare + spawn, and releases in `finally`.
  - `report.ts` takes `report`.
  - `fetch-mail.ts` takes `fetch`.
  - On `heldBy`, each prints `busyMessage` and returns 1.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: per-exercise lock shared by the CLIs and the GUI`.

### Task 7: Roster file model (pure)

**Files:**
- Create: `grader/roster-file.ts`
- Modify: `grader/schedule.ts` (add `exerciseOrder(): string[]`: schedule keys sorted by publish date)
- Test: `gui/roster.selftest.spec.ts`

**Interfaces:**
- Consumes: `Roster`, `RosterStudent` (type-only from `grader/roster.ts`), `findGroup` from `grader/mail-parse.ts`.
- Produces:
  - `interface RosterGroup { group: string; students: RosterStudent[] }`
  - `interface RosterMove { student: RosterStudent; from: string | null; to: string | null; exercise: string; at: string }`
  - `interface RosterFile { version: 1; importedFrom?: string; importedAt?: string; groups: RosterGroup[]; moves: RosterMove[] }`
  - `studentKey(s: RosterStudent): string` → `s.id || 'name:' + s.name`
  - `class RosterError extends Error {}` (Hebrew messages, shown in the UI)
  - `rosterFileProblem(data: unknown, exercises: string[]): string | undefined` (English). It checks:
    - version 1;
    - groups are normalized `cgroupNN`;
    - IDs are `''` or `/^\d{8,9}$/`;
    - IDs and emails are unique;
    - each move's exercise is in `exercises`, and its `from`/`to` are groups or null.
  - `membershipAt(file: RosterFile, exercise: string, order: string[]): RosterGroup[]`
  - `rosterFromGroups(groups: RosterGroup[]): Roster`. It matches `rosterFromRows`: groups without students are left out, and emails are lower case.
  - `type RosterOp`:
    - `{op:'addGroup'; group}`
    - `{op:'removeGroup'; group}` (empty groups only)
    - `{op:'addStudent'; group; student; exercise}`
    - `{op:'removeStudent'; key; exercise}`
    - `{op:'moveStudent'; key; to; exercise}`
    - `{op:'editStudent'; key; student}`
  - `applyRosterOp(file: RosterFile, op: RosterOp, order: string[], now: string): RosterFile` (pure; throws `RosterError`)
  - `interface RosterDiffItem { key: string; kind: 'newGroup' | 'join' | 'leave' | 'move' | 'correct'; label: string; op: RosterOp }`. Here `op.exercise` is a placeholder (`''`) that the caller fills in.
  - `rosterImportDiff(current: RosterFile, incoming: RosterGroup[]): RosterDiffItem[]`

**Algorithm (`membershipAt`):** start from a deep copy of `file.groups`. Take the moves whose `order.indexOf(move.exercise)` is greater than `order.indexOf(exercise)`, sorted newest first (by exercise index desc, then `at` desc). Undo each one:
- remove the student (`studentKey`) from `to` when `to` is set;
- add `move.student` back to `from` when `from` is set, creating the group if missing.

An exercise not in `order` gets the current membership.

**Ops:**
- `moveStudent`, `addStudent` and `removeStudent` change `groups` and append a move.
- `editStudent` is a correction: it changes the student in `groups` and in every move with the same key. A changed ID must stay unique.
- Group arguments go through `findGroup`. An unknown group throws `RosterError('הקבוצה cgroup99 אינה ברשימה')`.

- [ ] **Step 1: Write the failing tests** (`test.describe('roster file')`). The fixture: groups cgroup01 (A 111111118, B 222222226), cgroup02 (C 333333334), and order `['ex1','ex2','ex3']`.
  - `a move from ex2 keeps ex1's membership`: `moveStudent` B to cgroup02 from ex2 → `membershipAt(…,'ex1')` has B in cgroup01; ex2 and ex3 have B in cgroup02.
  - `a student who joins from ex3 is not in ex1/ex2; one who leaves from ex2 is still in ex1`.
  - `editStudent corrects every exercise`: an email change shows in `membershipAt` for ex1 and in the move's student.
  - `a student without an ID is moved by name` (Review Focus 5): the key is `name:דנה`.
  - `group names are normalized`: `addGroup` with `'7'` → `cgroup07`; an unknown group in `moveStudent` throws `RosterError`.
  - `validation`: a duplicate ID, a bad ID `123`, and a move with exercise `ex9` each give a problem.
  - `import diff`: incoming has D joining cgroup02, C's email changed, cgroup03 new, B gone → items of kinds `join`, `correct`, `newGroup`, `leave` with the matching ops.
  - `rosterFromGroups matches rosterFromRows` for the same students (compare `groups`, `byId`, `byEmail`).
- [ ] **Step 2:** Run `gui/roster.selftest.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: roster.json model with membership history`.

### Task 8: The pipeline reads roster.json

**Files:**
- Modify:
  - `grader/roster.ts:14,44-50,81` (`ROSTER_FILE` on `DATA_ROOT`, plus `ROSTER_JSON`, `loadRosterFile(): RosterFile | undefined` (validated; throws English with the file name), `saveRosterFile(file: RosterFile): void` (validated, atomic), and `rosterSource(): 'roster.json' | 'groups.xlsx' | undefined`);
  - the wording at `grader/fetch-mail.ts:102-103`, `grader/output.ts:52,116`, `grader/calibrate.ts:18`, `grader/submissions-report.ts:19-20`;
  - `grader/prepare.ts:121-122`: skip `grade-edits.json`.
- Test: `gui/roster.selftest.spec.ts`

**Interfaces:**
- `loadRoster(file?: string)`: with a file → that xlsx, as today. Without one → `rosterFromGroups(loadRosterFile().groups)` when `ROSTER_JSON` exists, else `ROSTER_FILE`.
- `loadExerciseRoster(exercise, warn)`: when `roster.json` exists, the base is `rosterFromGroups(membershipAt(file, exercise, exerciseOrder()))`; then `group-members.json` is applied as today.
- **Wording:**
  - console: `Roster roster.json: N group(s)…`;
  - students.xlsx footer: `נוצר מרשימת הקבוצות (roster.json)` / `(groups.xlsx)`;
  - report labels: `לפי כתובת השולח (רשימת הקבוצות)` and `לפי ת"ז במייל (רשימת הקבוצות)`.
- [ ] **Step 1: Write the failing test** `students.xlsx for ex1 keeps the old group's grade`:
  - **Set up a temp data root:** `roster.json` (fixture from Task 7, with B moved to cgroup02 from ex2) and `results/ex1/results.json` holding cgroup01 graded 90 and cgroup02 graded 70.
  - **Run** `tsx grader/report.ts ex1` with `GRADER_DATA_ROOT`.
  - **Expect:** students.xlsx has B with 90 under cgroup01. After moving B from ex1 instead (rewrite roster.json), B has 70.
  - Also: `loadRoster(explicitXlsx)` still reads the xlsx when roster.json exists (copy of the test at `exercises/ex1/selftest.spec.ts:279-294`, run in a data root that has a roster.json).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `gui/roster.selftest.spec.ts`, then the whole `npm run selftest`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: the pipeline reads the app's roster.json with per-exercise membership`.

---

## Phase 2: Server skeleton

### Task 9: HTTP server, security, client bundle, shell page

**Files:**
- Create: `gui/http.ts`, `gui/files.ts`, `gui/bundle.ts`, `gui/server.ts`, `gui/public/index.html`, `gui/public/app.css`, `gui/client/main.ts`, `gui/client/api.ts`, `gui/client/dom.ts`, `gui/test-server.ts`
- Modify: `gui/test-fixtures.ts` (add `makeDataRoot`)
- Test: `gui/server.selftest.spec.ts`

**Interfaces:**
- `gui/http.ts`:
  - `class HttpError extends Error { constructor(status: number, message: string) }`
  - `type Handler = (req: IncomingMessage, res: ServerResponse, params: Record<string, string>) => Promise<void> | void`
  - `class Router { add(method: string, pattern: string, handler: Handler): void; handle(req, res): Promise<boolean> }`: patterns use `:name` and a trailing `*` (`params['*']`).
  - `sendJson(res, status: number, body: unknown): void`
  - `readJson<T>(req, limitBytes = 1_000_000): Promise<T>`
  - `readRaw(req, limitBytes): Promise<Buffer>`
  - `isAllowedHost(host: string | undefined, extra: string[]): boolean` (pure)
  - `checkRequest(req, extraHosts: string[]): HttpError | undefined` (Host check; the `X-Grader` header and JSON type for requests that change state)
- `gui/files.ts`:
  - `safeJoin(root: string, rel: string): string | undefined` (rejects `..`, absolute paths and NUL)
  - `serveFile(res, file: string, opts?: { csp?: string; type?: string; download?: string }): void` (content type by extension, `nosniff`)
- `gui/bundle.ts`: `buildClient(): Promise<string>` (esbuild: entry `gui/client/main.ts`, bundle, `format:'esm'`, `platform:'browser'`, `target:'es2022'`, `write:false`, inline sourcemap). A build error is thrown with esbuild's message.
- `gui/server.ts`:
  - `startServer(opts: { port: number; host: string; dev?: boolean }): Promise<{ url: string; close(): Promise<void> }>`
  - `main()` parses `--port`, `--local`, `--dev` and prints `GUI listening on http://<host>:<port>`, then one line per LAN IPv4 and the WSL hint.
  - **WSL NAT:** `/proc/version` matches `/microsoft/i` and every non-internal IPv4 is in 172.16.0.0/12. The hint:
    - names `%UserProfile%\.wslconfig` with `[wsl2]` / `networkingMode=mirrored`;
    - says to run `wsl --shutdown`;
    - gives `New-NetFirewallRule -DisplayName "Grader GUI" -Direction Inbound -Protocol TCP -LocalPort <port> -Action Allow` (admin PowerShell);
    - points to the README section.
  - Routes in this task: `GET /` → index.html, `GET /app.js` → bundle (rebuilt per request with `--dev`), `GET /app.css`.
- `gui/test-server.ts`: `startTestServer(dataRoot: string): Promise<{ url: string; stop(): Promise<void> }>` spawns `tsx gui/server.ts --port 0 --local` with `GRADER_DATA_ROOT` and waits for the `GUI listening on` line.
- `gui/test-fixtures.ts`: `makeDataRoot(dir: string, opts?: { roster?: boolean }): string` writes:
  - `results/ex1/results.json` (`ex1Results()`);
  - `submissions/ex1/.groups.json` (cgroup01 with a view link, one violation, late);
  - `submissions/ex1/.mail/cgroup01.txt`;
  - `.work/ex1/cgroup01/index.html` (with a `<script>` calling `fetch('/api/overview')`);
  - `results/ex1/screenshots/cgroup01.jpg` (any bytes);
  - the roster fixture.
- `gui/client/dom.ts`: port `$`, `el`, `icon`, `toast`, `numberValue`, `scheduleRender`, `swap` from `grades-viewer.html:930-1030`, typed.
- `gui/client/api.ts`: `api<T>(method: string, path: string, body?: unknown): Promise<T>` adds `X-Grader: 1` and JSON. A non-2xx response throws `ApiError { status; message }` (message from `{error}`).
- `gui/client/main.ts`: a hash router (`#/`, `#/ex/:ex/:tab[/:group]`, `#/groups`, `#/groups/:group`, `#/settings`), a top bar with nav plus a job indicator slot, and placeholder pages.
- **`index.html`:** `lang="he" dir="rtl"`, loads `/app.css` and `/app.js` as a module.
- **`app.css`:** the viewer's tokens and components (`grades-viewer.html:7-315`) plus a top bar and tabs.
- [ ] **Step 1: Write the failing tests** (`test.describe('server')`, `startTestServer` in `beforeAll`):
  - `serves the shell and the bundle`: `/` contains `dir="rtl"`; `/app.js` has status 200 and a JS content type.
  - `a foreign Host is refused`: `Host: evil.example` gets 403; `Host: 192.168.1.20:5170` gets 200.
  - `a change without the header is refused`: `POST /api/jobs` without `X-Grader` gets 403.
  - `path traversal is refused`: `/files/results/ex1/..%2F..%2Fpackage.json` gets 404.
  - `isAllowedHost` unit cases: `localhost:5170`, `[::1]:5170` and `10.0.0.5` are true; `a.b`, `localhost.evil.com` and `undefined` are false.
- [ ] **Step 2:** Run `gui/server.selftest.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Add `/files/results/:ex/*` already here (needed for the traversal test).
- [ ] **Step 4:** Run. Expected: PASS. Then run `npm run gui` and open `http://localhost:5170`: the shell renders RTL with nav.
- [ ] **Step 5:** Commit: `feat(gui): server skeleton, request checks, client bundle`.

### Task 10: Overview API, file serving, change events, semester cards

**Files:**
- Create: `gui/status.ts`, `gui/events.ts`, `gui/api/overview.ts`, `gui/client/events.ts`, `gui/client/pages/semester.ts`
- Modify: `gui/server.ts` (routes), `gui/files.ts` (preview + mail routes)
- Test: `gui/server.selftest.spec.ts`

**Interfaces:**
- `gui/status.ts`:
  - `interface ExerciseOverview { key; title; number; publish: string; due: string; hasGrader: boolean; submitted: number; graded: number; review: number; checked: number; next: 'fetch' | 'grade' | 'review' | 'publish' | 'none'; hints: Hint[] }`
  - `interface Hint { step: 'fetch' | 'grade' | 'report'; group?: string; reason: string }` (Hebrew)
  - `exerciseOverview(key: string): ExerciseOverview` (`title` from the registry, else the schedule; counts from `.groups.json` + manual folders, `results.json` + `applyEdits`)
  - `overview(): ExerciseOverview[]` (schedule order, plus registry keys not in the schedule)
  - `rerunHints(key: string): Hint[]` (the table in the spec; file mtimes)
- `gui/events.ts`:
  - `type JobKind = 'fetch' | 'grade' | 'report' | 'calibrate' | 'selftest'` and `interface JobSummary { id: string; kind: JobKind; exercise?: string; label: string; startedAt: string; endedAt?: string; status: 'running' | 'done' | 'failed' | 'stopped'; exitCode?: number }` (declared here, used by Task 11)
  - `type GuiEvent = { type: 'changed'; what: 'results' | 'edits' | 'roster' | 'submissions' | 'fixes'; exercise?: string } | { type: 'job'; job: JobSummary } | { type: 'job-line'; id: string; line: string } | { type: 'rebuild'; exercise: string; state: 'pending' | 'done' | 'blocked' | 'failed'; message?: string }`
  - `class EventHub { connect(res: ServerResponse): void; broadcast(e: GuiEvent): void }` (SSE, `retry: 2000`, a comment ping every 20 s)
  - `watchFiles(hub: EventHub, intervalMs = 2000): () => void` polls the mtimes of `results.json`, `grade-edits.json`, `.groups.json`, `group-members.json`, `mail-groups.json` and the `manual-submissions/<ex>/` folder for each overview exercise, plus `roster.json`.
- **Routes:**
  - `GET /api/overview` → `{ exercises: ExerciseOverview[]; rosterSource }`
  - `GET /api/events` (SSE)
  - `GET /preview/:ex/:id/*`: served from `workDir(ex)/id`, CSP sandbox; an empty `*` redirects to the manifest's `entry`
  - `GET /files/mail/:ex/:group` (`text/plain; charset=utf-8`)
- **`client/events.ts`:** `onEvent(type, fn): () => void` on one `EventSource('/api/events')`.
- **`pages/semester.ts`:** one card per exercise (dates, counts, next step as a button linking to the exercise tab, hints); "אין עדיין נתונים" when everything is 0; "אין בודק אוטומטי" when `!hasGrader`.
- [ ] **Step 1: Write the failing tests:**
  - `overview counts and next step`: ex1 from the fixture → `submitted 1, graded 2` (ungraded results are not counted), `review ≥ 1`, `next: 'review'`.
  - `an exercise without data` (Review Focus 2): ex4 → all counts 0, `next: 'fetch'`, `hasGrader: false`.
  - `re-run hints`: touch `manual-submissions/ex1/mail-groups.json` after `.groups.json` → a hint `{step:'fetch'}`.
  - `previews are sandboxed`: `/preview/ex1/cgroup01/index.html` has a CSP header containing `sandbox` and not `allow-same-origin`.
  - `events report a change`: connect to `/api/events`, touch `results/ex1/results.json`, receive `{type:'changed', what:'results', exercise:'ex1'}` within 5 s.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): overview, re-run hints, file serving, change events`.

---

## Phase 3: Jobs

### Task 11: Job runner and the שלבים tab

**Files:**
- Create: `gui/jobs.ts`, `gui/api/jobs.ts`, `gui/client/pages/exercise.ts` (tab shell), `gui/client/pages/steps.ts`
- Test: `gui/jobs.selftest.spec.ts`

**Interfaces:**
- Consumes: `JobKind`, `JobSummary`, `EventHub` from `gui/events.ts` (Task 10); `lockedBy`, `busyMessage` (Task 6).
- `interface JobOptions { since?: string; deadline?: string; noLabel?: boolean; group?: string; student?: string; offline?: boolean; workers?: number }`
- `jobArgs(kind: JobKind, exercise: string | undefined, o: JobOptions): { script: string; args: string[] }` throws `HttpError(400, Hebrew)`. The rules:
  - fetch → `grader/fetch-mail.ts <ex> [--since YYYY-MM-DD] [--deadline "YYYY-MM-DD[ HH:mm]"] [--no-label]`; the exercise must be in the schedule.
  - grade → `grader/cli.ts <ex> [--group cgroupNN | --student <8-9 digits>] [--offline] [--workers=N]` with 1 ≤ N ≤ 16; the exercise must be in the registry; the group goes through `findGroup`.
  - report / calibrate → `grader/report.ts|calibrate.ts <ex>` (registry).
  - selftest → `@playwright/test/cli test --project=selftest` with no exercise.
- `class JobRunner`:
  - `constructor(hub: EventHub, resolve = defaultResolve)`, where `resolve(kind, exercise, options) → { file: string; args: string[] }`. The default is `process.execPath` with `require.resolve('tsx/cli')` (or `require.resolve('@playwright/test/cli')` for selftest).
  - `start(kind, exercise, options): JobSummary` throws `HttpError(409)` when a job is running, or when `lockedBy(exercise)` is set (the message comes from `busyMessage`).
  - `stop(id): void` sends SIGTERM to `-pid`, then SIGKILL after 5 s.
  - `list(): JobSummary[]` (the last 20) and `get(id): JobSummary & { lines: string[] }` (at most 5000 lines).
  - Children are spawned with `detached: true`, `env: { ...process.env, FORCE_COLOR: '0' }` and `cwd: ROOT`. Lines go to the hub (`job-line`) and to `results/<ex>/logs/<YYYYMMDD-HHmmss>-<kind>.log` (selftest: `results/logs/`).
- **Routes:** `POST /api/jobs {kind, exercise?, options}` → 202 JobSummary; `GET /api/jobs`; `GET /api/jobs/:id`; `POST /api/jobs/:id/stop`.
- **UI:**
  - `pages/exercise.ts` renders tabs שלבים / ציונים / הגשות / דוחות.
  - `pages/steps.ts` has one card per step with a small Hebrew form:
    - fetch: `מתאריך`, `מועד הגשה` (prefilled from the schedule), `בלי תוויות ב-Gmail`;
    - grade: `רק קבוצה`, `רק סטודנט`, `בלי בדיקה מקוונת`, `מספר תהליכים`;
    - report: no options;
    - calibrate: shown only when `.manual.json` exists (add `hasManual` to `ExerciseOverview`).
  - Each card has a start button, a live log panel (auto-scrolling, monospace, LTR) and עצירה. The top-bar indicator shows the running job.
- [ ] **Step 1: Write the failing tests:**
  - `jobArgs builds the command lines`: grade ex1 `{group:'7', offline:true, workers:4}` → `['ex1','--group','cgroup07','--offline','--workers=4']`; fetch ex4 `{since:'2026-12-03', noLabel:true}` → `['ex4','--since','2026-12-03','--no-label']`.
  - `jobArgs rejects anything off the allowlist`: an unknown kind, grade ex4 (no grader), `--group x;rm`, workers 99, since `2026-13-40`, and a student `12` all throw 400.
  - `a job streams its lines and can be stopped`: a runner with `resolve` → `node -e "let i=0;setInterval(()=>console.log('line '+i++),50)"`. Wait for 3 lines, `stop`, then `status: 'stopped'` and the process group is gone (`process.kill(-pid,0)` throws).
  - `only one job at a time`: a second `start` throws 409.
  - `a locked exercise refuses a job`: through `startTestServer`, hold the lock from a child `tsx -e` process with the same `GRADER_DATA_ROOT`, then `POST /api/jobs {kind:'report', exercise:'ex1'}` → 409 containing `is busy`. In-process tests must never lock or write under the real `ROOT`.
- [ ] **Step 2:** Run `gui/jobs.selftest.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS. **By hand:** run `npm run gui`, then report ex3 from the button; the log streams and the dot in the top bar clears.
- [ ] **Step 5:** Commit: `feat(gui): run the pipeline steps as jobs with live logs`.

---

## Phase 4: Grades tab

### Task 12: Grades model (the viewer's state and ops, pure)

**Files:**
- Create: `gui/client/grades/model.ts`
- Test: `gui/edits.selftest.spec.ts`

**Interfaces:**
- Consumes: `applyEdits`, `gradeOf`, `FIRST_MANUAL_NO` (Task 1).
- Produces:
  - `interface GradesBase { meta: { exercise; title; sheetName; gradeHeader; commentsVersion }; comments: Record<string, Comment>; results: StudentResult[] }` (the exercise's table, as `exercise.comments`)
  - `class GradesModel`:
    - `constructor(base: GradesBase, edits: GradeEdits)`
    - fields `base`, `edits`, `view: GradesView`, `undoStack`, `redoStack`
    - `commit(change: (e: GradeEdits) => void): boolean` (prune, push undo (max 300), rebuild the view; false when nothing changed)
    - `undo()`, `redo()`
    - `ops` with the same names and semantics as `grades-viewer.html:787-899`: `setPoints`, `setDetail`, `remove`, `restore`, `add`, `addNew`, `setGrade`, `setGraded`, `dismiss`, `dismissAll`, `addNote`, `removeNote`, `resetGroup`, `setChecked`, `setCommentText`, `setCommentPoints`, `resetComment`, `addComment` (returns the number), `deleteComment`
    - `replaceKeys(patch: EditsPatch): void` (applies server values without an undo step, used after a conflict or a change from another device)
    - `replaceBase(base: GradesBase): void`
  - `prune(edits, base): GradeEdits` (from `grades-viewer.html:702-720`)
  - `buildView(base, edits): GradesView` (from `:910-936`; uses the shared `applyEdits(base.results, base.comments, edits)`, and `view.comments` = `Object.values(applied.comments)`)
  - `nextManualNo(base, edits): number`
  - `GradesView` = `{ groups: GroupView[]; comments: Comment[]; uses: Map<number, number>; byName: Map<string, GroupView> }`, with `GroupView` fields as in `buildView` (`name`, `r`, `auto`, `ge`, `removed`, `students`, `deducted`, `grade`, `needsReview`, `edited`, `checked`, `haystack`).
- [ ] **Step 1: Write the failing test** `model ops give the edits the old viewer gave`:
  - **Ops**, replaying the viewer test's steps (`exercises/ex1/selftest.spec.ts:466-560`) through `ops` on `ex1Results()`:
    - `setPoints('cgroup01', no('NO_HEADER'), 4)`;
    - `setDetail('cgroup01', no('FEW_BOXES'), 'חסרה 1')`;
    - `remove('cgroup01', no('BOX_NO_LIST'))`;
    - `add('cgroup01', no('NO_RTL'))`;
    - `setCommentText(no('NO_RTL'), 'נוסח חדש')`;
    - `setChecked('cgroup01', true)`;
    - `dismiss('cgroup02', <its reason>, true)`;
    - `setGraded('cgroup02')`;
    - `addNote('cgroup02', 'לבדוק שוב')`;
    - `setGrade('444444442', 95)`;
    - `addComment('הערה ידנית', 3)` → 201;
    - `setCommentPoints(no('NO_HEADER'), 6)`;
    - `add('444444442', 201)`.
  - **Assert** the same `edits.groups.cgroup01.flags`, `checked` and `edits.comments` as at `:557-560`.
  - **Assert** the view grades `[100-4-6-C.NO_RTL.points, 100-C.NO_RTL.points, 95]`.
  - **Assert** that `undo()` removes 201 from 444444442 and `redo()` restores it.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement by porting the viewer code to TS. There is no DOM in this file.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): grades model ported from the viewer, on the shared applyEdits`.

### Task 13: Grades API, rebuilds, Excel import endpoints, downloads

**Files:**
- Create: `gui/rebuild.ts`, `gui/api/grades.ts`
- Test: `gui/server.selftest.spec.ts`

**Interfaces:**
- Consumes: `mergeEditsPatch` (Task 2), `readExcelChanges`/`excelChangesToEdits` (Task 3), `writeOutputs`/`writeGradesWorkbook` (Task 4), `publishWorkbook` (Task 5), `tryLock`/`lockedBy` (Task 6), `saveEdits` (Task 1).
- `class Rebuilder`:
  - `constructor(hub: EventHub, delayMs = Number(process.env.GUI_REBUILD_DELAY_MS) || 5000)`; `startTestServer` sets `GUI_REBUILD_DELAY_MS=300`
  - `schedule(exercise: string): void` (debounced)
  - `runNow(exercise: string, opts?: { overwriteExcel?: boolean }): Promise<OutputReport | 'busy'>`: takes `tryLock(ex,'report')`. When it is held, it returns `'busy'`, and `schedule` retries after `delayMs`. It loads `results.json`, fills `viewUrl` from the manifest as `report.ts:31-33` does, runs `writeOutputs`, and broadcasts `rebuild` (`done`, `blocked` with the Excel reason in Hebrew, or `failed`).
- **Routes:**
  - `GET /api/exercises/:ex/grades` → `{ base: GradesBase, edits: GradeEdits, excel: { open: boolean; changes: ExcelChanges | null } }`. `changes` is computed only when the hash differs, and is null when there is nothing.
  - `PATCH /api/exercises/:ex/edits {patch, base}`:
    - on success → 200 `{ ok: true }`, then `saveEdits` and `rebuilder.schedule(ex)`;
    - on a conflict → 409 `{ conflicts }`.
  - `POST /api/exercises/:ex/excel-import` → merges `excelChangesToEdits` into the current edits, saves, then `runNow(ex, { overwriteExcel: true })`.
  - `POST /api/exercises/:ex/rebuild {overwriteExcel?: boolean}` → `runNow`.
  - `GET /api/exercises/:ex/publish.xlsx` (download `grades_publish_<ex>.xlsx`) and `GET /api/exercises/:ex/grades.xlsx` (download).
- [ ] **Step 1: Write the failing tests** (using the test server):
  - `grades load with the edits`: the GET returns 3 results and `edits.version === 1`.
  - `a patch is saved and the reports are rebuilt`: PATCH `{groups:{cgroup01:{checked:true}}}` with base `{groups:{cgroup01:null}}` → 200. `grade-edits.json` has it, and within 10 s `results/ex1/summary.html` contains `נבדק`.
  - `a stale patch is refused`: the same base again with a different value → 409 with the current `cgroup01`.
  - `the rebuild waits for a CLI holding the lock` (Review Focus 3): hold the lock from a child process (`tsx -e` holding `tryLock` for 8 s) and PATCH. No new summary.html mtime appears while it is held; it does appear within 10 s after release.
  - `Excel changes block the rebuild until imported`: edit `grades.xlsx` as in Task 3. The GET shows `excel.changes.groups.length > 0`. PATCH → the `rebuild` event is `blocked`. POST excel-import → `grade-edits.json` has `flags[BOX_NO_LIST] = null` for cgroup01, and grades.xlsx is rewritten (the hash file matches).
  - `publish download`: 200, content-disposition `grades_publish_ex1.xlsx`, one sheet.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): grades API with per-group saves, locked rebuilds, Excel import`.

### Task 14: Grades tab UI, then retire grades-viewer.html

**Files:**
- Create: `gui/client/grades/page.ts`, `gui/client/grades/pool.ts`, `gui/client/grades/sync.ts`
- Modify: `gui/client/pages/exercise.ts`, `gui/public/app.css`
- Delete: `grades-viewer.html`; `exercises/ex1/selftest.spec.ts:466-594` (parity test) and `:596-…` (publish test, now in Task 5); drop the unused imports (`pathToFileURL`, `Download`, `DATA_SHEET` if unused)
- Test: `gui/ui.selftest.spec.ts`

**Interfaces:**
- Consumes: `GradesModel` (Task 12), `diffEdits`/`EditsPatch` (Task 2), the grades routes (Task 13), `onEvent` (Task 10).
- **`page.ts`:** `renderGradesTab(root: HTMLElement, exercise: string, openGroup?: string): () => void` (returns a cleanup).
  - Port the rendering from `grades-viewer.html` (`renderList`, `renderItem`, `renderStats`, `groupItem`, `setOpen`, `checkAndNext`, `groupBody`, `reviewSection`, `noteRow`, `flagRow`, `removedRow`, `adder`, `gradeLine`, `feedbackText` → shared `feedbackText`, `copyFeedback`, search/sort/filter chips, keyboard shortcuts). Keep every `data-k` attribute and element id the old test used (`#undo`, `#redo`, `#open-pool`, `#pool…`, `.item`, `.head`, `.name`).
  - **Additions:**
    - a screenshot thumbnail (`/files/results/<ex>/screenshots/<file>`) and a "תצוגה מקומית" link (`/preview/<ex>/<id>/`) in each group body;
    - a link to the group page;
    - buttons: download grades.xlsx, גרסה לפרסום, טבלת הערות.
  - **Removals:** import, drop zone, save button, embedded warning.
  - Deep link `#/ex/ex1/grades/cgroup02` opens that group.
- **`pool.ts`:** the comments-table dialog from `:1385-1480`.
- **`sync.ts`:** `class GradesSync`:
  - `constructor(model, exercise, onStatus: (s: 'saving' | 'saved' | 'error' | 'conflict', text: string) => void)`
  - `changed()` debounces 800 ms, then PATCHes `diffEdits(lastSaved, model.edits)`. On 200, `lastSaved` = a clone. On 409, `model.replaceKeys(conflicts)`, update `lastSaved` for those keys, and toast `<group> שונתה במכשיר אחר – נטענה מחדש`.
  - `pending(): boolean`
  - `onRemoteEdits()` reloads the edits when nothing is pending, else after the save.
  - `onNewResults()` shows the banner `תוצאות בדיקה חדשות` with [רענון], which calls `model.replaceBase` and keeps the edits.
  - **Status line:** `נשמר`, then on the `rebuild` event `נשמר · הדוחות עודכנו`. A `blocked` event shows the Excel banner.
- **Excel banner:** "בקובץ grades.xlsx יש שינויים שנעשו ב-Excel", then the list (group: removed/added numbers, grade), then [ייבוא השינויים] (POST excel-import) and [ביטול השינויים ב-Excel] (confirm, then POST rebuild `{overwriteExcel:true}`). When the file is open: "grades.xlsx פתוח ב-Excel – סגרו אותו כדי לעדכן".
- [ ] **Step 1: Write the failing test** `grades tab: edits made in the page are saved and applied`:
  - **Setup:** test server, data root with `ex1Results()`; open `#/ex/ex1/grades`.
  - **Steps:** replay the UI steps of the deleted parity test (`:478-540`, same selectors) without the download/import parts.
  - **Assert** that `grade-edits.json` on disk (poll until it has `comments.201`) equals the edits asserted at `:557-560`.
  - **Assert** that the grades shown (`.item .grade` text per group) equal `gradeOf(applyEdits(...))` from that file.
  - **Assert** no `pageerror`.
- [ ] **Step 2: Write the failing test** `grades tab: new results don't discard changes not yet saved` (Review Focus 1):
  - Hold the PATCH with `page.route('**/api/exercises/ex1/edits', …)` delaying 3 s, change a grade, then touch `results.json` from the test.
  - The banner `תוצאות בדיקה חדשות` appears; after the release the PATCH body contains the grade; after clicking רענון the grade is still shown.
- [ ] **Step 3: Write the failing test** `grades tab: Excel changes banner imports them`:
  - Prepare grades.xlsx as in Task 3 and open the tab.
  - The banner lists cgroup01; click ייבוא השינויים; the cgroup01 flags no longer include BOX_NO_LIST.
- [ ] **Step 4:** Run `gui/ui.selftest.spec.ts`. Expected: FAIL.
- [ ] **Step 5:** Implement page, pool and sync, and the CSS for the added elements.
- [ ] **Step 6:** Run `gui/ui.selftest.spec.ts`. Expected: PASS.
- [ ] **Step 7:** Delete `grades-viewer.html` and the two old tests. Run `rg -n "grades-viewer" --glob '!docs/**'` (expected: only CLAUDE.md, README and manual-submissions/README, fixed in Task 18), then `npx tsc --noEmit && npm run selftest`. Expected: PASS.
- [ ] **Step 8:** Commit: `feat(gui): grades tab replaces grades-viewer.html`.

---

## Phase 5: Groups

### Task 15: Roster API and the groups page (roster editor, import)

**Files:**
- Create: `gui/api/roster.ts`, `gui/client/pages/groups.ts`
- Test: `gui/server.selftest.spec.ts`, `gui/ui.selftest.spec.ts`

**Interfaces:**
- Consumes: Task 7 and Task 8 functions, `exerciseOrder`, `loadRoster(file)` for xlsx parsing.
- **Routes:**
  - `GET /api/roster` → `{ source: 'roster.json' | 'groups.xlsx' | null; file?: RosterFile; current: RosterGroup[]; xlsxNewer: boolean; order: string[]; defaultExercise: string }`. `defaultExercise` is the first of `order` without `results/<ex>/results.json`, else the last.
  - `POST /api/roster/ops { ops: RosterOp[] }` → applies them in order (`applyRosterOp`, `now = new Date().toISOString()`) and saves. Returns the GET body. A `RosterError` → 400 with its message. With no roster.json → 409 `יש לייבא קודם את groups.xlsx`.
  - `POST /api/roster/import/preview`: the body is raw xlsx bytes (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`); an empty body reads `groups.xlsx` from the data root. The server writes the bytes to a temp file and runs `loadRoster(tempFile)`. Returns `{ baseline: boolean; incoming: RosterGroup[]; items: RosterDiffItem[] }`.
  - `POST /api/roster/import/apply { incoming: RosterGroup[]; keys: string[]; exercise: string }`:
    - with no roster.json: baseline `{version:1, importedFrom:'groups.xlsx', importedAt, groups: incoming, moves: []}`;
    - otherwise: recompute `rosterImportDiff`, apply the chosen items' ops with `exercise` filled in, and save.
- **UI (`#/groups`):**
  - Without roster.json: a card "רשימת הקבוצות נקראת מ-groups.xlsx" with [ייבוא] (preview → confirm).
  - With it: a searchable list (group, students, emails), each group linking to `#/groups/<g>`.
  - A [ייבוא מ-groups.xlsx] button (from disk or a file picker) opens a dialog with one checkbox per diff item and a "החל מתרגיל" select (default `defaultExercise`).
  - The warning banner shows when `xlsxNewer`.
  - The group editor (on the group page, Task 16) uses `/api/roster/ops`.
- [ ] **Step 1: Write the failing tests:**
  - **API:**
    - baseline import from the fixture `groups.xlsx` creates roster.json;
    - a second preview after editing the xlsx lists the expected items;
    - apply with one key changes only that;
    - `moveStudent` from ex2 → `GET /api/roster` shows it, and `results/ex1/students.xlsx` after `POST /api/exercises/ex1/rebuild` keeps the old group (reuses Task 8's assertion through HTTP).
  - **UI** `groups page: import and move a student`:
    - import via the button, open cgroup01, move B to cgroup02 "החל מתרגיל ex2";
    - the list shows B under cgroup02;
    - roster.json has one move with `exercise: 'ex2'`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): roster import with diff and editing with membership history`.

### Task 16: Group page, per-exercise fixes, the הגשות tab

**Files:**
- Create: `gui/api/groups.ts`, `gui/client/pages/group.ts`, `gui/client/pages/submissions.ts`
- Modify: `gui/status.ts` (group detail)
- Test: `gui/server.selftest.spec.ts`, `gui/ui.selftest.spec.ts`

**Interfaces:**
- `interface GroupExercise { exercise: string; title: string; members: RosterStudent[]; result?: StudentResult; grade?: number | null; record?: GroupRecord; manual?: { zip?: string; links?: string }; hasMail: boolean; preview?: string; screenshot?: string; keep?: string[]; senders: string[] }`:
  - `result` is the applied result; `grade` is `null` when not graded;
  - `record` comes from `.groups.json`;
  - `keep` comes from `group-members.json`;
  - `senders` are the `mail-groups.json` addresses that point to this group.
- `groupDetail(group: string): { group: string; students: RosterStudent[]; exercises: GroupExercise[] }`. This covers every exercise in `overview()`; `members` comes from `loadExerciseRoster`.
- **Routes:**
  - `GET /api/groups/:group`. An 8–9 digit student ID is accepted as the group too, for split students.
  - `PUT /api/exercises/:ex/group-members { group: string; keep: string[] | null }`: validates that the IDs are roster students of the group; `null` removes the entry; an empty file is deleted.
  - `PUT /api/exercises/:ex/mail-groups { address: string; group: string | null }`: lower-cases the address and validates it as an email; `null` removes it.
  - `PUT /api/exercises/:ex/manual/:id/zip?name=<file>`: the body is raw (≤ 100 MB) and must start with `PK\x03\x04`, else 400 `הקובץ אינו zip`. `:id` goes through `manualFolderId`.
    - The name is sanitized: keep `[\p{L}\p{N}._-]`, replace the rest with `_`, force a `.zip` extension, default `submission.zip`.
    - Written with `writeFileAtomic`. An aborted request removes the temp file (`req.on('aborted')`).
  - `PUT /api/exercises/:ex/manual/:id/links { text: string }` → `links.txt`.
  - `DELETE /api/exercises/:ex/manual/:id` → removes that folder only (`safeJoin` under `manualDir(ex)`).
- **UI:**
  - **`#/groups/:group`:**
    - the students with the editor (add, edit, remove, move "החל מתרגיל");
    - then one block per exercise: grade, members (marked when they differ from the current ones), comments, review reasons, late/violations, view/zip links, mail text (collapsed, from `/files/mail`), screenshot, local preview;
    - [ערוך בציונים] → `#/ex/<ex>/grades/<group>`;
    - a "תיקונים" section: students graded apart (checkboxes), mail senders assigned here (add/remove), hand-added submission (upload zip / paste links / delete);
    - the matching re-run hint button after each fix.
  - **`#/ex/:ex/submissions` (`pages/submissions.ts`):** one row per `.groups.json` record (group, date, late, violations, assigned-by notes, links, earlier mails), linking to the group page; plus manual folders without a record.
- [ ] **Step 1: Write the failing tests:**
  - `group detail across exercises`: GET cgroup01 → its ex1 block has `grade`, `record.late === true`, `hasMail`, `preview`.
  - `split students`: PUT group-members `{group:'cgroup01', keep:['111111118']}` → the file holds it, and the GET shows B as a separate member. An ID not in the group → 400.
  - `mail senders`: PUT `{address:'X@Y.com', group:'cgroup02'}` → the file has `x@y.com`; `rerunHints('ex1')` includes `fetch`.
  - `zip upload with a Hebrew name and spaces` (Review Focus 4): name `הגשה סופית (1).zip` → the file `manual-submissions/ex1/cgroup01/הגשה_סופית__1_.zip` exists. A body `hello` → 400. An aborted upload (destroy the request mid-body) leaves no `*.tmp` in the folder.
  - `links.txt and delete`: after PUT links, the hint is `fetch`; DELETE removes the folder; `DELETE /api/exercises/ex1/manual/..` → 400.
  - **UI** `group page: hand-added zip`: upload through the file input → the block shows the zip name and a "בדיקה של cgroup01" hint button.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): group page across exercises and the per-exercise fixes`.

---

## Phase 6: The rest

### Task 17: Semester table, דוחות tab, settings page

**Files:**
- Create: `gui/client/pages/reports.ts`, `gui/client/pages/settings.ts`
- Modify: `gui/status.ts`, `gui/api/overview.ts`, `gui/client/pages/semester.ts`
- Test: `gui/server.selftest.spec.ts`

**Interfaces:**
- `semesterTable(): { exercises: string[]; rows: { group: string; name: string; id: string; cells: Record<string, { grade: number | null; status: StudentRow['status'] } | null> }[] }`:
  - one row per current roster student, grouped by current group;
  - for each exercise with `results.json`: `studentRows(applied, loadExerciseRoster(ex))`, found by student ID (by name for students without one);
  - `null` when the exercise has no results.
- **Routes:**
  - `GET /api/semester`.
  - `GET /api/exercises/:ex/reports` → the existing files among summary.html, submissions.html, grades.xlsx, students.xlsx, submissions.xlsx, calibration.html, playwright-report/index.html, each with an mtime.
  - `GET /api/settings` → `{ gmail: { user: boolean; password: boolean }; rosterSource; urls: string[]; wslNat: boolean; port: number }`. It reads `.env` keys without values: only whether `GMAIL_USER` and `GMAIL_APP_PASSWORD` are non-empty.
- **UI:**
  - **Semester page:** the table under the cards (sticky header, grade cells colored by status, a click goes to the group page).
  - **דוחות tab:** a list of links (`/files/results/<ex>/<file>`, opening in a new tab) with times.
  - **Settings:** Gmail status, with the `.env.example` instruction when missing; roster source; LAN URLs, with the WSL steps when `wslNat`; a [בדיקה עצמית] button (selftest job).
- [ ] **Step 1: Write the failing tests:**
  - `semester table follows each exercise's membership`: with B moved from ex2, the B row's ex1 cell is cgroup01's grade.
  - `settings never return secrets`: write `.env` with `GMAIL_APP_PASSWORD=abcd efgh` in the data root (`settings` reads `.env` from the data root for testability), then GET → the body doesn't contain `abcd` and `gmail.password === true`.
  - `reports list only existing files`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): semester table, reports tab, settings page`.

---

## Phase 7: Docs and final verification

### Task 18: Documentation and the whole-suite check

**Files:**
- Modify: `CLAUDE.md` (Commands: `npm run gui`; a new "Control panel (gui/)" pipeline section; Hand edits section rewritten for the grades tab; roster.json + history in Fetch/roster bullets; Data section), `README.md` (a "לוח בקרה" quick start plus the WSL LAN setup), `manual-submissions/README.md` (the app writes these files; grade-edits.json from the grades tab)
- Test: whole suite

- [ ] **Step 1:** Update the docs. Remove every remaining `grades-viewer.html` mention; `rg -n "grades-viewer"` must come back empty outside `docs/superpowers/`.
- [ ] **Step 2:** Run `npx tsc --noEmit && npm run selftest`. Expected: all pass. The known timing flake that the old viewer test had under parallel load is now gone; any new flake must be fixed, not ignored.
- [ ] **Step 3:** Check by hand against the real data (no Gmail labelling):
  - `npm run gui`; open the semester page; ex1 shows the Excel banner (its grades.xlsx was edited in Excel).
  - Import the changes, and check that `manual-submissions/ex1/grade-edits.json` has the removals of comment 44 for the two students in the Excel file.
  - Run grade ex3 `--group cgroup58 --offline` from the button and watch the log.
  - Open from another device on the LAN after the WSL step (the user does the Windows part).
- [ ] **Step 4:** Run `codegraph sync`.
- [ ] **Step 5:** Commit: `docs: control panel`.
