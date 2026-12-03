# Exercise 4 comments table – versions

Each version is a file in this folder; `../comments.ts` selects the active one.
Comment numbers stay the same in every version; new comments are appended.
The submission-procedure comments (101+) are shared by all exercises (`grader/protocol-comments.ts`), and so is the AI honeypot (107 `AI_HONEYPOT`, 100 points), so a new trap never renumbers this table.

## v1 (2026-12-03)

First table. It is based on:
- the exercise document (`exercise 4/HW4 Grid Flex MediaQueries BasicJS.docx`);
- the lectures in `exercise 4/lectures/` (JsIntro1, FormElements, Position, Grid, Flexbox);
- last year's ex4 grading table (`exercise 4/last_year_grades_ex4.xlsx`, git-ignored: student IDs).

Last year's comments 59–65 had points in their own column. Comments 1–58 had points in the text column where the grader wrote them, and some had none. Where last year gave points, they are reused. Otherwise the points are proposals, to be tuned in calibration.

No ex4 submission existed when this table was written. It was checked against the reference solution (`exercise 4/ex4Solution`, 100), four variants written the way students write (`exercise 4/ex4Variants/`, 100 each), and about 60 mutated copies with one bug each (`../selftest.spec.ts`).

### Taken from last year

| Last year | Points | This table |
|---|---|---|
| 1: the lotto board isn't complete | 10–20 | 9 `BOARD_INCOMPLETE` 10 (only on clear evidence; otherwise a manual-review reason) |
| 2: the player's money isn't shown | 8 | 35 `NO_MONEY_SHOWN` |
| 3: no check of 6 numbers and one strong | 10 | 15 `NO_VALIDATION` |
| 4: the controls aren't cleared after the draw | 8 | 30 `NOT_CLEARED` |
| 5: the draw's results aren't shown | 8 | 27 `NO_RESULTS` |
| 6: the money isn't updated after each draw | 2 | 37 `MONEY_NOT_UPDATED` |
| 7: a draw is possible without money | 3 | 41 `NO_MONEY_CHECK` |
| 8: the page is unclear | 3 | 2 `UNCLEAR_PAGE` (by hand) |
| 9: the page is messy | 5 | 3 `MESSY_LAYOUT` (by hand) |
| 10, 44, 45, 50, 53–58: prizes not added, or added wrongly | 8, 5, 3, – | 38 `PRIZE_WRONG` 3 per case, at most 8 (cases: 6+strong, 6, 4+strong, a prize for a near miss) |
| 11, 20: the money is set to the prize instead of adding it | 2 | 39 `PRIZE_SET_NOT_ADDED` |
| 12, 63: CSS/JS not in external files | 4, 6 | 54 `CSS_NOT_EXTERNAL` 3 + 55 `JS_NOT_EXTERNAL` 3 (together 6, as 63) |
| 13, 18: 10% of the grade for a clear, tidy, aesthetic page | – | 4 `AESTHETICS` 3 (by hand) |
| 14: the board appears only after a button | 2 | 10 `BOARD_NOT_AT_LOAD` |
| 15: the money appears only after the first draw | 2 | 36 `MONEY_NOT_AT_START` |
| 16: "סיים הגרלות" doesn't disable the game | 3 | 43 `END_NOT_DISABLED` |
| 17: the controls are cleared only by another button | 2 | 31 `CLEAR_BY_BUTTON` |
| 19: the strong number is preselected | 2 | 11 `STRONG_PRESELECTED` |
| 21: numbers outside 1–37 / 1–7 are accepted | 3 | 22 `OUT_OF_RANGE` |
| 22: inline style | 1 | 56 `INLINE_STYLE` (`style="…"` in the HTML files; styles set from JS don't count) |
| 24: the same number can be chosen twice | 5 | 21 `DUPLICATES` |
| 25: more than one strong number | 5 | 20 `TWO_STRONG` |
| 26, 52: `undefined` among the drawn numbers, the draw not shown properly | 2, – | 28 `RESULTS_PARTIAL` 3 (also: the drawn strong or the picks missing, results only in an alert) |
| 27, 31, 32: validation only for some incomplete tickets, or the strong message after the results | 2, 2, 3 | 16 `VALIDATION_PARTIAL` 3 |
| 28: clicks are counted, not chosen numbers | 3 | 19 `COUNTS_CLICKS` |
| 30, 64: more than 6 numbers can be chosen | 2 | 18 `MORE_THAN_SIX` |
| 33: an alert for every drawn number | 3 | 32 `TOO_MANY_ALERTS` (4 or more dialogs in one check) |
| 34: the results are shown before the player finished choosing | 5 | 26 `RESULTS_BEFORE_CHECK` |
| 35: messages about the count while choosing | 2 | 25 `MESSAGES_WHILE_SELECTING` |
| 36: the results above the ticket | 2 | 6 `RESULTS_ABOVE_FORM` (by hand) |
| 37: the controls are cleared after an invalid ticket | 2 | 24 `CLEARED_ON_INVALID` |
| 38, 43: duplicated code | 1, 2 | 5 `DUPLICATE_CODE` 2 (by hand) |
| 40: no message when the money runs out | 2 | 42 `NO_OUT_OF_MONEY_MSG` |
| 41: no win/loss indication | 2 | 29 `NO_OUTCOME` |
| 46: the game doesn't work (errors after a full ticket) | – | 47 `GAME_BROKEN` 30 + a manual-review reason |
| 47: not responsive | – | 51 `NO_MEDIA_QUERIES` 6 |
| 49: sideways scroll on a phone | – | 53 `HORIZONTAL_SCROLL` 3 (375px and 720px) |
| 57: calls to a function that doesn't exist | – | 48 `JS_ERRORS` 1 (only when that scenario also found a bug) |
| 59: the draw is made once at load | 6 | 33 `CONSTANT_DRAW` |
| 60: the draw's range is wrong (no 37, or a strong of 7) | 3 | 34 `DRAW_RANGE` |
| 61: money taken for an invalid ticket | 2 | 23 `CHARGED_ON_INVALID` |
| 62: 300 is taken only on a loss | 2 | 40 `COST_ONLY_ON_LOSS` |
| 65: not submitted | 100 | the 0 in `students.xlsx` ("לא הוגש") |

Not carried over:
- 23 (not in the required format, no points): the submission procedure is the shared table, 101+.
- 42 (the image isn't shown, 1): last year's side notes deducted for missing screenshots ("−2 if there is only one image", "a point if only some images are shown"). This year that is 57 `NO_SCREENSHOTS` / 58 `FEW_SCREENSHOTS`.
- 51 (the duplicates message shouldn't mention the strong number): a wording detail, left to the grader.

### New this year

From the exercise document:
- 12 `NO_END_BUTTON` 5, 13 `NO_AUTO_BUTTON` 5, 14 `BUTTON_NAMES` 1: the three buttons by name.
- 17 `NO_COMPLETE_MESSAGE` 2: an incomplete ticket is refused without telling the player.
- 44 `END_NO_MESSAGE` 2: "סיים הגרלות" shows no final message.
- 45 `AUTO_INVALID` 3: "מזל אוטומטי" doesn't fill 6 distinct numbers in 1–37 and a strong in 1–7, doesn't replace the current picks, or fills the same ticket twice.
- 46 `AUTO_STILL_ACTIVE` 2: "מזל אוטומטי" still fills the ticket after the game ended.
- 49 `TABLES_USED` 5: "אין לעשות שימוש בטבלאות כלל".
- 50 `NOT_FLEX_GRID` 6: no flex/grid on the page, or boxes placed side by side with float.
- 52 `ONE_LAYOUT` 4: media queries that don't change the layout (only colours or fonts). Never together with 51.
- 57 `NO_SCREENSHOTS` 3, 58 `FEW_SCREENSHOTS` 1: the zip of three screenshots (smartphone, tablet, desktop).

By hand only:
- 1 `AI_GENERATED` 100.
- 7 `BONUS_FULL` −5 and 8 `BONUS_PARTIAL` −3: the bonus for win and loss animations ("עד 5 נקודות"). The grade can go above 100 (`gradeOf`). When the animations that run after a win and after a loss differ, the grader adds the review hint "בונוס? …" so the grader looks at them.

The AI honeypot is the shared 107 (`../honeypot.ts`: seven tokens hidden in two white 1pt paragraphs of the document).

### Thresholds to calibrate on the real submissions

| Comment | Threshold |
|---|---|
| `NO_VALIDATION` / `VALIDATION_PARTIAL` | Three tickets are tried, each in a fresh load: empty, 5 numbers + strong, 6 numbers without a strong. Two or more drawn is `NO_VALIDATION`; one is `VALIDATION_PARTIAL`. |
| `TOO_MANY_ALERTS` | 4 or more alerts or `<dialog>`s in one check. |
| `RESULTS_PARTIAL` | The drawn strong found only through the money (not in the text or on the board), the picks shown neither in the text nor left on the board, `undefined`/`NaN` in the round's text, or the draw found only in an alert. |
| `NO_OUTCOME` | The texts a loss and a win add, with the digits removed, are the same, and so are the animations that ran. |
| `DRAW_RANGE` | `Math.random` returns 1−1e−7 (and 1e−7) after five fixed middles; the draw must then include 37 (and 1). Skipped when a check makes more than 14 random calls (a shuffle). |
| `CSS_NOT_EXTERNAL` | No own stylesheet with rules, or any `<style>` tag in the page (last year's comment 12 accepted internal CSS, comment 63 did not). |
| `JS_NOT_EXTERNAL` | 100+ characters of code in `<script>` tags without `src`. Handlers in attributes (`onclick="pick(3)"`) are allowed: the lecture teaches them. |
| `NO_SCREENSHOTS` / `FEW_SCREENSHOTS` | Images in the submission that the page never loads and that no HTML/CSS/JS file names. A `screenshots.zip` inside the zip is unpacked by `prepare`. |
| `ONE_LAYOUT` | Between 1920px and 375px: the same numbers per row on the board, the same above/beside relations between the board, the strong board, the buttons and the end button, and the same layout declarations from width media queries. |
