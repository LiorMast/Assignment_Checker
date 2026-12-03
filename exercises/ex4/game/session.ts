import type { BrowserContext, Page } from '@playwright/test';
import type { Site } from '../../../grader/fixtures';
import { firstLine } from '../../../grader/grader';
import { instrument, type AmountElement, type ButtonRef, type LayoutFacts, type Mark, type Model, type Picker, type Snapshot } from './inpage';
import { insertedLines, type Picks } from './rules';

/**
 * One load of the student's game: a fresh browser context (clean storage, its own fake clock) with
 * the in-page instrumentation, and the actions the scenarios use. The fixture's own page is never
 * touched, so the layout crawl and the procedure checks see the page as it was opened.
 */

/** Set by the self-tests: requests that would leave the machine fail. */
export const gameOptions = { blockNetwork: false };

export const LOAD_SEED = 20261203;
const FIXED_TIME = new Date('2026-12-10T10:00:00+02:00');
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** A load that stopped answering (e.g. a busy-wait loop under the fake clock). */
export class HangError extends Error {}

export interface LogEntry {
  message: string;
  /** The scenario step it happened in. */
  phase: string;
}

export interface Round {
  /** What happened to the click: 'ok', or the button was disabled / hidden / missing. */
  clicked: 'ok' | 'disabled' | 'hidden' | 'missing';
  before: Snapshot;
  after: Snapshot;
  /** Lines of the page text that the action added. */
  inserted: string[];
  /** Native dialogs (alert / confirm / prompt) during the action. */
  alerts: string[];
  /** <dialog> elements that were open after the action. */
  dialogs: string[];
  errors: string[];
  /** Math.random calls during the action. */
  rngCalls: number;
  /** Animations that started during the action. */
  anims: string[];
  /** The page navigated (e.g. a form that was submitted): the game state is gone. */
  navigated: boolean;
}

export interface SessionOptions {
  seed?: number;
  script?: number[];
  clock?: boolean;
  /** Buttons to click after the load (the board appears only after a start button). */
  prefix?: string[];
}

export interface Marks {
  six?: Mark;
  strong?: Mark;
}

export class GameSession {
  phase = 'load';
  readonly alerts: LogEntry[] = [];
  /** Texts of <dialog>s the driver closed (messages shown while selecting, too). */
  readonly dialogs: LogEntry[] = [];
  readonly errors: LogEntry[] = [];
  readonly requests = new Set<string>();
  navigations = 0;

  private constructor(
    readonly site: Site,
    readonly context: BrowserContext,
    readonly page: Page,
    readonly clock: boolean,
  ) {}

  static async open(site: Site, options: SessionOptions = {}): Promise<GameSession> {
    const browser = site.page.context().browser();
    if (!browser) throw new Error('no browser to open a game session in');
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      locale: 'he-IL',
      timezoneId: 'Asia/Jerusalem',
      colorScheme: 'light',
    });
    const clock = options.clock ?? true;
    try {
      if (gameOptions.blockNetwork) await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort('internetdisconnected'));
      if (clock) await context.clock.install({ time: FIXED_TIME });
      await context.addInitScript(instrument, { seed: options.seed ?? LOAD_SEED, script: options.script });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const session = new GameSession(site, context, page, clock);
      page.on('dialog', (dialog) => {
        session.alerts.push({ message: `${dialog.type()}: ${dialog.message()}`, phase: session.phase });
        dialog.accept(dialog.type() === 'prompt' ? dialog.defaultValue() : undefined).catch(() => {});
      });
      page.on('pageerror', (error) => session.errors.push({ message: firstLine(error), phase: session.phase }));
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) session.navigations++;
      });
      page.on('request', (request) => session.requests.add(request.url()));
      await session.guard(page.goto(site.baseUrl + encodePath(site.submission.entry!), { waitUntil: 'load', timeout: 20_000 }), 22_000);
      await session.settle();
      for (const path of options.prefix ?? []) {
        await session.click(path);
        await session.settle();
      }
      session.navigations = 0;
      return session;
    } catch (error) {
      await context.close().catch(() => {});
      throw error;
    }
  }

  async close() {
    await this.context.close().catch(() => {});
  }

  /** Fails with HangError when the page stops answering (the caller reloads without the fake clock). */
  private async guard<T>(promise: Promise<T>, ms = 8000): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new HangError(`the page did not answer for ${ms / 1000}s (${this.phase})`)), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private g<T>(fn: string, ...args: unknown[]): Promise<T> {
    return this.guard(this.page.evaluate(([name, rest]) => (window as any).__g4[name as string](...(rest as unknown[])), [fn, args] as const) as Promise<T>);
  }

  /** Runs pending timers (reveals one by one, delayed messages), finishes animations, waits for a stable page. */
  async settle(quick = false) {
    if (this.clock) {
      try {
        await this.guard(this.page.clock.runFor(quick ? 600 : 10_000));
      } catch (error) {
        if (error instanceof HangError) throw error;
        this.errors.push({ message: firstLine(error), phase: this.phase });
      }
    }
    if (quick) {
      if (!this.clock) await this.page.waitForTimeout(150);
      return;
    }
    await this.g<number>('finishAnimations').catch((e) => {
      if (e instanceof HangError) throw e;
    });
    if (this.clock) {
      try {
        await this.guard(this.page.clock.runFor(5000));
      } catch (error) {
        if (error instanceof HangError) throw error;
        this.errors.push({ message: firstLine(error), phase: this.phase });
      }
    }
    // A stable page: two readings of the text in a row are the same (longer without the fake clock).
    const step = this.clock ? 50 : 300;
    const limit = this.clock ? 1500 : 4000;
    let previous = await this.bodyText();
    for (let waited = 0; waited < limit; waited += step) {
      await this.page.waitForTimeout(step);
      const current = await this.bodyText();
      if (current === previous) break;
      previous = current;
    }
  }

  private bodyText(): Promise<string> {
    return this.guard(this.page.evaluate(() => document.body?.innerText ?? ''));
  }

  discover(): Promise<Model> {
    return this.g<Model>('discover');
  }

  snapshot(): Promise<Snapshot> {
    return this.g<Snapshot>('snapshot');
  }

  amountElements(): Promise<AmountElement[]> {
    return this.g<AmountElement[]>('amountElements');
  }

  textAt(path: string): Promise<string | null> {
    return this.g<string | null>('textAt', path);
  }

  layout(model: Model): Promise<LayoutFacts> {
    return this.g<LayoutFacts>('layout', model);
  }

  private calls(): Promise<number> {
    return this.guard(this.page.evaluate(() => (window as any).__g4?.calls ?? 0));
  }

  private anims(): Promise<string[]> {
    return this.guard(this.page.evaluate(() => (window as any).__g4?.anims ?? []));
  }

  signature(path: string): Promise<{ cls: string[]; attrs: string; style: string; cs: string } | null> {
    return this.g('signature', path);
  }

  buttonState(ref?: ButtonRef): Promise<Round['clicked']> {
    return ref ? this.g<Round['clicked']>('buttonState', ref.path) : Promise.resolve('missing');
  }

  pickerUsable(picker: Picker): Promise<boolean> {
    return this.g<boolean>('pickerUsable', picker);
  }

  /** Closes open <dialog>s (after reading them) and moves the mouse away, so hover styles don't count as selection. */
  async tidy(): Promise<string[]> {
    const texts = await this.closeDialogs();
    await this.page.mouse.move(1, 1).catch(() => {});
    return texts;
  }

  private async closeDialogs(): Promise<string[]> {
    const texts = await this.g<string[]>('closeDialogs');
    for (const message of texts) this.dialogs.push({ message, phase: this.phase });
    return texts;
  }

  boardSigs(picker: Picker): Promise<string[][]> {
    return this.g<string[][]>('boardSigs', picker);
  }

  /** Clicks like a user; through the page when something covers the element. */
  async click(path: string) {
    const locator = this.page.locator(path).first();
    try {
      await this.guard(locator.click({ timeout: 1500 }), 6000);
    } catch (error) {
      if (error instanceof HangError) throw error;
      const ok = await this.g<boolean>('domClick', path);
      if (!ok) throw new Error(`no element at ${path}`);
    }
  }

  async clickButton(ref: ButtonRef | undefined, label: string): Promise<Round['clicked']> {
    if (!ref) return 'missing';
    this.phase = label;
    const state = await this.buttonState(ref);
    if (state !== 'ok') return state;
    await this.click(ref.path);
    return 'ok';
  }

  /** Sets one picker to `numbers` (toggles and cells are clicked: they must start unselected). */
  async setPicker(picker: Picker, numbers: number[]) {
    if (picker.kind === 'toggle' || picker.kind === 'cell') {
      for (const n of numbers) {
        const item = picker.items.find((it) => it.n === n);
        if (!item) continue;
        await this.click(item.click);
        await this.settle(true);
        await this.closeDialogs();
      }
      return;
    }
    if (picker.kind === 'select') {
      if (picker.multiple) {
        const indexes: number[] = [];
        for (const n of numbers) indexes.push(await this.g<number>('optionIndex', picker.slots[0], n));
        await this.guard(this.page.locator(picker.slots[0]).selectOption(indexes.filter((i) => i >= 0).map((index) => ({ index }))));
        await this.settle(true);
        return;
      }
      for (let i = 0; i < numbers.length && i < picker.slots.length; i++) {
        const index = await this.g<number>('optionIndex', picker.slots[i], numbers[i]);
        if (index < 0) continue;
        try {
          await this.guard(this.page.locator(picker.slots[i]).selectOption({ index }, { timeout: 1500 }));
        } catch (error) {
          if (error instanceof HangError) throw error;
        }
        await this.settle(true);
      }
      return;
    }
    for (let i = 0; i < numbers.length && i < picker.slots.length; i++) {
      const slot = picker.slots[i];
      if (picker.range) await this.g('setValue', slot, String(numbers[i]));
      else {
        const input = this.page.locator(slot);
        try {
          await this.guard(input.fill('', { timeout: 1500 }));
          await this.guard(input.pressSequentially(String(numbers[i]), { timeout: 1500 }));
          await this.guard(input.blur({ timeout: 1500 }));
        } catch (error) {
          if (error instanceof HangError) throw error;
          await this.g('setValue', slot, String(numbers[i]));
        }
      }
      await this.settle(true);
    }
  }

  /**
   * Sets the board to `target`: toggles and cells are clicked only where they differ from the
   * current picks (a board the page did not clear is not flipped back), selects and inputs are set.
   */
  async setTo(model: Model, target: Picks, marks: Marks, label = 'fill') {
    this.phase = label;
    const current = (await this.readPicks(model, marks)) ?? { six: [], strong: [] };
    for (const [picker, want, have] of [
      [model.six, target.six, current.six],
      [model.strong, target.strong, current.strong],
    ] as const) {
      if (!picker) continue;
      if (picker.kind === 'toggle' || picker.kind === 'cell') {
        const off = have.filter((n) => !want.includes(n));
        const on = want.filter((n) => !have.includes(n));
        await this.setPicker(picker, [...off, ...on]);
      } else await this.setPicker(picker, want);
    }
    await this.settle();
    await this.tidy();
  }

  async readPicks(model: Model, marks: Marks): Promise<Picks | null> {
    if (!model.six || !model.strong) return null;
    const six = await this.g<number[] | null>('readPicker', model.six, marks.six);
    const strong = await this.g<number[] | null>('readPicker', model.strong, marks.strong);
    return six && strong ? { six, strong } : null;
  }

  async reseed(seed: number, script?: number[]) {
    await this.guard(this.page.evaluate(([s, sc]) => (window as any).__g4.reseed(s, sc), [seed, script] as const));
  }

  /**
   * Runs `act` (a click) and reports what changed on the page: the lines it added, dialogs,
   * errors, Math.random calls and animations.
   */
  async observe(label: string, act: () => Promise<Round['clicked']>): Promise<Round> {
    const before = await this.snapshot();
    const alertsAt = this.alerts.length;
    const errorsAt = this.errors.length;
    const navigationsAt = this.navigations;
    const callsAt = await this.calls();
    const animsAt = (await this.anims()).length;
    this.phase = label;
    const clicked = await act();
    let after = before;
    let dialogs: string[] = [];
    let rngCalls = 0;
    let anims: string[] = [];
    if (this.navigations === navigationsAt) {
      await this.settle();
      after = await this.snapshot();
      dialogs = after.dialogs;
      rngCalls = (await this.calls()) - callsAt;
      anims = (await this.anims()).slice(animsAt);
      await this.tidy();
    } else {
      await this.page.waitForLoadState('load').catch(() => {});
    }
    return {
      clicked,
      before,
      after,
      inserted: insertedLines(before.lines, after.lines),
      alerts: this.alerts.slice(alertsAt).map((a) => a.message),
      dialogs,
      errors: this.errors.slice(errorsAt).map((e) => e.message),
      rngCalls,
      anims,
      navigated: this.navigations !== navigationsAt,
    };
  }

  /** Clicks "check" right after reseeding Math.random, so a replay draws the same numbers. */
  check(model: Model, seed: number, label: string, script?: number[]): Promise<Round> {
    return this.observe(label, async () => {
      await this.reseed(seed, script);
      return this.clickButton(model.buttons.check, label);
    });
  }

  /** The calls made so far (e.g. at load, for a draw prepared in advance). */
  loadCalls(): Promise<number> {
    return this.calls();
  }

  async setWidth(width: number) {
    await this.page.setViewportSize({ width, height: width < 960 ? 800 : 1080 });
    await this.page.waitForTimeout(100);
  }
}

/** Opens a session, runs `body`, and closes it; a load that hangs under the fake clock is retried once without it. */
export async function withSession<T>(site: Site, options: SessionOptions, body: (s: GameSession) => Promise<T>, onRetry?: (why: string) => void): Promise<T> {
  for (const clock of options.clock === false ? [false] : [true, false]) {
    let session: GameSession | undefined;
    try {
      session = await GameSession.open(site, { ...options, clock });
      return await body(session);
    } catch (error) {
      if (!(error instanceof HangError) || !clock) throw error;
      onRetry?.(error.message);
    } finally {
      await session?.close();
    }
  }
  throw new Error('unreachable');
}
