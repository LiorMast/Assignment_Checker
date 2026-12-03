import fs from 'node:fs';
import path from 'node:path';
import { applyEdits } from '../../grader/apply-edits';
import { expect, openSite, test } from '../../grader/fixtures';
import { gradeOf } from '../../grader/grade';
import { Grader } from '../../grader/grader';
import { checkHoneypot, findHoneypot, patternOf, plantToken } from '../../grader/honeypot';
import { ROOT } from '../../grader/paths';
import { checkProtocol } from '../../grader/protocol';
import type { PROTOCOL_C } from '../../grader/protocol-comments';
import type { StudentResult, Submission } from '../../grader/types';
import { exercises } from '../registry';
import { gradeEx4 } from './checks';
import { C } from './comments';
import { playGame } from './game/scenarios';
import {
  diagnoseMoney,
  drawCandidates,
  extractRuns,
  parseAmounts,
  prizesFor,
  rangeExtra,
  rangeScript,
  rangeVerdict,
  RANGE_HI,
  RANGE_LO,
} from './game/rules';
import { gameOptions } from './game/session';
import { HONEYPOT } from './honeypot';

/**
 * Grades the reference solution (exercise 4/ex4Solution, a lotto game written from the exercise
 * document), four variants written the way students write (other controls: cells built by JS,
 * selects, number inputs, buttons with onclick) and mutated copies, and asserts the exact set of
 * comments: the grader must not be too strict (each gets 100) and each check must catch what it is
 * meant to catch without cascading into other comments. The network is blocked; Math.random and
 * the clock are seeded by the game driver, so every run plays the same games.
 * The honeypot cases are generated from exercises/ex4/honeypot.ts, so a new trap is tested as is.
 */

gameOptions.blockNetwork = true;

type Edit = [from: string | RegExp, to: string]; // strings are replaced everywhere
type Key = keyof typeof C | keyof typeof PROTOCOL_C;

interface Case {
  name: string;
  /** Edits per file, relative to the site root. */
  edits?: Record<string, Edit[]>;
  /** Runs after the edits, e.g. to add, move or delete files. */
  setup?: (dir: string) => void;
  expected: Key[];
  grade?: number;
  /** The case is expected to ask for manual review (with this text, when given). */
  review?: boolean | string;
  /** Expected to be left ungraded (the game could not be played). */
  ungraded?: boolean;
  /** Start from a variant (exercise 4/ex4Variants/<name>) instead of the reference solution. */
  from?: 'cells' | 'selects' | 'inputs' | 'buttons';
  /** Text the detail of each listed comment must contain. */
  /** Text the flag's detail contains, or a pattern it matches. */
  detail?: Partial<Record<Key, string | RegExp>>;
}

const SOLUTION = path.join(ROOT, 'exercise 4', 'ex4Solution');
const VARIANTS = path.join(ROOT, 'exercise 4', 'ex4Variants');
const DOC = path.join(ROOT, 'exercise 4', 'HW4 Grid Flex MediaQueries BasicJS.docx');
const HTML = 'index.html';
const JS = 'js/lotto.js';
const CSS = 'css/style.css';

// Pieces of the reference's lotto.js that the mutations change.
const VALIDATION = '    if (picked.length !== 6 || myStrong === 0) {\n        showMessage("יש לבחור בדיוק 6 מספרים ומספר חזק אחד לפני בדיקת ההגרלה.");\n        return;\n    }\n';
const NO_MONEY_REFUSAL = '    if (money < TICKET_PRICE) {\n        endGame("אין לך מספיק כסף להגרלה נוספת.");\n        return;\n    }\n';
const AUTO_END = '\n    if (money < TICKET_PRICE) {\n        endGame("נגמר לך הכסף להגרלות.");\n    }\n';
const DRAW = '    // A new draw for every ticket\n    const drawn = differentNumbers(6, 37);\n    const strong = randomNumber(7);\n';
const SHOW_RESULTS = '    showResults(drawn, strong, picked, myStrong, prize);\n';
const RESET_AFTER_CHECK = '    updateMoney();\n    ticket.reset();\n';
const MONEY_LINE = 'money = money - TICKET_PRICE + prize;';
const OUTCOME = `    if (prize > 0) {
        outcome.textContent = "כל הכבוד! זכית ב-" + prize + " ₪";
        results.classList.add("win");
    } else {
        outcome.textContent = "לא זכית הפעם, נסה שוב!";
        results.classList.add("lose");
    }
`;
const PRIZES = `    if (hits === 6 && strongHit) {
        return 1000;
    }
    if (hits === 6) {
        return 600;
    }
    if (hits >= 4 && strongHit) {
        return 400;
    }
`;
const END_LISTENER = 'endButton.addEventListener("click", function () {\n    endGame("המשחק הסתיים לבקשתך.");\n});\n';
const DISABLE_ALL = '    const controls = ticket.querySelectorAll("input, button");\n    controls.forEach(function (control) {\n        control.disabled = true;\n    });\n';
const GAME_OVER_GUARD = '    if (gameOver) {\n        return;\n    }\n';
const MEDIA = /\/\* Tablet and smartphone[\s\S]*$/;
const PRIZE_LIST = /<ul>[\s\S]*?<\/ul>/;

const cases: Case[] = [
  { name: 'reference solution', expected: [], grade: 100, review: 'בונוס' },
  { name: 'variant: cells built by JS, one listener, confirm() on end, money in localStorage', from: 'cells', expected: [], grade: 100 },
  { name: 'variant: selects with placeholders, <dialog> messages, a shuffle prepared in advance', from: 'selects', expected: [], grade: 100 },
  { name: 'variant: number inputs, alerts, results shown on animationend, a busy-wait', from: 'inputs', expected: [], grade: 100 },
  { name: 'variant: buttons with onclick, the draw shown only on the board', from: 'buttons', expected: [], grade: 100 },

  // AI honeypot: one full game with a planted token (the other tokens: the fast tests below).
  {
    name: `AI honeypot planted in the code: ${HONEYPOT.tokens[0].text}`,
    setup: (dir) => plantToken(dir, HTML, HONEYPOT.tokens[0]),
    expected: ['AI_HONEYPOT'],
    grade: 0,
    review: true,
  },

  // Validation of the ticket.
  { name: 'no validation at all', edits: { [JS]: [[VALIDATION, '']] }, expected: ['NO_VALIDATION'] },
  { name: 'validation of the six only', edits: { [JS]: [['picked.length !== 6 || myStrong === 0', 'picked.length !== 6']] }, expected: ['VALIDATION_PARTIAL'] },
  { name: 'an incomplete ticket is refused without a message', edits: { [JS]: [[VALIDATION, VALIDATION.replace(/ {8}showMessage\(.*\n/, '')]] }, expected: ['NO_COMPLETE_MESSAGE'] },
  {
    name: 'an incomplete ticket costs money',
    edits: { [JS]: [[VALIDATION, VALIDATION.replace('        return;', '        money = money - TICKET_PRICE;\n        updateMoney();\n        return;')]] },
    expected: ['CHARGED_ON_INVALID'],
  },
  { name: 'an incomplete ticket is cleared', edits: { [JS]: [[VALIDATION, VALIDATION.replace('        return;', '        ticket.reset();\n        return;')]] }, expected: ['CLEARED_ON_INVALID'] },
  { name: 'seven numbers are accepted', edits: { [JS]: [['picked.length !== 6 || myStrong === 0', 'picked.length < 6 || myStrong === 0']] }, expected: ['MORE_THAN_SIX'] },
  { name: 'the strong numbers are checkboxes', edits: { [HTML]: [['type="radio" name="strong"', 'type="checkbox" name="strong"']] }, expected: ['TWO_STRONG'] },
  {
    name: 'clicks are counted instead of numbers',
    from: 'cells',
    edits: {
      'script.js': [
        ['let selected = [];', 'let selected = [];\nlet clicks = 0;'],
        ['    const n = Number(e.target.dataset.num);\n    if (selected.includes(n)) {', '    clicks++;\n    const n = Number(e.target.dataset.num);\n    if (selected.includes(n)) {'],
        ['} else if (selected.length === 6) {', '} else if (clicks > 6) {'],
        ['if (selected.length !== 6 || strong === 0) {', 'if (clicks !== 6 || strong === 0) {'],
        ['function clearBoard() {\n    selected = [];', 'function clearBoard() {\n    selected = [];\n    clicks = 0;'],
        ['    strong = Math.floor(Math.random() * 7) + 1;\n    strongBoard', '    clicks = 6;\n    strong = Math.floor(Math.random() * 7) + 1;\n    strongBoard'],
      ],
    },
    expected: ['COUNTS_CLICKS'],
  },
  {
    name: 'the same number twice is accepted',
    from: 'selects',
    edits: { 'js/game.js': [['    if (new Set(mine).size !== 6) {\n        message("אסור לבחור אותו מספר פעמיים");\n        return;\n    }\n', '']] },
    expected: ['DUPLICATES'],
  },
  {
    name: 'numbers out of range are accepted',
    from: 'inputs',
    edits: { 'lotto.js': [[/ {4}if \(nums\.some\(\(n\) => n < 1[\s\S]*?\n {4}\}\n/, '']] },
    expected: ['OUT_OF_RANGE'],
  },
  {
    name: 'an alert on every choice',
    edits: { [JS]: [[/$/, '\nticket.addEventListener("change", function () {\n    alert("בחרת " + chosenNumbers().length + " מספרים");\n});\n']] },
    expected: ['MESSAGES_WHILE_SELECTING'],
  },

  // The draw and its results.
  {
    name: 'a draw is shown while choosing',
    edits: {
      [JS]: [
        [
          /$/,
          '\nticket.addEventListener("change", function () {\n    if (chosenNumbers().length === 6) {\n        showResults(differentNumbers(6, 37), randomNumber(7), chosenNumbers(), chosenStrong(), 0);\n    }\n});\n',
        ],
      ],
    },
    expected: ['RESULTS_BEFORE_CHECK'],
  },
  { name: 'no results on the page', edits: { [JS]: [[SHOW_RESULTS, '']] }, expected: ['NO_RESULTS'] },
  {
    name: 'the drawn strong is not shown',
    edits: { [JS]: [['    setTimeout(function () {\n        addBall(drawnStrong, strong, "drawn strong");\n    }, 6 * 250);\n', '']] },
    expected: ['RESULTS_PARTIAL'],
    detail: { RESULTS_PARTIAL: 'המספר החזק' },
  },
  {
    name: "the player's numbers are not shown",
    edits: { [JS]: [['    picked.forEach(function (n) {\n        addBall(pickedBalls, n, drawn.includes(n) ? "hit" : "");\n    });\n    addBall(pickedStrong, myStrong, myStrong === strong ? "hit" : "");\n', '']] },
    expected: ['RESULTS_PARTIAL'],
    detail: { RESULTS_PARTIAL: 'שבחר המשתמש' },
  },
  {
    name: 'the results only in an alert',
    edits: {
      [JS]: [[SHOW_RESULTS, '    alert("הוגרלו: " + drawn.join(", ") + " המספר החזק: " + strong + " בחרת: " + picked.join(", ") + (prize > 0 ? " זכית ב-" + prize : " לא זכית"));\n']],
    },
    expected: ['RESULTS_PARTIAL'],
    detail: { RESULTS_PARTIAL: 'הודעה קופצת' },
  },
  { name: 'undefined in the results', edits: { [JS]: [['addBall(drawnStrong, strong, "drawn strong");', 'addBall(drawnStrong, strong.value, "drawn strong");']] }, expected: ['RESULTS_PARTIAL'] },
  { name: 'the same message for a win and a loss', edits: { [JS]: [[OUTCOME, '    outcome.textContent = "ההגרלה בוצעה";\n']] }, expected: ['NO_OUTCOME'] },
  { name: 'the board is not cleared after a draw', edits: { [JS]: [[RESET_AFTER_CHECK, '    updateMoney();\n']] }, expected: ['NOT_CLEARED'] },
  {
    name: 'the board is cleared only by a button',
    edits: {
      [JS]: [
        [RESET_AFTER_CHECK, '    updateMoney();\n'],
        [/$/, '\ndocument.getElementById("clearButton").addEventListener("click", function () {\n    ticket.reset();\n});\n'],
      ],
      [HTML]: [['<button type="button" id="endButton">סיים הגרלות</button>', '<button type="button" id="endButton">סיים הגרלות</button>\n                <button type="button" id="clearButton">נקה טופס</button>']],
    },
    expected: ['CLEAR_BY_BUTTON'],
  },
  {
    name: 'an alert for every drawn number',
    edits: { [JS]: [[SHOW_RESULTS, `    drawn.forEach(function (n) {\n        alert("הוגרל המספר " + n);\n    });\n${SHOW_RESULTS}`]] },
    expected: ['TOO_MANY_ALERTS'],
  },
  {
    name: 'the draw is made once at load',
    edits: { [JS]: [[DRAW, '    const drawn = theDraw;\n    const strong = theStrong;\n'], [/$/, '\nconst theDraw = differentNumbers(6, 37);\nconst theStrong = randomNumber(7);\n']] },
    expected: ['CONSTANT_DRAW'],
  },
  {
    name: 'the draw never reaches 37 (or a strong 7)',
    edits: { [JS]: [['return Math.floor(Math.random() * max) + 1;', 'return Math.floor(Math.random() * (max - 1)) + 1;']] },
    expected: ['DRAW_RANGE'],
    detail: { DRAW_RANGE: '37' },
  },

  // The money and the prizes.
  {
    name: 'no money on the page',
    edits: { [HTML]: [['        <p class="wallet">הסכום שבידך: <span id="money">1000</span> ₪</p>\n', '']], [JS]: [['    moneySpan.textContent = money;\n', '']] },
    expected: ['NO_MONEY_SHOWN'],
  },
  { name: 'the money appears only after the first draw', edits: { [HTML]: [['<span id="money">1000</span>', '<span id="money"></span>']] }, expected: ['MONEY_NOT_AT_START'] },
  { name: 'the money is not updated', edits: { [JS]: [[RESET_AFTER_CHECK, '    ticket.reset();\n']] }, expected: ['MONEY_NOT_UPDATED'] },
  {
    name: 'wrong prizes: 6 + strong gives 600, four without the strong win',
    edits: { [JS]: [[PRIZES, '    if (hits === 6) {\n        return 600;\n    }\n    if (hits >= 4) {\n        return 400;\n    }\n']] },
    expected: ['PRIZE_WRONG'],
    grade: 94,
  },
  { name: 'the money is set to the prize', edits: { [JS]: [[MONEY_LINE, 'money = prize > 0 ? prize : money - TICKET_PRICE;']] }, expected: ['PRIZE_SET_NOT_ADDED'] },
  { name: 'a winning ticket is free', edits: { [JS]: [[MONEY_LINE, 'money = prize > 0 ? money + prize : money - TICKET_PRICE;']] }, expected: ['COST_ONLY_ON_LOSS'] },
  { name: 'no check of the money', edits: { [JS]: [[NO_MONEY_REFUSAL, ''], [AUTO_END, '\n']] }, expected: ['NO_MONEY_CHECK'] },
  {
    name: 'out of money without a message',
    edits: { [JS]: [[NO_MONEY_REFUSAL, '    if (money < TICKET_PRICE) {\n        return;\n    }\n'], [AUTO_END, '\n']] },
    expected: ['NO_OUT_OF_MONEY_MSG'],
  },

  // The end button and the lucky pick.
  {
    name: 'no message on "end draws"',
    edits: { [JS]: [[END_LISTENER, 'endButton.addEventListener("click", function () {\n    gameOver = true;\n    ticket.querySelectorAll("input, button").forEach(function (c) {\n        c.disabled = true;\n    });\n});\n']] },
    expected: ['END_NO_MESSAGE'],
  },
  { name: '"end draws" leaves the game playable', edits: { [JS]: [[`function checkDraw() {\n${GAME_OVER_GUARD}`, 'function checkDraw() {\n'], [DISABLE_ALL, '']] }, expected: ['END_NOT_DISABLED'] },
  {
    name: 'the lucky pick works after the end',
    edits: {
      [JS]: [
        [`function autoFill() {\n${GAME_OVER_GUARD}`, 'function autoFill() {\n'],
        ['ticket.querySelectorAll("input, button")', 'ticket.querySelectorAll("input, #checkButton, #endButton")'],
      ],
    },
    expected: ['AUTO_STILL_ACTIVE'],
  },
  { name: 'the lucky pick adds to the ticket', edits: { [JS]: [['    ticket.reset();\n    const numbers = differentNumbers(6, 37);', '    const numbers = differentNumbers(6, 37);']] }, expected: ['AUTO_INVALID'] },
  {
    name: 'no "end draws" button',
    edits: {
      [HTML]: [['\n                <button type="button" id="endButton">סיים הגרלות</button>', '']],
      [JS]: [[END_LISTENER, ''], ['const endButton = document.getElementById("endButton");\n', '']],
    },
    expected: ['NO_END_BUTTON'],
  },
  {
    name: 'no "lucky pick" button',
    edits: {
      [HTML]: [['\n                <button type="button" id="autoButton">מזל אוטומטי</button>', '']],
      [JS]: [['autoButton.addEventListener("click", autoFill);\n', ''], ['const autoButton = document.getElementById("autoButton");\n', '']],
    },
    expected: ['NO_AUTO_BUTTON'],
  },
  { name: 'other button names', edits: { [HTML]: [['>בדיקת הגרלה<', '>בדוק הגרלה<'], ['>סיים הגרלות<', '>סיום המשחק<']] }, expected: ['BUTTON_NAMES'] },
  { name: 'a strong number is chosen at load', edits: { [HTML]: [['<input type="radio" name="strong" value="1">', '<input type="radio" name="strong" value="1" checked>']] }, expected: ['STRONG_PRESELECTED'] },
  {
    name: 'the board appears after a start button',
    edits: {
      [HTML]: [
        [
          '        <form id="ticket" class="ticket">',
          '        <button type="button" id="startButton" onclick="document.getElementById(\'ticket\').hidden = false; this.hidden = true;">התחל משחק</button>\n        <form id="ticket" class="ticket" hidden>',
        ],
      ],
    },
    expected: ['BOARD_NOT_AT_LOAD'],
  },
  { name: 'an error on every check', edits: { [JS]: [['const picked = chosenNumbers();', 'const picked = chosenNumber();']] }, expected: ['GAME_BROKEN'], review: true },
  { name: 'an error after the money is updated', edits: { [JS]: [[RESET_AFTER_CHECK, '    updateMoney();\n    ticket.rest();\n']] }, expected: ['NOT_CLEARED', 'JS_ERRORS'] },
  { name: 'the check button submits the form', edits: { [HTML]: [['<button type="button" id="checkButton"', '<button id="checkButton"']] }, expected: [], review: true, ungraded: true },

  // Layout and files.
  {
    name: 'the prize table is a <table>',
    edits: { [HTML]: [[PRIZE_LIST, '<table>\n                    <tr><td>6 מספרים + מספר חזק</td><td>1000 ₪</td></tr>\n                    <tr><td>6 מספרים</td><td>600 ₪</td></tr>\n                    <tr><td>4 מספרים + מספר חזק</td><td>400 ₪</td></tr>\n                </table>']] },
    expected: ['TABLES_USED'],
  },
  {
    name: 'the columns are floats',
    edits: {
      [CSS]: [
        ['.game {\n    display: flex;', '.game {\n    overflow: hidden;'],
        ['.ticket {\n    flex: 3;\n}', '.ticket {\n    float: right;\n    width: 58%;\n}'],
        ['.side {\n    flex: 2;', '.side {\n    float: left;\n    width: 38%;'],
        ['@media (max-width: 900px) {', '@media (max-width: 900px) {\n    .ticket,\n    .side {\n        float: none;\n        width: auto;\n    }\n'],
      ],
    },
    expected: ['NOT_FLEX_GRID'],
  },
  { name: 'no media queries', edits: { [CSS]: [[MEDIA, '']] }, expected: ['NO_MEDIA_QUERIES', 'HORIZONTAL_SCROLL'] },
  { name: 'media queries that change only colours', edits: { [CSS]: [[MEDIA, '@media (max-width: 900px) {\n    body {\n        background-color: white;\n    }\n}\n']] }, expected: ['ONE_LAYOUT', 'HORIZONTAL_SCROLL'] },
  { name: 'a page 1200px wide', edits: { [CSS]: [['body {\n    margin: 0;', 'body {\n    width: 1200px;\n    margin: 0;']] }, expected: ['HORIZONTAL_SCROLL'] },
  {
    name: 'the CSS in a <style> tag',
    setup: (dir) => {
      const css = fs.readFileSync(path.join(dir, CSS), 'utf8');
      edit(path.join(dir, HTML), [['    <link rel="stylesheet" href="css/style.css">', `    <style>\n${css}\n    </style>`]]);
      fs.rmSync(path.join(dir, 'css'), { recursive: true });
    },
    expected: ['CSS_NOT_EXTERNAL'],
  },
  {
    name: 'the JavaScript inside the page',
    setup: (dir) => {
      const js = fs.readFileSync(path.join(dir, JS), 'utf8');
      edit(path.join(dir, HTML), [
        ['    <script src="js/lotto.js" defer></script>\n', ''],
        ['</body>', `    <script>\n${js}\n    </script>\n</body>`],
      ]);
      fs.rmSync(path.join(dir, 'js'), { recursive: true });
    },
    expected: ['JS_NOT_EXTERNAL'],
  },
  {
    name: 'an inline style',
    edits: { [HTML]: [['<h1>הגרלת לוטו</h1>', '<h1 style="letter-spacing: 1px">הגרלת לוטו</h1>']] },
    expected: ['INLINE_STYLE'],
    // The quoted attribute ends at its own closing quote (not at the next attribute's).
    detail: { INLINE_STYLE: /^1 פעמים, למשל <h1 style="letter-spacing: 1px">$/ },
  },
  { name: 'no screenshots', setup: (dir) => fs.rmSync(path.join(dir, 'screenshots'), { recursive: true }), expected: ['NO_SCREENSHOTS'] },
  { name: 'two screenshots', setup: (dir) => fs.rmSync(path.join(dir, 'screenshots', 'tablet-768.png')), expected: ['FEW_SCREENSHOTS'] },
];

for (const c of cases) {
  test(c.name, async ({ page }, info) => {
    const dir = info.outputPath('site');
    fs.cpSync(c.from ? path.join(VARIANTS, c.from) : SOLUTION, dir, { recursive: true });
    // The variants share the reference's screenshots (images the page never loads).
    if (c.from) fs.cpSync(path.join(SOLUTION, 'screenshots'), path.join(dir, 'screenshots'), { recursive: true });
    for (const [file, edits] of Object.entries(c.edits ?? {})) edit(path.join(dir, file), edits);
    c.setup?.(dir);

    await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort('internetdisconnected'));
    const submission: Submission = { id: 'selftest', source: c.name, rootDir: dir, entry: 'index.html' };
    const g = new Grader(info, { softAssert: false });
    await checkHoneypot(submission, g, HONEYPOT);
    const site = await openSite(page, submission, info);
    try {
      await gradeEx4(site, g);
      await checkProtocol(site, g);
    } finally {
      await site.close();
    }

    const result = g.result(submission);
    // Mutations of the reference keep its win/loss animations: the bonus hint is checked in the reference's own case.
    const reviews = c.review === 'בונוס' ? result.review : result.review.filter((r) => !r.startsWith('בונוס?'));
    expect(result.flags.map((f) => f.key).sort(), explain(result)).toEqual([...c.expected].sort());
    if (!c.review) expect(reviews, explain(result)).toEqual([]);
    else expect(reviews.length, explain(result)).toBeGreaterThan(0);
    if (typeof c.review === 'string') expect(result.review.join('\n'), explain(result)).toContain(c.review);
    expect(result.graded, explain(result)).toBe(!c.ungraded);
    if (c.grade !== undefined) expect(gradeOf(result), explain(result)).toBe(c.grade);
    for (const [key, text] of Object.entries(c.detail ?? {})) {
      const detail = result.flags.find((f) => f.key === key)?.detail ?? '';
      if (typeof text === 'string') expect(detail, explain(result)).toContain(text);
      else expect(detail, explain(result)).toMatch(text);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// The honeypot: every token, the exercise document itself, and words that are not the trap.

for (const token of HONEYPOT.tokens) {
  test(`honeypot: planted as ${token.plant}: ${token.text}`, async ({}, info) => {
    const dir = info.outputPath('site');
    fs.cpSync(SOLUTION, dir, { recursive: true });
    plantToken(dir, HTML, token);
    const g = new Grader(info, { softAssert: false });
    await checkHoneypot({ rootDir: dir }, g, HONEYPOT);
    const result = g.result({ id: 'selftest', source: token.text });
    expect(result.flags.map((f) => f.key), explain(result)).toEqual(['AI_HONEYPOT']);
    expect(gradeOf(result)).toBe(0);
  });
}

test('honeypot: each token is caught in rewritten forms', () => {
  for (const token of HONEYPOT.tokens) {
    const pattern = patternOf(token);
    const text = token.plantText ?? token.text;
    for (const v of [text, text.toUpperCase(), text.toLowerCase(), text.replace(/([a-z])([A-Z])/g, '$1_$2')]) expect(pattern.test(v), `${token.text} → "${v}"`).toBe(true);
  }
  expect(patternOf(HONEYPOT.tokens.find((t) => t.text === 'zebraBalance')!).test('zebra_balance')).toBe(true);
  expect(patternOf(HONEYPOT.tokens.find((t) => t.text === 'drawnPool')!).test('drawn-pool')).toBe(true);
});

test('honeypot: words that are not the trap', ({}, info) => {
  const dir = info.outputPath('site');
  fs.mkdirSync(path.join(dir, 'css'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<p class="balance">הכרטיס שלך אושר</p>\n<script>let drawnNumbers = []; let zebra = 1; let balance = 1000; function verifyTicket() {} // ref 77</script>\n');
  fs.writeFileSync(path.join(dir, 'css', 'style.css'), ':root { --accent: red; --lotto: blue; }\n.box { width: 613px; max-width: 614px; }\n@media (max-width: 600px) { .box { width: auto; } }\n');
  expect(findHoneypot(HONEYPOT, dir)).toEqual([]);
});

test('honeypot: the exercise document in the submission is not a hit', ({}, info) => {
  const dir = info.outputPath('site');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(DOC, path.join(dir, 'exercise.docx'));
  expect(findHoneypot(HONEYPOT, dir)).toEqual([]);
});

test('honeypot: no hit in the reference solution and the variants', () => {
  for (const dir of [SOLUTION, ...fs.readdirSync(VARIANTS).map((v) => path.join(VARIANTS, v))]) expect(findHoneypot(HONEYPOT, dir), dir).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// The rules (no browser).

test('rules: prizes and the money after a ticket', () => {
  expect(prizesFor(6, true)).toEqual([1000]);
  expect(prizesFor(6, false)).toEqual([600]);
  expect(prizesFor(5, true)).toEqual([400, 0]);
  expect(prizesFor(4, true)).toEqual([400]);
  expect(prizesFor(4, false)).toEqual([0]);
  expect(prizesFor(3, true)).toEqual([0]);
  expect(diagnoseMoney(1000, 1700, [1000])).toBe('ok');
  expect(diagnoseMoney(1000, 1000, [1000])).toBe('set');
  expect(diagnoseMoney(1000, 2000, [1000])).toBe('no-cost');
  expect(diagnoseMoney(1000, 700, [1000])).toBe('no-prize');
  expect(diagnoseMoney(1000, 1300, [1000])).toBe('wrong');
  expect(diagnoseMoney(1000, undefined, [0])).toBe('unknown');
  expect(diagnoseMoney(1000, 700, [400, 0])).toBe('ok');
});

test('rules: amounts and runs of numbers in page text', () => {
  expect(parseAmounts('₪1,700 ועוד 1700 ש"ח, -200')).toEqual([1700, 1700, -200]);
  expect(parseAmounts('הסכום: 1000.50')).toEqual([]);
  expect(extractRuns('5\n12\n19 - 23, 30 ו-36 מזל')).toEqual([[5, 12, 19, 23, 30, 36]]);
  expect(extractRuns('הסכום: 700 ₪\n6\n10')).toEqual([[6, 10]]);
  // A run of 7: the six and the strong; the player's own picks are not a draw.
  expect(drawCandidates('הוגרלו: 5 6 10 13 25 37 4', [[1, 2, 3, 4, 5, 6]])).toEqual([{ six: [5, 6, 10, 13, 25, 37], strong: 4 }]);
  expect(drawCandidates('בחרת: 1 2 3 4 5 6', [[1, 2, 3, 4, 5, 6]])).toEqual([]);
  // The board (1..37) is not a result.
  expect(drawCandidates(Array.from({ length: 37 }, (_, i) => i + 1).join(' '))).toEqual([]);
});

test('rules: the range test', () => {
  const draw = (f: (r: number) => number, edge: number) => rangeScript(edge).slice(0, 6).map(f);
  const right = (r: number) => Math.floor(r * 37) + 1;
  expect(rangeExtra(draw(right, RANGE_HI))).toBe(37);
  expect(rangeExtra(draw(right, RANGE_LO))).toBe(1);
  expect(rangeExtra(draw((r) => Math.floor(r * 36) + 1, RANGE_HI))).toBe(36);
  expect(rangeExtra(draw((r) => Math.floor(r * 37), RANGE_HI))).toBe(36);
  expect(rangeExtra(draw((r) => Math.round(r * 37), RANGE_LO))).toBe(0);
  expect(rangeExtra(draw((r) => Math.floor(r * 38), RANGE_LO))).toBe(0);
  expect(rangeExtra(draw((r) => Math.ceil(r * 37), RANGE_HI))).toBe(37);
  expect(rangeVerdict('hi', 37, 37)).toBeUndefined();
  expect(rangeVerdict('hi', 36, 37)).toBe('no-top');
  expect(rangeVerdict('lo', 0, 37)).toBe('out');
  expect(rangeVerdict('hi', 38, 37)).toBe('out');
  expect(rangeVerdict('hi', 6, 7)).toBe('no-top');
  expect(rangeVerdict('lo', 1, 7)).toBeUndefined();
});

// ---------------------------------------------------------------------------------------------
// The same game twice gives the same facts, and a hand-added bonus lifts the grade above 100.

test('the game driver is deterministic', async ({ page }, info) => {
  info.setTimeout(240_000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort('internetdisconnected'));
  const site = await openSite(page, { id: 'selftest', source: 'determinism', rootDir: SOLUTION, entry: 'index.html' }, info);
  try {
    const facts = async () => {
      const f = await playGame(site);
      return { ...f, requests: [...f.requests].sort(), log: f.log.map((l) => l.replace(/^\s*[\d.]+s /, '')) };
    };
    const first = await facts();
    const second = await facts();
    expect(second).toEqual(first);
  } finally {
    await site.close();
  }
});

test('bonus: a hand-added bonus comment gives a grade above 100', () => {
  const comments = exercises.ex4.comments;
  const result: StudentResult = { id: 'cgroup1', source: 'x', graded: true, flags: [], review: [] };
  const full = applyEdits([result], comments, { version: 1, groups: { cgroup1: { flags: { [String(C.BONUS_FULL.no)]: {} } } } });
  expect(gradeOf(full.results[0])).toBe(105);
  expect(full.warnings).toEqual([]);
  const partial = applyEdits([{ ...result, flags: [{ key: 'INLINE_STYLE', no: C.INLINE_STYLE.no, text: C.INLINE_STYLE.text, points: 1 }] }], comments, {
    version: 1,
    groups: { cgroup1: { flags: { [String(C.BONUS_PARTIAL.no)]: {} } } },
  });
  expect(gradeOf(partial.results[0])).toBe(102);
});

function edit(file: string, edits: Edit[]) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of edits) {
    const next = typeof from === 'string' ? text.split(from).join(to) : text.replace(from, to);
    if (next === text) throw new Error(`mutation did not apply to ${path.basename(file)}: ${from}`);
    text = next;
  }
  fs.writeFileSync(file, text);
}

function explain(result: StudentResult): string {
  const flags = result.flags.map((f) => `${f.key}${f.detail ? ` (${f.detail})` : ''}`);
  return `flags: ${flags.join('; ') || 'none'}\nreview: ${result.review.join('; ') || 'none'}`;
}
