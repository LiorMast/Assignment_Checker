import type { Site } from '../../../grader/fixtures';
import { firstLine } from '../../../grader/grader';
import type { DEFS } from '../comments/v1';
import type { AmountElement, LayoutFacts, Mark, Model, Picker } from './inpage';
import {
  END_WORDS,
  LOSS_WORDS,
  START_MONEY,
  TICKET_PRICE,
  commonStrong,
  diagnoseMoney,
  drawCandidates,
  hitsOf,
  insertedLines,
  parseAmounts,
  prizesFor,
  rangeExtra,
  rangeScript,
  rangeVerdict,
  RANGE_HI,
  RANGE_LO,
  sameSet,
  strongAround,
  windowsOf,
  withoutDigits,
  type MoneyVerdict,
  type Picks,
  type StrongAt,
  type Window,
} from './rules';
import { GameSession, withSession, type Marks, type Round, type SessionOptions } from './session';

/**
 * Plays the student's lotto game in fresh loads and turns what happened into comments. Math.random
 * is seeded and reseeded before every check, so a load replays the same draw: the draw is learned
 * from two probes with different picks, then replayed with tickets that must win each prize.
 * Whatever the driver cannot operate or read becomes a manual-review reason, never a deduction.
 */

export type GameKey = keyof typeof DEFS;

export interface Finding {
  key: GameKey;
  detail?: string;
  times?: number;
  /** The scenario that found it (for JS_ERRORS: errors count only in a scenario that went wrong). */
  scenario: string;
}

export interface GameFacts {
  findings: Finding[];
  /** Manual-review reasons (Hebrew). */
  reviews: string[];
  /** Notes for the grader that are also manual-review reasons (the bonus). */
  hints: string[];
  /** Every URL the game's loads requested (to tell the screenshots from the site's images). */
  requests: string[];
  /** Most <table> elements seen on the page during the game (results built as a table count too). */
  tables: number;
  layout?: { desktop: LayoutFacts; phone: LayoutFacts };
  model?: Model;
  /** The game could not be played at all (no board, no check button, nothing happens): it is graded by hand. */
  fatal?: boolean;
  /** What the driver did, in English (attached to the report). */
  log: string[];
}

/** Probe tickets: disjoint, so a window mixing a pick with the draw never repeats in both. */
export const X: Picks = { six: [3, 8, 14, 20, 27, 33], strong: [2] };
export const Y: Picks = { six: [5, 11, 17, 24, 30, 36], strong: [6] };
const R1 = 1001;
const R2 = 2002;
const R3 = 3003;
const GAME_BUDGET_MS = 150_000;
const MONEY_WORDS = /כסף|סכום|יתרה|ארנק|קופה|תקציב|נקודות|שקל|money|balance|wallet|cash|credit|budget|coins?/i;
const BROKEN_TEXT = /undefined|NaN|\[object|\bnull\b/;

const valueChanges = (r: Round) => Object.entries(r.after.values).filter(([k, v]) => r.before.values[k] !== v).map(([, v]) => v);
/** What the action put on the page: new lines, changed values and <dialog>s. */
const pageText = (r: Round) => [...r.inserted, ...valueChanges(r), ...r.dialogs].join('\n');
/** The same with the native alerts. */
const allText = (r: Round) => [pageText(r), ...r.alerts].join('\n');
/** The check's text, then the whole page after it (with the alerts unless `alerts` is false). */
const seenText = (c: { round: Round }, alerts = true) => [alerts ? allText(c.round) : pageText(c.round), ...c.round.after.lines].join('\n');
const changedAnything = (r: Round) => r.inserted.length > 0 || r.alerts.length > 0 || r.dialogs.length > 0 || valueChanges(r).length > 0;
const samePicks = (a: Picks, b: Picks) => sameSet(a.six, b.six) && sameSet(a.strong, b.strong);
const list = (xs: number[]) => [...xs].sort((a, b) => a - b).join(', ');
const ticket = (p: Picks) => `${list(p.six)}${p.strong.length ? ` + חזק ${list(p.strong)}` : ''}`;
const short = (t: string, n = 80) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** A check click with what the board looked like around it (drawn numbers highlighted on the board). */
interface Checked {
  round: Round;
  picks: Picks;
  /** Board items that gained a class (other than the selection mark) during the check. */
  lit: { six: number[]; strong: number[] };
  /** Every set of six board items that a class changed to (the draw, even when it equals the ticket). */
  litSets: number[][];
}

interface Money {
  path: string;
  /** Shown already at load (with 1000). */
  atStart: boolean;
}

export async function playGame(site: Site): Promise<GameFacts> {
  const play = new Play(site);
  await play.run();
  return play.facts;
}

class Play {
  readonly facts: GameFacts = { findings: [], reviews: [], hints: [], requests: [], tables: 0, log: [] };
  private readonly started = Date.now();
  private scenario = 'discover';
  private readonly errorsBy = new Map<string, string[]>();
  private readonly unsure: string[] = [];
  private readonly requests = new Set<string>();
  private model!: Model;
  private prefix: string[] = [];
  private marks: Marks = {};
  /** The draw with seed R1 (the same in every load), and its strong. */
  private D?: number[];
  private ds?: number;
  private strongAt?: StrongAt | 'board' | 'money';
  private drawOnBoard = false;
  /** The drawn strong was found next to a label that was already on the page (not in the check's new text). */
  private strongInWholePage = false;
  /** Math.random calls in the first check (a replay with the same draw makes the same calls). */
  private callsR1 = 0;
  private money?: Money;
  /** The money worked in the first round, so the prizes can be checked. */
  private moneyOk = false;
  private lossRound?: Round;
  private winRound?: Round;

  constructor(private readonly site: Site) {}

  async run() {
    try {
      if (!(await this.step('discover', 'זיהוי לוח המשחק', () => this.discover()))) return;
      const probe = await this.step('probe', 'הגרלת בדיקה', () => this.probe());
      if (!probe) return;
      if (!(await this.step('main', 'מהלך המשחק', () => this.main(probe)))) return;
      if (this.ds === undefined && this.D && this.moneyOk) await this.step('strong', 'זיהוי המספר החזק שהוגרל', () => this.strongSearch());
      if (this.D && this.ds !== undefined && this.moneyOk) await this.step('prizes', 'חישוב הזכיות', () => this.prizes());
      await this.step('validation', 'בדיקת תקינות הטופס', () => this.validation());
      await this.step('limits', 'הגבלות הבחירה', () => this.limits());
      await this.step('end', 'סיום הגרלות', () => this.end());
      if (this.model.buttons.auto) await this.step('auto', 'מזל אוטומטי', () => this.auto());
      await this.step('range', 'טווח ההגרלה', () => this.range());
      this.outcome();
      this.jsErrors();
    } finally {
      if (this.unsure.length) this.facts.reviews.push(`חלק מבדיקות המשחק לא הושלמו ויש לבדוק אותן ידנית: ${[...new Set(this.unsure)].join('; ')}`);
      this.facts.requests = [...this.requests];
    }
  }

  // ------------------------------------------------------------------------------------------
  // Plumbing

  private flag(key: GameKey, detail?: string, times?: number) {
    if (this.facts.findings.some((f) => f.key === key)) return;
    this.facts.findings.push({ key, ...(detail ? { detail } : {}), ...(times ? { times } : {}), scenario: this.scenario });
    this.note(`flag ${key}${detail ? `: ${detail}` : ''}`);
  }

  private has(key: GameKey) {
    return this.facts.findings.some((f) => f.key === key);
  }

  private note(text: string) {
    this.facts.log.push(`${((Date.now() - this.started) / 1000).toFixed(1).padStart(5)}s [${this.scenario}] ${text}`);
  }

  private review(text: string) {
    if (!this.facts.reviews.includes(text)) this.facts.reviews.push(text);
  }

  /** The game can't be played: the grader grades it by hand. */
  private cannotPlay(text: string) {
    this.facts.fatal = true;
    this.review(text);
  }

  private async step<T>(name: string, hebrew: string, body: () => Promise<T>): Promise<T | undefined> {
    this.scenario = name;
    if (Date.now() - this.started > GAME_BUDGET_MS) {
      this.unsure.push(`${hebrew} (נגמר הזמן שהוקצב לבדיקת המשחק)`);
      return undefined;
    }
    try {
      return await body();
    } catch (error) {
      this.note(`error: ${firstLine(error)}`);
      this.unsure.push(`${hebrew} (${short(firstLine(error), 100)})`);
      return undefined;
    }
  }

  /** One fresh load of the game (with the start-button prefix, if the board needs one). */
  private load<T>(options: SessionOptions, body: (s: GameSession) => Promise<T>): Promise<T> {
    return withSession(
      this.site,
      { prefix: this.prefix, ...options },
      async (s) => {
        try {
          return await body(s);
        } finally {
          for (const r of s.requests) this.requests.add(r);
          const errors = this.errorsBy.get(this.scenario) ?? [];
          errors.push(...s.errors.map((e) => `${e.message} (${e.phase})`));
          this.errorsBy.set(this.scenario, errors);
        }
      },
      (why) => this.note(`retrying without the fake clock: ${why}`),
    );
  }

  /** The board can still be used (not disabled or hidden). */
  private async usable(s: GameSession): Promise<boolean> {
    return (await s.pickerUsable(this.model.six!)) || (await s.pickerUsable(this.model.strong!));
  }

  private async read(s: GameSession): Promise<Picks | null> {
    return s.readPicks(this.model, this.marks);
  }

  /** Fills the ticket and checks that the board shows it; false when it does not (and says so). */
  private async fill(s: GameSession, picks: Picks, label: string): Promise<boolean | null> {
    await s.setTo(this.model, picks, this.marks, label);
    const got = await this.read(s);
    if (!got) return null;
    if (samePicks(got, picks)) return true;
    this.note(`${label}: asked ${ticket(picks)}, the board shows ${ticket(got)}`);
    return false;
  }

  private async check(s: GameSession, picks: Picks, seed: number, label: string, script?: number[]): Promise<Checked> {
    const m = this.model;
    const items = (p?: Picker) => (p?.items.length ? s.boardSigs(p) : Promise.resolve([] as string[][]));
    const before = { six: await items(m.six), strong: await items(m.strong) };
    const round = await s.check(m, seed, label, script);
    this.facts.tables = Math.max(this.facts.tables, round.after.tables);
    let lit = { six: [] as number[], strong: [] as number[] };
    let litSets: number[][] = [];
    if (!round.navigated) {
      const after = { six: await items(m.six), strong: await items(m.strong) };
      litSets = litItems(m.six, before.six, after.six, 6, this.marks.six);
      const strongSets = litItems(m.strong, before.strong, after.strong, 1, this.marks.strong);
      lit = { six: litSets.find((x) => !sameSet(x, picks.six)) ?? [], strong: strongSets.find((x) => !sameSet(x, picks.strong)) ?? [] };
    }
    this.note(`${label}: ${round.clicked}, ${round.inserted.length} new lines, ${round.alerts.length} alerts, ${round.rngCalls} random calls${lit.six.length ? `, lit ${list(lit.six)}` : ''}`);
    return { round, picks, lit, litSets };
  }

  /**
   * A draw was made: numbers that are not the picks appeared (text or board). On a page that never
   * shows the draw, a ticket's price taken from the money (a refused ticket that costs money is
   * CHARGED_ON_INVALID, not a draw, on a page that shows its draws).
   */
  private drew(c: Checked, moneyBefore?: number, moneyAfter?: number): boolean {
    if (drawCandidates(allText(c.round), [c.picks.six]).length) return true;
    if (c.lit.six.length === 6) return true;
    return !this.D && moneyBefore !== undefined && moneyAfter !== undefined && moneyBefore - moneyAfter >= TICKET_PRICE;
  }

  private async moneyNow(s: GameSession): Promise<number | undefined> {
    if (!this.money) return undefined;
    const text = await s.textAt(this.money.path);
    return text === null ? undefined : parseAmounts(text)[0];
  }

  /** The replayed draw is the learned one (same random calls, and the six on the page or the board). */
  private sameDrawAgain(c: Checked): boolean {
    if (!this.D) return false;
    if (c.round.rngCalls !== this.callsR1) return false;
    if (this.drawOnBoard) return c.litSets.some((x) => sameSet(x, this.D!));
    return windowsOf(seenText(c), (w) => sameSet(w, this.D!)).length > 0;
  }

  // ------------------------------------------------------------------------------------------
  // Discovery: the board, the buttons, the layout and how a selected cell looks.

  private async discover(): Promise<boolean> {
    return this.load({ prefix: [] }, async (s) => {
      let model = await s.discover();
      if (!model.six || !model.strong) {
        for (const start of model.buttons.start) {
          await s.click(start.path);
          await s.settle();
          await s.tidy();
          const again = await s.discover();
          if (again.six && again.strong) {
            this.prefix = [start.path];
            model = again;
            this.flag('BOARD_NOT_AT_LOAD', `הלוח מופיע רק אחרי לחיצה על "${start.text}"`);
            break;
          }
        }
      }
      this.model = model;
      this.facts.model = model;
      this.note(`found ${model.found.join(', ') || 'nothing'}${model.problems.length ? `; ${model.problems.join(', ')}` : ''}`);
      if (!model.six || !model.strong) {
        this.cannotPlay(`לוח המשחק לא זוהה (${model.found.join(', ') || 'לא נמצאו פקדים לבחירת מספרים'}) – לא ניתן היה לשחק במשחק, יש לבדוק אותו ידנית`);
        return false;
      }
      const b = model.buttons;
      if (!b.check) {
        this.cannotPlay('לא נמצא כפתור "בדיקת הגרלה" – לא ניתן היה לשחק במשחק, יש לבדוק אותו ידנית');
        return false;
      }
      const found = [b.check, b.end, b.auto].filter(Boolean).map((x) => `"${x!.text}"`).join(', ');
      if (!b.end) this.flag('NO_END_BUTTON', `כפתורים שנמצאו: ${found}`);
      if (!b.auto) this.flag('NO_AUTO_BUTTON', `כפתורים שנמצאו: ${found}`);
      const renamed = [b.check, b.end, b.auto].filter((x) => x && !x.exact).map((x) => `"${x!.text}"`);
      if (renamed.length) this.flag('BUTTON_NAMES', renamed.join(', '));

      const desktop = await s.layout(model);
      await s.setWidth(375);
      const phone = await s.layout(model);
      await s.setWidth(1920);
      this.facts.layout = { desktop, phone };

      for (const which of ['six', 'strong'] as const) {
        const picker = model[which]!;
        if (picker.kind !== 'cell') continue;
        const item = picker.items.find((it) => it.n === (which === 'six' ? 20 : 3))!;
        const before = await s.signature(item.path);
        await s.click(item.click);
        await s.settle(true);
        await s.tidy();
        const after = await s.signature(item.path);
        await s.click(item.click);
        await s.settle(true);
        await s.tidy();
        let back = await s.signature(item.path);
        let mark = before && after && back ? markOf(before, after, back) : undefined;
        if (!mark && before && after) {
          // Radio-like cells: a second click keeps the choice, choosing another cell clears it.
          const other = picker.items.find((it) => it.n === (which === 'six' ? 21 : 4))!;
          await s.click(other.click);
          await s.settle(true);
          await s.tidy();
          back = await s.signature(item.path);
          mark = back ? markOf(before, after, back) : undefined;
        }
        if (mark) this.marks[which] = mark;
        this.note(`${which} cells: mark ${mark ? JSON.stringify(mark) : 'not found'}`);
      }
      return true;
    });
  }

  // ------------------------------------------------------------------------------------------
  // The second probe (Y), in a load of its own; the first (X) is the main load's first round.

  private async probe(): Promise<Checked | undefined> {
    return this.load({}, async (s) => {
      const filled = await this.fill(s, Y, 'probe fill');
      if (filled === false) {
        this.cannotPlay(`לא הצלחתי למלא את הטופס (${ticket(Y)}) – יש לבדוק את המשחק ידנית`);
        return undefined;
      }
      const c = await this.check(s, Y, R1, 'probe');
      return this.playable(c) ? c : undefined;
    });
  }

  /** A full ticket must do something: otherwise the game is broken (with errors) or can't be read. */
  private playable(c: Checked): boolean {
    const r = c.round;
    if (r.navigated) {
      this.cannotPlay('בלחיצה על "בדיקת הגרלה" הדף נטען מחדש (הטופס נשלח), כך שתוצאות ההגרלה נעלמות – יש לבדוק את המשחק ידנית');
      return false;
    }
    if (r.clicked !== 'ok') {
      this.cannotPlay(`כפתור "בדיקת הגרלה" ${r.clicked === 'disabled' ? 'מושבת' : 'לא נגיש'} גם כשהטופס מלא – יש לבדוק את המשחק ידנית`);
      return false;
    }
    if (changedAnything(r) || c.lit.six.length) return true;
    if (r.errors.length) {
      this.flag('GAME_BROKEN', `שגיאה: ${short(r.errors[0], 120)}`);
      this.review(`המשחק לא עובד: לחיצה על "בדיקת הגרלה" עם טופס מלא נכשלת בשגיאה (${short(r.errors[0], 120)}) – יש לבדוק ידנית`);
    } else this.cannotPlay('לחיצה על "בדיקת הגרלה" עם טופס מלא לא שינתה דבר בדף – יש לבדוק את המשחק ידנית');
    return false;
  }

  // ------------------------------------------------------------------------------------------
  // The main load: probe X, the draw, the money, clearing, more rounds until the money runs out.

  private async main(probe: Checked): Promise<boolean> {
    return this.load({}, async (s) => {
      const m = this.model;
      const picks0 = await this.read(s);
      if (picks0?.strong.length) this.flag('STRONG_PRESELECTED', `בטעינת הדף מסומן המספר החזק ${list(picks0.strong)}`);
      const amounts0 = await s.amountElements();
      const snap0 = await s.snapshot();

      const alertsAt = s.alerts.length;
      const dialogsAt = s.dialogs.length;
      const filled = await this.fill(s, X, 'fill');
      if (filled === false) {
        this.cannotPlay(`לא הצלחתי למלא את הטופס (${ticket(X)}) – יש לבדוק את המשחק ידנית`);
        return false;
      }
      const fillMessages = [...s.alerts.slice(alertsAt), ...s.dialogs.slice(dialogsAt)].map((e) => e.message);
      if (fillMessages.length) this.flag('MESSAGES_WHILE_SELECTING', `"${short(fillMessages[0])}"`);
      const snapFill = await s.snapshot();
      const amountsFill = await s.amountElements();
      const fillText = [...insertedLines(snap0.lines, snapFill.lines), ...Object.entries(snapFill.values).filter(([k, v]) => snap0.values[k] !== v).map(([, v]) => v)].join('\n');

      const a = await this.check(s, X, R1, 'round 1');
      if (!this.playable(a)) return false;
      this.callsR1 = a.round.rngCalls;
      this.learnDraw(a, probe);

      // The money after round 1: the amount the draw gives (any prize when the draw is unknown).
      const prizes1 = this.D ? this.prizes1() : [0, 400, 600, 1000];
      const expected1 = prizes1.map((p) => START_MONEY - TICKET_PRICE + p);
      this.findMoney(amounts0, await s.amountElements(), expected1);
      if (this.money?.atStart) {
        const atLoad = amounts0.find((e) => e.path === this.money!.path)?.text;
        const atFill = amountsFill.find((e) => e.path === this.money!.path)?.text;
        if (atLoad !== undefined && atFill !== atLoad) this.flag('RESULTS_BEFORE_CHECK', `הסכום השתנה כבר בזמן הבחירה (${atLoad} ← ${atFill ?? '?'})`);
      }

      // The results on the page, and the board cleared.
      const after1 = await this.read(s);
      if (this.D) {
        const D = this.D;
        if (prizes1.every((p) => p === 0)) this.lossRound = a.round;
        const shown = this.drawOnBoard || windowsOf(seenText(a, false), (w) => sameSet(w, D)).length > 0;
        if (!shown) this.flag('RESULTS_PARTIAL', 'המספרים שהוגרלו מוצגים רק בהודעה קופצת ולא על גבי הדף');
        const broken = BROKEN_TEXT.exec(allText(a.round));
        if (broken) this.flag('RESULTS_PARTIAL', `בתוצאות מופיע "${broken[0]}"`);
        // A draw on the page before the check: this one (prepared and shown at load), or any draw shown while choosing.
        if (!this.drawOnBoard && (windowsOf(snapFill.lines.join('\n'), (w) => sameSet(w, D)).length || drawCandidates(fillText, [X.six]).length)) {
          this.flag('RESULTS_BEFORE_CHECK', 'מספרים שהוגרלו מוצגים בדף עוד לפני הלחיצה על "בדיקת הגרלה"');
        }
        const picksLeft = after1 ? after1.six.filter((n) => X.six.includes(n)).length >= 3 : false;
        if (!picksLeft && !windowsOf(seenText(a), (w) => sameSet(w, X.six)).length) this.flag('RESULTS_PARTIAL', 'המספרים שבחר המשתמש לא מוצגים לצד המספרים שהוגרלו');
      }
      if (a.round.alerts.length >= 4) this.flag('TOO_MANY_ALERTS', `${a.round.alerts.length} הודעות קופצות בהגרלה אחת`);
      if (after1 && picks0 && !samePicks(after1, picks0)) {
        const left = `נשארו מסומנים: ${ticket(after1)}`;
        if (m.buttons.clear) {
          await s.observe('clear', () => s.clickButton(m.buttons.clear, 'clear'));
          const cleared = await this.read(s);
          if (cleared && samePicks(cleared, picks0)) this.flag('CLEAR_BY_BUTTON', `הלוח מתנקה רק בלחיצה על "${m.buttons.clear.text}"`);
          else this.flag('NOT_CLEARED', left);
        } else this.flag('NOT_CLEARED', left);
      }

      // More rounds until the money runs out (at most 6). Rounds 2 and 3 have other seeds: a draw
      // made once at load makes no random calls and shows the same numbers.
      const later: Checked[] = [];
      let last = a;
      let money = await this.moneyNow(s);
      for (let i = 2; i <= 6; i++) {
        if (money !== undefined ? money < TICKET_PRICE : i > 3) break;
        if (!(await this.usable(s)) || (await s.buttonState(m.buttons.check)) !== 'ok') break;
        await this.fill(s, X, `fill ${i}`);
        const before = money;
        last = await this.check(s, X, i === 2 ? R2 : i === 3 ? R3 : R1 + i, `round ${i}`);
        if (i <= 3) later.push(last);
        money = await this.moneyNow(s);
        this.note(`round ${i}: money ${before} → ${money}`);
      }
      if (this.D && later.length === 2) {
        const calls = later.reduce((n, c) => n + c.round.rngCalls, 0);
        const sameD = this.drawOnBoard ? later.every((c) => !c.lit.six.length) : later.every((c) => windowsOf(seenText(c), (w) => sameSet(w, this.D!)).length > 0);
        if (calls === 0 && sameD) this.flag('CONSTANT_DRAW', `בכל ההגרלות יצאו אותם מספרים: ${list(this.D)}`);
      }

      // Out of money: one more ticket must be refused, with a message.
      if (money === undefined ? later.length < 2 : money >= TICKET_PRICE) {
        this.note(`the out-of-money test is skipped (money ${money})`);
        return true;
      }
      if (money !== undefined && money < 0) this.flag('NO_MONEY_CHECK', `הסכום ירד אל מתחת לאפס (${money})`);
      if (await this.usable(s)) await this.fill(s, X, 'fill broke');
      const before = money;
      const broke = await this.check(s, X, R1 + 7, 'out of money');
      const after = await this.moneyNow(s);
      if (broke.round.clicked === 'ok' && this.drew(broke, before, after)) {
        this.flag('NO_MONEY_CHECK', `התבצעה הגרלה גם כשבידי המשתמש ${before ?? 'פחות מ-300'} ₪${after !== undefined ? ` (אחריה: ${after})` : ''}`);
      } else {
        const told =
          END_WORDS.test(allText(last.round)) ||
          (broke.round.clicked === 'ok' && changedAnything(broke.round)) ||
          (broke.round.clicked !== 'ok' && END_WORDS.test(broke.round.after.lines.join('\n')));
        if (!told) this.flag('NO_OUT_OF_MONEY_MSG', `לא הוצגה הודעה כשנשארו ${before ?? 'פחות מ-300'} ₪`);
      }
      return true;
    });
  }

  /** The prizes the first ticket (X) may get with the learned draw (both, when the strong is unknown). */
  private prizes1(): number[] {
    const strongs = this.ds !== undefined ? [this.ds] : [1, 2, 3, 4, 5, 6, 7];
    return [...new Set(strongs.flatMap((strong) => {
      const { hits, strongHit } = hitsOf(X, { six: this.D!, strong });
      return prizesFor(hits, strongHit);
    }))];
  }

  /** The draw of seed R1 from the two probes: the six (text or board), then the strong. */
  private learnDraw(a: Checked, b: Checked) {
    const ta = allText(a.round);
    const tb = allText(b.round);
    const commonOf = (p: string, q: string) => drawCandidates(p, [X.six]).filter((d) => drawCandidates(q, [Y.six]).some((e) => sameSet(d.six, e.six)));
    const common = commonOf(ta, tb);
    if (common.length === 1) this.D = common[0].six;
    else if (a.lit.six.length === 6 && sameSet(a.lit.six, b.lit.six)) {
      this.D = a.lit.six;
      this.drawOnBoard = true;
    } else if (!common.length) {
      // Numbers the check rewrote in place (the same text as before) are not new lines: the whole
      // page after it, without what was already there before it (the strong board's 1–7).
      const fresh = (c: Checked) => {
        const was = drawCandidates(c.round.before.lines.join('\n'));
        return drawCandidates(seenText(c), [c.picks.six]).filter((d) => !was.some((w) => sameSet(w.six, d.six)));
      };
      const pageCommon = fresh(a).filter((d) => fresh(b).some((e) => sameSet(d.six, e.six)));
      if (pageCommon.length === 1) this.D = pageCommon[0].six;
    }
    this.note(`draw: ${this.D ? list(this.D) : `unknown (${common.length} common candidates)`}`);
    if (!this.D) {
      const numbers = (ta.match(/\b\d{1,2}\b/g) ?? []).length;
      if (numbers < 6 && !a.lit.six.length && !a.round.alerts.length) this.flag('NO_RESULTS', 'אחרי "בדיקת הגרלה" לא מוצגים בדף המספרים שהוגרלו');
      else this.unsure.push('לא זוהו המספרים שהוגרלו בדף, ולכן לא נבדקו הזכיות והסכום');
      return;
    }
    const winA = windowsOf(seenText(a), (w) => sameSet(w, this.D!));
    const winB = windowsOf(seenText(b), (w) => sameSet(w, this.D!));
    const fromPage = commonStrong(strongAround(ta, winA), strongAround(tb, winB));
    const fromFull = () => commonStrong(this.wholePage(a, winA), this.wholePage(b, winB));
    if (fromPage) {
      this.ds = fromPage.strong;
      this.strongAt = fromPage.at;
    } else if (a.lit.strong.length === 1 && b.lit.strong.length === 1 && a.lit.strong[0] === b.lit.strong[0]) {
      this.ds = a.lit.strong[0];
      this.strongAt = 'board';
    } else {
      const full = fromFull();
      if (full) {
        this.ds = full.strong;
        this.strongAt = full.at;
        this.strongInWholePage = true;
      }
    }
    this.note(`drawn strong: ${this.ds ?? 'unknown'} (${this.strongAt ?? '-'})`);
  }

  /** Strong-number candidates in the whole page after a check, without the labelled numbers that were there before it (the strong board's heading). */
  private wholePage(c: Checked, windows: Window[]): Record<StrongAt, number[]> {
    const found = strongAround([allText(c.round), ...c.round.after.lines].join('\n'), windows);
    const static_ = strongAround(c.round.before.lines.join('\n'), []).label;
    return { ...found, label: found.label.filter((n) => !static_.includes(n)) };
  }

  /** The money: the element that shows the expected amount after round 1 (and 1000 at load, if shown then). */
  private findMoney(amounts0: AmountElement[], amounts1: AmountElement[], expected: number[]) {
    const related = (p: string, q: string) => p === q || p.startsWith(`${q} >`) || q.startsWith(`${p} >`);
    const with1000 = amounts0.filter((e) => parseAmounts(e.text).includes(START_MONEY));
    const hits = amounts1.filter((e) => parseAmounts(e.text).some((v) => expected.includes(v)));
    if (hits.length) {
      const atStart = hits.find((h) => with1000.some((e) => related(e.path, h.path)));
      this.money = { path: (atStart ?? hits[0]).path, atStart: !!atStart };
      this.moneyOk = true;
      if (!atStart) this.flag('MONEY_NOT_AT_START', 'הסכום מוצג רק אחרי ההגרלה הראשונה');
      this.note(`money at ${this.money.path} (${atStart ? 'shown at load' : 'not at load'})`);
      return;
    }
    const moneyLike = with1000.filter((e) => MONEY_WORDS.test(e.context) || MONEY_WORDS.test(e.text));
    if (moneyLike.length) {
      const e = moneyLike[0];
      const now = amounts1.find((x) => x.path === e.path);
      const value = now ? parseAmounts(now.text)[0] : undefined;
      this.money = { path: e.path, atStart: true };
      this.flag(
        'MONEY_NOT_UPDATED',
        value === START_MONEY || value === undefined
          ? `אחרי הגרלה הסכום נשאר ${START_MONEY}`
          : `אחרי הגרלה ראשונה הסכום ${value} במקום ${expected.join(' או ')}`,
      );
      return;
    }
    this.flag('NO_MONEY_SHOWN', 'לא נמצא בדף הסכום שבידי המשתמש (1000 בתחילת המשחק)');
  }

  // ------------------------------------------------------------------------------------------
  // The drawn strong when the page does not show it: the ticket of the six with each strong, by the money.

  private async strongSearch() {
    const seen = new Map<number, number | undefined>();
    for (let strong = 1; strong <= 7; strong++) {
      const value = await this.load({}, async (s) => {
        const picks = { six: this.D!, strong: [strong] };
        if ((await this.fill(s, picks, `strong ${strong}`)) === false) return undefined;
        const c = await this.check(s, picks, R1, `strong ${strong}`);
        return this.sameDrawAgain(c) ? this.moneyNow(s) : undefined;
      });
      seen.set(strong, value);
      const values = [...seen.values()].filter((v): v is number => v !== undefined);
      const odd = [...seen.entries()].filter(([, v]) => v !== undefined && values.filter((x) => x === v).length === 1);
      if (values.length >= 3 && odd.length === 1 && new Set(values).size === 2) {
        this.ds = odd[0][0];
        this.strongAt = 'money';
        break;
      }
    }
    this.note(`strong by money: ${this.ds ?? 'not found'} ${JSON.stringify([...seen])}`);
    if (this.ds !== undefined) this.flag('RESULTS_PARTIAL', 'המספר החזק שהוגרל לא מוצג בתוצאות');
    else this.unsure.push('לא זוהה המספר החזק שהוגרל');
  }

  // ------------------------------------------------------------------------------------------
  // Prizes: replays of the learned draw with tickets that must win (or not).

  private async prizes() {
    const D = this.D!;
    const ds = this.ds!;
    const other = (ds % 7) + 1;
    const nonD = Array.from({ length: 37 }, (_, i) => i + 1).filter((n) => !D.includes(n));
    const cases = [
      { name: '6 מספרים + חזק', picks: { six: D, strong: [ds] }, prize: 1000, win: true },
      { name: '6 מספרים', picks: { six: D, strong: [other] }, prize: 600 },
      { name: '4 מספרים + חזק', picks: { six: [...D.slice(0, 4), ...nonD.slice(0, 2)], strong: [ds] }, prize: 400 },
      { name: 'ניחוש לא מזכה', picks: { six: [...D.slice(0, 3), ...nonD.slice(0, 3)], strong: [ds] }, prize: 0, near: true },
      { name: 'ניחוש לא מזכה', picks: { six: [...D.slice(0, 4), ...nonD.slice(0, 2)], strong: [other] }, prize: 0, near: true },
    ];
    const wrong: string[] = [];
    const set: string[] = [];
    let noCost = false;
    let nearWrong = false;
    for (const k of cases) {
      const out = await this.load({}, async (s) => {
        const filled = await this.fill(s, k.picks, `prize ${k.prize}`);
        if (filled === false) return undefined;
        const c = await this.check(s, k.picks, R1, `prize ${k.prize} (${ticket(k.picks)})`);
        if (!this.sameDrawAgain(c)) {
          this.note('the replay drew something else');
          return undefined;
        }
        const text = await s.textAt(this.money!.path);
        return { c, amounts: text === null ? [] : parseAmounts(text) };
      });
      if (!out) {
        this.unsure.push(`חישוב הזכייה (${k.name})`);
        continue;
      }
      if (k.win) this.winRound = out.c.round;
      if (k.near && !this.lossRound) this.lossRound = out.c.round;
      const all = out.amounts.map((v) => diagnoseMoney(START_MONEY, v, [k.prize]));
      const verdict: MoneyVerdict = all.includes('ok') ? 'ok' : (all.find((v) => v === 'set' || v === 'no-cost') ?? all[0] ?? 'unknown');
      const observed = out.amounts[0];
      const should = START_MONEY - TICKET_PRICE + k.prize;
      this.note(`prize ${k.prize}: money ${out.amounts.join('/')} → ${verdict}`);
      if (verdict === 'unknown') this.unsure.push(`חישוב הזכייה (${k.name}): הסכום לא נקרא`);
      else if (verdict === 'set') set.push(`${k.name}: הסכום ${observed} במקום ${should}`);
      else if (verdict === 'no-cost') noCost = true;
      else if (verdict !== 'ok' && !(k.near && nearWrong)) {
        wrong.push(`${k.name}${k.near ? ` (${ticket(k.picks)} מול ההגרלה ${list(D)} + ${ds})` : ''}: הסכום ${observed} במקום ${should}`);
        nearWrong ||= !!k.near;
      }
    }
    if (set.length) this.flag('PRIZE_SET_NOT_ADDED', set.join('; '));
    if (noCost) this.flag('COST_ONLY_ON_LOSS', 'בזכייה הסכום גדל בסכום הפרס בלי להוריד את מחיר הכרטיס');
    if (wrong.length) this.flag('PRIZE_WRONG', wrong.join('; '), wrong.length);
  }

  // ------------------------------------------------------------------------------------------
  // Validation: an empty ticket, five numbers and a strong, six without a strong.

  private async validation() {
    const m = this.model;
    const noPlaceholder = (p: Picker) => p.kind === 'select' && !p.multiple;
    const cases: { name: string; picks: Picks }[] = [
      { name: 'טופס ריק', picks: { six: [], strong: [] } },
      { name: '5 מספרים ומספר חזק', picks: { six: X.six.slice(0, 5), strong: X.strong } },
      { name: '6 מספרים בלי מספר חזק', picks: { six: X.six, strong: [] } },
    ];
    const accepted: string[] = [];
    const silent: string[] = [];
    const charged: string[] = [];
    const cleared: string[] = [];
    for (const k of cases) {
      const out = await this.load({}, async (s) => {
        const start = await this.read(s);
        // A select without an empty choice always holds a number: these tickets can't be made with it.
        if (k.picks.six.length < 6 && noPlaceholder(m.six!) && start?.six.length === 6) return undefined;
        if (!k.picks.strong.length && noPlaceholder(m.strong!) && start?.strong.length) return undefined;
        const filled = await this.fill(s, k.picks, `invalid: ${k.name}`);
        if (filled === false) return undefined;
        const before = await this.moneyNow(s);
        const c = await this.check(s, k.picks, R1, `invalid: ${k.name}`);
        const after = await this.moneyNow(s);
        return { c, before, after, picks: await this.read(s) };
      });
      if (!out) continue;
      const { c, before, after } = out;
      if (c.round.navigated) continue;
      if (this.drew(c, before, after)) {
        accepted.push(k.name);
        continue;
      }
      const told = c.round.clicked !== 'ok' || changedAnything(c.round);
      if (!told) silent.push(k.name);
      if (before !== undefined && after !== undefined && after < before) charged.push(k.name);
      if (k.picks.six.length && out.picks && !samePicks(out.picks, k.picks)) cleared.push(k.name);
    }
    if (accepted.length >= 2) {
      this.flag('NO_VALIDATION', `התבצעה הגרלה עם: ${accepted.join(', ')}`);
      return;
    }
    if (accepted.length === 1) this.flag('VALIDATION_PARTIAL', `התבצעה הגרלה עם: ${accepted[0]}`);
    if (silent.length) this.flag('NO_COMPLETE_MESSAGE', `לא הוצגה הודעה עבור: ${silent.join(', ')}`);
    if (charged.length) this.flag('CHARGED_ON_INVALID', charged.join(', '));
    if (cleared.length) this.flag('CLEARED_ON_INVALID', cleared.join(', '));
  }

  // ------------------------------------------------------------------------------------------
  // What the board lets the player choose: 7 numbers, 2 strongs, the same number twice, out of range.

  private async limits() {
    const six = this.model.six!;
    const strong = this.model.strong!;
    const tryTicket = (picks: Picks, label: string) =>
      this.load({}, async (s) => {
        await s.setTo(this.model, picks, this.marks, label);
        const got = await this.read(s);
        const before = await this.moneyNow(s);
        const c = await this.check(s, picks, R1, label);
        return { got, drew: c.round.clicked === 'ok' && this.drew(c, before, await this.moneyNow(s)), c };
      });

    // A page without any validation accepts these too: that is NO_VALIDATION alone.
    const counted = !this.has('NO_VALIDATION');
    if ((six.kind === 'toggle' || six.kind === 'cell') && counted) {
      const seven = { six: [...X.six, 1], strong: X.strong };
      const r = await tryTicket(seven, 'seven numbers');
      if (r.got && r.got.six.length >= 7 && r.drew) this.flag('MORE_THAN_SIX', `נבחרו 7 מספרים (${list(r.got.six)}) וההגרלה התבצעה`);

      // A number picked and unpicked, then a full ticket: a page that counts clicks refuses it.
      const out = await this.load({}, async (s) => {
        await s.setTo(this.model, { six: [1], strong: [] }, this.marks, 'click 1');
        await s.setTo(this.model, { six: [], strong: [] }, this.marks, 'unclick 1');
        const filled = await this.fill(s, X, 'after unclick');
        const before = await this.moneyNow(s);
        const c = await this.check(s, X, R1, 'after unclick');
        return { filled, c, drew: this.drew(c, before, await this.moneyNow(s)) };
      });
      if (out.filled === false || (out.filled && out.c.round.clicked === 'ok' && !out.drew)) {
        this.flag('COUNTS_CLICKS', 'אחרי בחירה וביטול של מספר, טופס מלא נדחה');
      }
    }
    if ((six.kind === 'select' || six.kind === 'input') && !six.multiple) {
      const dup = { six: [X.six[0], ...X.six.slice(0, 5)], strong: X.strong };
      const r = await tryTicket(dup, 'duplicate');
      if (r.got && r.got.six.length === 6 && new Set(r.got.six).size < 6 && r.drew) this.flag('DUPLICATES', `נבחר ${X.six[0]} פעמיים וההגרלה התבצעה`);
    }
    if (six.kind === 'input' && !six.range) {
      const r = await tryTicket({ six: [...X.six.slice(0, 5), 38], strong: X.strong }, 'number 38');
      if (r.got?.six.includes(38) && r.drew) this.flag('OUT_OF_RANGE', 'המספר 38 התקבל וההגרלה התבצעה');
    }
    if ((strong.kind === 'toggle' || strong.kind === 'cell') && counted) {
      const r = await tryTicket({ six: X.six, strong: [1, 2] }, 'two strongs');
      if (r.got && r.got.strong.length >= 2 && r.drew) this.flag('TWO_STRONG', `נבחרו שני מספרים חזקים (${list(r.got.strong)}) וההגרלה התבצעה`);
    }
    if (strong.kind === 'input' && !strong.range && !this.has('OUT_OF_RANGE')) {
      const r = await tryTicket({ six: X.six, strong: [8] }, 'strong 8');
      if (r.got?.strong.includes(8) && r.drew) this.flag('OUT_OF_RANGE', 'המספר החזק 8 התקבל וההגרלה התבצעה');
    }
  }

  // ------------------------------------------------------------------------------------------
  // "End draws": a message, the controls disabled, "lucky pick" disabled too.

  private async end() {
    const m = this.model;
    if (!m.buttons.end) return;
    await this.load({}, async (s) => {
      await this.fill(s, X, 'end: fill');
      await this.check(s, X, R1, 'end: round');
      const end = await s.observe('end', () => s.clickButton(m.buttons.end, 'end'));
      if (end.clicked !== 'ok') {
        this.unsure.push(`כפתור "${m.buttons.end!.text}" לא לחיץ`);
        return;
      }
      if (end.navigated) {
        this.unsure.push(`בלחיצה על "${m.buttons.end!.text}" הדף נטען מחדש`);
        return;
      }
      if (!changedAnything(end)) this.flag('END_NO_MESSAGE');
      if (m.buttons.auto) {
        const before = await this.read(s);
        const auto = await s.observe('auto after end', () => s.clickButton(m.buttons.auto, 'auto after end'));
        const after = await this.read(s);
        if (auto.clicked === 'ok' && before && after && !samePicks(before, after) && after.six.length >= 6) this.flag('AUTO_STILL_ACTIVE');
      }
      if (!(await this.usable(s))) return;
      const filled = await this.fill(s, X, 'after end: fill');
      const before = await this.moneyNow(s);
      const c = await this.check(s, X, R2, 'after end');
      if (filled !== false && c.round.clicked === 'ok' && this.drew(c, before, await this.moneyNow(s))) this.flag('END_NOT_DISABLED', 'אחרי הסיום עדיין אפשר למלא את הטופס ולהגריל');
    });
  }

  // ------------------------------------------------------------------------------------------
  // "Lucky pick": a valid random ticket that replaces a partial one, different each time, and accepted.

  private async auto() {
    const m = this.model;
    await this.load({}, async (s) => {
      const manual = { six: X.six.slice(0, 3), strong: [] };
      await s.setTo(m, manual, this.marks, 'auto: manual picks');
      const first = await s.observe('auto 1', () => s.clickButton(m.buttons.auto, 'auto 1'));
      const p1 = await this.read(s);
      if (first.clicked !== 'ok' || !p1) {
        if (first.clicked !== 'ok') this.unsure.push(`כפתור "${m.buttons.auto!.text}" לא לחיץ`);
        return;
      }
      const problems: string[] = [];
      const valid = (p: Picks) => p.six.length === 6 && new Set(p.six).size === 6 && p.six.every((n) => n >= 1 && n <= 37) && p.strong.length === 1 && p.strong[0] >= 1 && p.strong[0] <= 7;
      if (!valid(p1)) problems.push(`הטופס מולא ב-${ticket(p1)}`);
      else if (manual.six.every((n) => p1.six.includes(n))) problems.push('הבחירות הקיימות נשארו ולא נדרסו');
      await s.observe('auto 2', () => s.clickButton(m.buttons.auto, 'auto 2'));
      const p2 = await this.read(s);
      if (p2 && valid(p1) && samePicks(p1, p2)) problems.push('שתי לחיצות נתנו את אותן הבחירות');
      if (p2 && valid(p2)) {
        const before = await this.moneyNow(s);
        const c = await this.check(s, p2, R1, 'auto: check');
        if (c.round.clicked !== 'ok' || !this.drew(c, before, await this.moneyNow(s))) problems.push('הטופס שמולא לא התקבל בלחיצה על "בדיקת הגרלה"');
      }
      if (problems.length) this.flag('AUTO_INVALID', problems.join('; '));
    });
  }

  // ------------------------------------------------------------------------------------------
  // The draw's range: Math.random at its edges must give 37 and 1 (strong 7 and 1).

  private async range() {
    if (!this.D) return;
    const problems: string[] = [];
    for (const edge of ['hi', 'lo'] as const) {
      const script = rangeScript(edge === 'hi' ? RANGE_HI : RANGE_LO);
      const out = await this.load({ script }, async (s) => {
        if ((await this.fill(s, X, `range ${edge}`)) === false) return undefined;
        return this.check(s, X, R1, `range ${edge}`, script);
      });
      if (!out || out.round.rngCalls > 14) continue; // a shuffle: the edges don't map to the ends
      const text = allText(out.round);
      const windows = this.drawOnBoard ? [] : windowsOf(text, (w) => rangeExtra(w) !== undefined && !sameSet(w, X.six));
      const drawn = this.drawOnBoard ? out.lit.six : windows[0]?.six;
      const extra = drawn && rangeExtra(drawn);
      if (extra === undefined) {
        this.note(`range ${edge}: the draw was not found`);
        continue;
      }
      const six = rangeVerdict(edge, extra, 37);
      if (six === 'out') problems.push(`הוגרל המספר ${extra}`);
      if (six === 'no-top') problems.push('המספר 37 לא יכול לצאת');
      if (this.strongAt === 'board' && out.lit.strong.length === 1) {
        const v = rangeVerdict(edge, out.lit.strong[0], 7);
        if (v === 'no-top') problems.push('המספר החזק 7 לא יכול לצאת');
      } else if (this.strongAt === 'after' || this.strongAt === 'before' || this.strongAt === 'label') {
        const near = (this.strongInWholePage ? this.wholePage(out, windows) : strongAround(text, windows))[this.strongAt].filter((n) => !X.strong.includes(n));
        const strong = near.length === 1 ? near[0] : undefined;
        if (strong !== undefined) {
          const v = rangeVerdict(edge, strong, 7);
          if (v === 'out') problems.push(`הוגרל מספר חזק ${strong}`);
          if (v === 'no-top') problems.push('המספר החזק 7 לא יכול לצאת');
        }
      }
      this.note(`range ${edge}: extra ${extra}`);
    }
    if (problems.length) this.flag('DRAW_RANGE', [...new Set(problems)].join('; '));
  }

  // ------------------------------------------------------------------------------------------
  // After all scenarios: the win/loss indication, the bonus hint, JS errors.

  private outcome() {
    this.scenario = 'outcome';
    const loss = this.lossRound;
    const win = this.winRound;
    if (!loss) return;
    const lossText = withoutDigits(allText(loss).split('\n'));
    if (win) {
      const winText = withoutDigits(allText(win).split('\n'));
      const sameAnims = sameList(loss.anims, win.anims);
      if (lossText === winText && sameAnims) this.flag('NO_OUTCOME', 'ההודעה בזכייה ובהפסד זהה');
      const anims = (r: Round) => [...new Set(r.anims.map((a) => a.split(' ')[0]))];
      if (loss.anims.length && win.anims.length && !sameAnims) {
        this.facts.hints.push(`בונוס? בזכייה רצות האנימציות ${anims(win).join(', ')} ובהפסד ${anims(loss).join(', ')} – יש לבדוק ידנית אם מגיע בונוס`);
      }
    } else if (!LOSS_WORDS.test(allText(loss))) this.unsure.push('חיווי הצלחה/כישלון (לא נמצאה הודעת הפסד, וזכייה לא נבדקה)');
  }

  private jsErrors() {
    for (const [scenario, errors] of this.errorsBy) {
      if (!errors.length) continue;
      const wrong = this.facts.findings.some((f) => f.scenario === scenario && f.key !== 'JS_ERRORS');
      if (wrong) {
        this.scenario = scenario;
        this.flag('JS_ERRORS', short(errors[0], 150));
        return;
      }
    }
  }
}

/**
 * Sets of board items the check lit up: for each class (not the selection mark), the items that have
 * it after the check, when they are `count` items and a different set had it before.
 */
function litItems(p: Picker | undefined, before: string[][], after: string[][], count: number, mark?: Mark): number[][] {
  if (!p?.items.length) return [];
  const out: number[][] = [];
  for (const c of new Set(after.flat())) {
    if (mark?.added.includes(c)) continue;
    const now = p.items.filter((_, i) => (after[i] ?? []).includes(c)).map((it) => it.n);
    const was = p.items.filter((_, i) => (before[i] ?? []).includes(c)).map((it) => it.n);
    if (now.length === count && !sameSet(now, was)) out.push(now);
  }
  return out;
}

/** How a selected cell looks different: classes added/removed, else attributes, style or computed colours. */
function markOf(
  before: { cls: string[]; attrs: string; style: string; cs: string },
  after: { cls: string[]; attrs: string; style: string; cs: string },
  back: { cls: string[]; attrs: string; style: string; cs: string },
): Mark | undefined {
  const added = after.cls.filter((c) => !before.cls.includes(c));
  const removed = before.cls.filter((c) => !after.cls.includes(c));
  if ((added.length || removed.length) && sameList(back.cls, before.cls)) return { added, removed };
  for (const field of ['attrs', 'style', 'cs'] as const) {
    if (after[field] !== before[field] && back[field] === before[field]) return { added: [], removed: [], field, value: after[field] };
  }
  return undefined;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
