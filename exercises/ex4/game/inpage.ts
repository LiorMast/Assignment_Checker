/**
 * The game driver's code inside the student's page. `instrument` is added as an init script to every
 * load (it runs before the page's own scripts) and must be self-contained: Playwright sends its source.
 * It makes the page deterministic (a seeded Math.random), records what the node side can't see (event
 * listeners, <dialog>s, animations) and installs the helpers the driver calls through `window.__g4`.
 */

export interface InstrumentConfig {
  seed: number;
  /** Values Math.random returns first (then the seeded stream), for the range test. */
  script?: number[];
}

export type PickerKind = 'toggle' | 'cell' | 'select' | 'input';

export interface PickerItem {
  n: number;
  /** The element that holds the number (an input for toggles, the ball for cells). */
  path: string;
  /** What to click: a toggle's visible label when the input itself is hidden. */
  click: string;
}

export interface Picker {
  kind: PickerKind;
  /** toggle / cell: one item per number. */
  items: PickerItem[];
  /** select / input: one slot per number to choose. */
  slots: string[];
  multiple?: boolean;
  range?: boolean;
  /** The smallest element holding the picker (for the layout comparison). */
  container: string;
}

export interface ButtonRef {
  path: string;
  text: string;
  exact: boolean;
}

export interface Model {
  six?: Picker;
  strong?: Picker;
  /** Why the board was not recognized (Hebrew-free, for logs). */
  problems: string[];
  buttons: { check?: ButtonRef; end?: ButtonRef; auto?: ButtonRef; clear?: ButtonRef; start: ButtonRef[] };
  /** Number groups found, for the manual-review reason: e.g. "toggle 1-37, select 1-7". */
  found: string[];
}

/** How a selected cell differs from an unselected one (learned by clicking a cell). */
export interface Mark {
  added: string[];
  removed: string[];
  /** When no class changes: the attribute/style/computed signature after the click. */
  field?: 'attrs' | 'style' | 'cs';
  value?: string;
}

export interface Snapshot {
  lines: string[];
  values: Record<string, string>;
  tables: number;
  dialogs: string[];
  url: string;
}

export interface AmountElement {
  path: string;
  text: string;
  /** The text around it (its label), e.g. "הסכום שבידך: 700 ₪". */
  context: string;
}

export interface LayoutFacts {
  regions: Record<string, { x: number; y: number; w: number; h: number } | null>;
  perRow: number;
  /** Layout declarations of the width media rules that apply at this width. */
  media: string[];
  floats: string[];
  scroll: number;
}

export function instrument(cfg: InstrumentConfig) {
  const w = window as any;
  if (w.__g4) return;

  // --- Deterministic randomness: mulberry32, reseeded by the driver before every check.
  let state = cfg.seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const g: any = {
    calls: 0,
    script: (cfg.script ?? []).slice(),
    dialogs: [] as string[],
    anims: [] as string[],
    listeners: new WeakMap<EventTarget, Set<string>>(),
    rootListeners: new Set<string>(),
  };
  Math.random = function random() {
    g.calls++;
    return g.script.length ? g.script.shift() : next();
  };
  g.reseed = (seed: number, script?: number[]) => {
    state = seed >>> 0;
    g.script = (script ?? []).slice();
  };
  try {
    const original = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = function getRandomValues<T extends ArrayBufferView | null>(array: T): T {
      if (!array || !(array as any).length) return original(array as any) as T;
      const a = array as any;
      const bytes = a.BYTES_PER_ELEMENT ?? 1;
      for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * 2 ** (8 * Math.min(bytes, 4)));
      g.calls++;
      return array;
    } as any;
  } catch {}

  // --- Event listeners: which elements react to clicks (to find clickable number cells).
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: any[]) {
    try {
      if (this === document || this === window || this === document.documentElement || this === document.body) g.rootListeners.add(type);
      else {
        const set = g.listeners.get(this) ?? new Set<string>();
        set.add(type);
        g.listeners.set(this, set);
      }
    } catch {}
    return (add as any).call(this, type, ...rest);
  } as any;

  // --- <dialog> elements: their text is the page's message.
  try {
    for (const name of ['show', 'showModal'] as const) {
      const original = HTMLDialogElement.prototype[name];
      HTMLDialogElement.prototype[name] = function (this: HTMLDialogElement) {
        const result = original.call(this);
        g.openedDialogs = (g.openedDialogs ?? 0) + 1;
        return result;
      };
    }
  } catch {}

  // --- Animations that start (CSS animations, and transitions outside the controls).
  for (const type of ['animationstart', 'transitionrun']) {
    window.addEventListener(
      type,
      (e: any) => {
        const target = e.target as Element;
        if (type === 'transitionrun' && target?.closest?.('button, input, select, label, a, [onclick]')) return;
        const name = type === 'animationstart' ? `@${e.animationName}` : `~${e.propertyName}`;
        const where = target?.id ? `#${target.id}` : target?.classList?.length ? `.${Array.from(target.classList).join('.')}` : (target?.tagName ?? '').toLowerCase();
        g.anims.push(`${name} ${where}`);
      },
      true,
    );
  }

  // ------------------------------------------------------------------------------------------
  // Helpers used by the driver.

  const NUM = /^\s*(\d{1,2})\s*$/;
  const visible = (el: Element | null | undefined): boolean => {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const parent: Element | null = cur.parentElement;
      if (!parent) break;
      const index = Array.prototype.indexOf.call(parent.children, cur) + 1;
      parts.unshift(`${cur.tagName.toLowerCase()}:nth-child(${index})`);
      cur = parent;
    }
    return parts.length ? `body > ${parts.join(' > ')}` : 'body';
  };
  const byPath = (path: string): Element | null => {
    try {
      return document.querySelector(path);
    } catch {
      return null;
    }
  };
  const textOf = (el: Element): string => ((el as HTMLElement).innerText ?? el.textContent ?? '').trim();
  const numberOf = (text: string | null | undefined): number | null => {
    const m = NUM.exec(text ?? '');
    return m ? Number(m[1]) : null;
  };
  const listensToClick = (el: Element): boolean => {
    const set: Set<string> | undefined = g.listeners.get(el);
    return typeof (el as any).onclick === 'function' || typeof (el as any).onmousedown === 'function' || !!set && ['click', 'mousedown', 'pointerdown', 'mouseup', 'pointerup', 'touchstart'].some((t) => set.has(t));
  };
  const commonAncestor = (els: Element[]): Element => {
    if (!els.length) return document.body;
    let anc: Element | null = els[0].parentElement;
    while (anc && !els.every((e) => anc!.contains(e))) anc = anc.parentElement;
    return anc ?? document.body;
  };

  // A toggle's number: its value, its label, aria-label or the text next to it.
  const labelText = (input: HTMLInputElement): string => {
    for (const l of Array.from(input.labels ?? [])) {
      const t = textOf(l);
      if (t) return t;
    }
    return input.getAttribute('aria-label') ?? '';
  };
  const adjacentText = (input: Element): string => {
    let n: ChildNode | null = input.nextSibling;
    while (n && n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim()) n = n.nextSibling;
    if (n && n.nodeType === Node.TEXT_NODE) return (n.textContent ?? '').trim().split(/\s+/)[0] ?? '';
    if (n && n.nodeType === Node.ELEMENT_NODE && !(n as Element).matches('input, select, br')) return textOf(n as Element);
    return '';
  };
  const toggleNumber = (input: HTMLInputElement): number | null => {
    for (const t of [input.value, labelText(input), adjacentText(input)]) {
      const n = numberOf(t);
      if (n !== null) return n;
    }
    const id = /(\d{1,2})$/.exec(input.id || input.name || '');
    return id && input.labels?.length === 0 ? Number(id[1]) : null;
  };

  type Item = { el: Element; n: number; kind: 'toggle' | 'cell'; name?: string; click: Element };

  const toggles = (): Item[] =>
    Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox], input[type=radio]')).flatMap((input) => {
      const n = toggleNumber(input);
      if (n === null || n < 1 || n > 37) return [];
      const label = Array.from(input.labels ?? []).find((l) => visible(l));
      const inputShown = visible(input) && getComputedStyle(input).opacity !== '0';
      if (!inputShown && !label) return [];
      return [{ el: input, n, kind: 'toggle' as const, name: input.name || undefined, click: inputShown ? input : label! }];
    });

  // Cells: the outermost element whose whole text is one number, visible and clickable.
  const cells = (): Item[] => {
    const seen = new Set<Element>();
    const out: Item[] = [];
    const skip = 'script, style, option, select, textarea, input, label, head, title, dialog, table caption';
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.children.length > 1 || el.matches(skip) || el.closest('label, select, dialog')) continue;
      const n = numberOf(el.textContent);
      if (n === null || n < 1 || n > 37) continue;
      let cell: Element = el;
      while (cell.parentElement && cell.parentElement !== document.body && numberOf(cell.parentElement.textContent) === n && cell.parentElement.children.length === 1) cell = cell.parentElement;
      if (seen.has(cell) || !visible(cell)) continue;
      seen.add(cell);
      out.push({ el: cell, n, kind: 'cell', click: cell });
    }
    return out;
  };
  const clickable = (el: Element): boolean => {
    if (el.matches('button, a, [role=button]') || el.closest('button')) return true;
    let cur: Element | null = el;
    for (let i = 0; cur && i <= 4 && cur !== document.body; i++, cur = cur.parentElement) if (listensToClick(cur)) return true;
    return getComputedStyle(el).cursor === 'pointer';
  };

  /** The deepest element that holds exactly the numbers 1..max, each once (items of one kind). */
  const depthOf = (el: Element) => {
    let d = 0;
    for (let a = el.parentElement; a; a = a.parentElement) d++;
    return d;
  };
  const findGroup = (items: Item[], max: number, exclude?: Element): { container: Element; items: Item[] } | undefined => {
    const ancestors = new Set<Element>();
    for (const it of items) for (let a = it.el.parentElement; a && a !== document.documentElement; a = a.parentElement) ancestors.add(a);
    const byDepth = [...ancestors].sort((a, b) => depthOf(b) - depthOf(a));
    for (const anc of byDepth) {
      if (exclude && (anc.contains(exclude) || exclude.contains(anc))) continue;
      const inside = items.filter((it) => anc.contains(it.el));
      if (inside.length !== max) continue;
      const nums = new Set(inside.map((it) => it.n));
      if (nums.size === max && [...nums].every((n) => n >= 1 && n <= max)) return { container: anc, items: inside.sort((a, b) => a.n - b.n) };
    }
    return undefined;
  };

  const optionNumbers = (select: HTMLSelectElement) => {
    const nums: number[] = [];
    let placeholder = false;
    for (const o of Array.from(select.options)) {
      const n = numberOf(o.value) ?? numberOf(o.text);
      if (n === null) placeholder = true;
      else nums.push(n);
    }
    return { nums: [...new Set(nums)].sort((a, b) => a - b), placeholder };
  };
  const isRange = (nums: number[], max: number) => nums.length === max && nums.every((n, i) => n === i + 1);
  const STRONG_HINT = /חזק|strong|power|bonus|בונוס|special/i;
  const hintOf = (el: Element): string => {
    const input = el as HTMLInputElement;
    const label = input.labels ? Array.from(input.labels).map(textOf).join(' ') : '';
    const prev = el.previousElementSibling ? textOf(el.previousElementSibling).slice(0, 60) : '';
    return [el.getAttribute('name'), el.id, el.getAttribute('class'), el.getAttribute('placeholder'), el.getAttribute('aria-label'), label, prev].join(' ');
  };

  const normalize = (t: string) => t.replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

  g.discover = (): Model => {
    const problems: string[] = [];
    const found: string[] = [];
    const describe = (kind: string, max: number) => `${kind} 1-${max}`;
    const picker = (kind: PickerKind, items: Item[], container: Element): Picker => ({
      kind,
      items: items.map((it) => ({ n: it.n, path: pathOf(it.el), click: pathOf(it.click) })),
      slots: [],
      container: pathOf(container),
    });

    // Boards of toggles: by name first, then by container.
    const t = toggles();
    const boardCandidates: { max: number; picker: Picker; el: Element }[] = [];
    const byName = new Map<string, Item[]>();
    for (const it of t) if (it.name) byName.set(it.name, [...(byName.get(it.name) ?? []), it]);
    const used = new Set<Element>();
    for (const [, items] of byName) {
      const nums = [...new Set(items.map((i) => i.n))].sort((a, b) => a - b);
      for (const max of [37, 7]) {
        if (items.length === max && isRange(nums, max)) {
          const container = commonAncestor(items.map((i) => i.el));
          boardCandidates.push({ max, picker: picker('toggle', items.sort((a, b) => a.n - b.n), container), el: container });
          items.forEach((i) => used.add(i.el));
        }
      }
    }
    const rest = t.filter((i) => !used.has(i.el));
    for (const max of [37, 7]) {
      const exclude = boardCandidates.find((b) => b.max === 37)?.el;
      const group = findGroup(rest.filter((i) => !boardCandidates.some((b) => b.el.contains(i.el))), max, max === 7 ? exclude : undefined);
      if (group) boardCandidates.push({ max, picker: picker('toggle', group.items, group.container), el: group.container });
    }
    // Boards of cells.
    const c = cells().filter((it) => !boardCandidates.some((b) => b.el.contains(it.el)));
    for (const max of [37, 7]) {
      const exclude = boardCandidates.find((b) => b.max === 37)?.el;
      const group = findGroup(c, max, max === 7 ? exclude : undefined);
      if (!group) continue;
      const clickableCount = group.items.filter((it) => clickable(it.el)).length;
      if (clickableCount >= group.items.length / 2 || ['click', 'mousedown', 'pointerdown'].some((type) => g.rootListeners.has(type))) {
        boardCandidates.push({ max, picker: picker('cell', group.items, group.container), el: group.container });
      }
    }
    for (const b of boardCandidates) found.push(describe(b.picker.kind, b.max));

    // Selects.
    const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).filter(visible);
    const sixSelects = selects.filter((s) => isRange(optionNumbers(s).nums, 37));
    const strongSelects = selects.filter((s) => isRange(optionNumbers(s).nums, 7));
    const slotPicker = (kind: PickerKind, els: Element[], extra: Partial<Picker> = {}): Picker => ({
      kind,
      items: [],
      slots: els.map(pathOf),
      container: pathOf(commonAncestor(els.length > 1 ? els : [els[0], els[0].parentElement ?? els[0]])),
      ...extra,
    });
    let sixSelect: Picker | undefined;
    const multi = sixSelects.find((s) => s.multiple);
    if (multi) sixSelect = slotPicker('select', [multi], { multiple: true });
    else if (sixSelects.length === 6) sixSelect = slotPicker('select', sixSelects);
    else if (sixSelects.length) problems.push(`${sixSelects.length} selects with 1-37`);
    const strongSelect = strongSelects.length === 1 ? slotPicker('select', strongSelects) : undefined;
    if (sixSelects.length) found.push(`select×${sixSelects.length} 1-37`);
    if (strongSelects.length) found.push(`select×${strongSelects.length} 1-7`);

    // Number / text inputs.
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input')).filter(
      (i) => ['number', 'text', 'tel', 'range', ''].includes(i.type) && visible(i) && !i.readOnly && !/mail|name|phone|search/i.test(i.name + i.id + i.type),
    );
    const max = (i: HTMLInputElement) => Number(i.getAttribute('max'));
    let sixInputs = inputs.filter((i) => max(i) === 37);
    let strongInput = inputs.find((i) => max(i) === 7) ?? inputs.find((i) => !sixInputs.includes(i) && STRONG_HINT.test(hintOf(i)));
    const unclassified = inputs.filter((i) => !sixInputs.includes(i) && i !== strongInput && !(i.getAttribute('max') && max(i) !== 37));
    if (sixInputs.length < 6 && sixInputs.length + unclassified.length >= 6) {
      const extra = unclassified.slice(0, 6 - sixInputs.length);
      sixInputs = [...sixInputs, ...extra];
      if (!strongInput && unclassified.length === extra.length + 1) strongInput = unclassified[extra.length];
    }
    const sixInput = sixInputs.length === 6 ? slotPicker('input', sixInputs, { range: sixInputs.some((i) => i.type === 'range') }) : undefined;
    const strongInputPicker = strongInput ? slotPicker('input', [strongInput], { range: strongInput.type === 'range' }) : undefined;
    if (inputs.length) found.push(`input×${inputs.length}`);

    // One picker for the six, one for the strong: a board first, then selects, then inputs.
    const six = boardCandidates.find((b) => b.max === 37)?.picker ?? sixSelect ?? sixInput;
    const strong = boardCandidates.find((b) => b.max === 7)?.picker ?? strongSelect ?? strongInputPicker;
    if (!six) problems.push('no picker for 6 numbers 1-37');
    if (!strong) problems.push('no picker for the strong number 1-7');

    // Buttons.
    const candidates = new Set<Element>(Array.from(document.querySelectorAll('button, input[type=button], input[type=submit], input[type=reset], [role=button], a, [onclick]')));
    for (const el of Array.from(document.body.querySelectorAll('*'))) if (g.listeners.get(el)?.has('click') && textOf(el).length < 40) candidates.add(el);
    const buttons: Model['buttons'] = { start: [] };
    const ref = (el: Element, text: string, exact: boolean): ButtonRef => ({ path: pathOf(el), text, exact });
    const listed: { el: Element; text: string; norm: string }[] = [];
    for (const el of candidates) {
      if (!visible(el)) continue;
      const text = (el instanceof HTMLInputElement ? el.value : textOf(el)) || el.getAttribute('aria-label') || el.getAttribute('title') || '';
      const norm = normalize(text);
      if (!norm || /^\d+$/.test(norm) || norm.length > 40) continue;
      if ([six, strong].some((p) => p && p.items.some((it) => it.path === pathOf(el) || it.click === pathOf(el)))) continue;
      listed.push({ el, text: text.trim(), norm });
    }
    // Inner elements of a button (a span with a listener) are the same button.
    const outer = listed.filter((b) => !listed.some((o) => o !== b && o.el.contains(b.el)));
    const pick = (exact: string, keyword: RegExp, not?: RegExp) => {
      const hit = outer.find((b) => b.norm === exact);
      if (hit) return ref(hit.el, hit.text, true);
      const loose = outer.find((b) => keyword.test(b.norm) && !(not && not.test(b.norm)));
      return loose ? ref(loose.el, loose.text, false) : undefined;
    };
    buttons.end = pick('סייםהגרלות', /סיי?ם|סיום|סוף|end|finish|quit|stop/i);
    buttons.auto = pick('מזלאוטומטי', /אוטומט|מזל|אקרא|random|auto|lucky/i);
    buttons.check =
      pick('בדיקתהגרלה', /בדיק|בדוק|check/i, /סיי?ם|סיום|אוטומט|מזל|אקרא/) ??
      pick('בדיקתהגרלה', /הגרל|שלח|submit|play|draw|go/i, /סיי?ם|סיום|אוטומט|מזל|אקרא|חדש|נקה|איפוס/);
    buttons.clear = pick('נקה', /נקה|ניקוי|איפוס|אפס|חדש|reset|clear|new/i, /סיי?ם|סיום|אוטומט|מזל/);
    const taken = new Set([buttons.end, buttons.auto, buttons.check, buttons.clear].filter(Boolean).map((b) => b!.path));
    buttons.start = outer
      .filter((b) => !taken.has(pathOf(b.el)) && /התחל|התחיל|start|שחק|play|כניסה|לוח|טופס|מלא/i.test(b.norm))
      .slice(0, 3)
      .map((b) => ref(b.el, b.text, false));

    return { six, strong, problems, buttons, found };
  };

  /** The signature of a cell, to tell a selected one (mark) from the others. */
  g.signature = (path: string) => {
    const el = byPath(path);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const attrs = Array.from(el.attributes)
      .filter((a) => /^(aria-pressed|aria-checked|aria-selected|data-)/.test(a.name))
      .map((a) => `${a.name}=${a.value}`)
      .join(';');
    const child = el.firstElementChild;
    return {
      cls: Array.from(el.classList).concat(child ? Array.from(child.classList).map((c) => `>${c}`) : []),
      attrs,
      style: el.getAttribute('style') ?? '',
      cs: [cs.backgroundColor, cs.color, cs.borderColor, cs.opacity, cs.transform, cs.boxShadow, cs.outlineStyle, cs.backgroundImage].join('|'),
    };
  };

  const marked = (path: string, mark: Mark): boolean => {
    const s = g.signature(path);
    if (!s) return false;
    if (mark.added.length || mark.removed.length) return mark.added.every((c) => s.cls.includes(c)) && !mark.removed.some((c) => s.cls.includes(c));
    if (mark.field) return s[mark.field] === mark.value;
    return false;
  };

  /** The player's current picks; null when the picker can't be read (cells without a mark). */
  g.readPicker = (p: Picker, mark?: Mark): number[] | null => {
    if (p.kind === 'toggle') return p.items.filter((it) => (byPath(it.path) as HTMLInputElement | null)?.checked).map((it) => it.n);
    if (p.kind === 'cell') return mark ? p.items.filter((it) => marked(it.path, mark)).map((it) => it.n) : null;
    if (p.kind === 'select') {
      if (p.multiple) {
        const s = byPath(p.slots[0]) as HTMLSelectElement | null;
        return s ? Array.from(s.selectedOptions).flatMap((o) => numberOf(o.value) ?? numberOf(o.text) ?? []) : null;
      }
      return p.slots.flatMap((path) => {
        const s = byPath(path) as HTMLSelectElement | null;
        const o = s?.selectedOptions[0];
        const n = o ? (numberOf(o.value) ?? numberOf(o.text)) : null;
        return n === null ? [] : [n];
      });
    }
    return p.slots.flatMap((path) => {
      const i = byPath(path) as HTMLInputElement | null;
      const v = (i?.value ?? '').trim();
      return /^-?\d+$/.test(v) ? [Number(v)] : [];
    });
  };

  /** Whether the picker's controls can still be used (not disabled, not hidden). */
  g.pickerUsable = (p: Picker): boolean => {
    const usable = (shown: Element | null, control: Element | null) =>
      !!shown && !!control && visible(shown) && !(control as HTMLInputElement).disabled && !control.closest('fieldset[disabled]') && getComputedStyle(shown).pointerEvents !== 'none';
    if (p.items.length) return p.items.some((it) => usable(byPath(it.click), byPath(it.path)));
    return p.slots.some((path) => usable(byPath(path), byPath(path)));
  };

  g.optionIndex = (path: string, n: number): number => {
    const s = byPath(path) as HTMLSelectElement | null;
    if (!s) return -1;
    return Array.from(s.options).findIndex((o) => (numberOf(o.value) ?? numberOf(o.text)) === n);
  };

  g.setValue = (path: string, value: string) => {
    const el = byPath(path) as HTMLInputElement | null;
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  /** A click from inside the page (when something covers the element). */
  g.domClick = (path: string): boolean => {
    const el = byPath(path) as HTMLElement | null;
    if (!el) return false;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    el.click();
    return true;
  };

  g.buttonState = (path: string): 'ok' | 'disabled' | 'hidden' | 'missing' => {
    const el = byPath(path) as HTMLButtonElement | null;
    if (!el) return 'missing';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('fieldset[disabled]')) return 'disabled';
    if (!visible(el)) return 'hidden';
    const cs = getComputedStyle(el);
    if (cs.pointerEvents === 'none') return 'disabled';
    return 'ok';
  };

  g.snapshot = (): Snapshot => {
    const values: Record<string, string> = {};
    for (const el of Array.from(document.querySelectorAll<HTMLInputElement>('input, output, textarea'))) {
      if (/^(checkbox|radio|button|submit|reset|hidden|image|file)$/.test(el.type)) continue;
      if (!visible(el)) continue;
      values[pathOf(el)] = el.value ?? el.textContent ?? '';
    }
    const dialogs = Array.from(document.querySelectorAll('dialog[open]')).map((d) => textOf(d));
    return {
      lines: (document.body?.innerText ?? '').split('\n').map((s) => s.trim()).filter(Boolean),
      values,
      tables: document.querySelectorAll('table').length,
      dialogs,
      url: location.href,
    };
  };

  /** Elements whose own text (or value) holds an amount, for finding the money; `context` is the text around it. */
  const contextOf = (el: Element): string => {
    let box: Element | null = el;
    while (box && box.parentElement && textOf(box).length < 12) box = box.parentElement;
    const own = el instanceof HTMLInputElement || el instanceof HTMLOutputElement ? [hintOf(el), el.value].join(' ') : '';
    return `${own} ${box ? textOf(box) : ''}`.replace(/\s+/g, ' ').trim().slice(0, 120);
  };
  g.amountElements = (): AmountElement[] => {
    const out: AmountElement[] = [];
    const amount = /\d{3,}|\d{1,3},\d{3}/;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.matches('script, style, option')) continue;
      if (el instanceof HTMLInputElement || el instanceof HTMLOutputElement || el instanceof HTMLTextAreaElement) {
        if (amount.test(el.value ?? '') && visible(el)) out.push({ path: pathOf(el), text: el.value, context: contextOf(el) });
        continue;
      }
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join(' ')
        .trim();
      if (own && amount.test(own) && visible(el)) out.push({ path: pathOf(el), text: own, context: contextOf(el) });
    }
    return out;
  };

  /** Each board item's classes (its own and its children's), to see drawn numbers highlighted on the board. */
  g.boardSigs = (p: Picker): string[][] =>
    p.items.map((it) => {
      const el = byPath(it.click);
      if (!el) return [];
      return Array.from(el.classList).concat(Array.from(el.children).flatMap((c) => Array.from(c.classList).map((x) => `>${x}`)));
    });

  g.textAt = (path: string): string | null => {
    const el = byPath(path);
    if (!el) return null;
    if (el instanceof HTMLInputElement || el instanceof HTMLOutputElement || el instanceof HTMLTextAreaElement) return el.value;
    return Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join(' ')
      .trim();
  };

  /** Logs and closes open <dialog>s, so a modal never blocks the next action. */
  g.closeDialogs = (): string[] => {
    const texts: string[] = [];
    for (const d of Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]'))) {
      texts.push(textOf(d));
      try {
        d.close();
      } catch {}
    }
    return texts;
  };

  /** Finishes running finite animations (and returns how many there were). */
  g.finishAnimations = (): number => {
    let count = 0;
    for (const a of document.getAnimations()) {
      try {
        a.finish();
        count++;
      } catch {} // infinite animations keep running
    }
    return count;
  };

  g.layout = (model: Model): LayoutFacts => {
    const rect = (path?: string) => {
      const el = path ? byPath(path) : null;
      if (!el || !visible(el)) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const regions: LayoutFacts['regions'] = {
      six: rect(model.six?.container),
      strong: rect(model.strong?.container),
      check: rect(model.buttons.check?.path),
      end: rect(model.buttons.end?.path),
    };
    // Numbers in the first row of the board.
    let perRow = 0;
    const items = model.six?.items.length ? model.six.items.map((it) => byPath(it.click)) : (model.six?.slots ?? []).map(byPath);
    const tops = items.filter((el): el is Element => !!el && visible(el)).map((el) => Math.round(el.getBoundingClientRect().top));
    if (tops.length) {
      const first = Math.min(...tops);
      perRow = tops.filter((t) => Math.abs(t - first) < 8).length;
    }
    // Width media rules that apply now, with the layout properties they set.
    const media: string[] = [];
    const LAYOUT = /^(display|flex|grid|order|float|width|max-width|min-width|columns|column-count|position|justify|align|place|gap|row-gap|column-gap|margin|padding|font-size|height)/;
    const walk = (rules: CSSRuleList, cond: string) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSMediaRule) {
          const c = rule.conditionText ?? rule.media.mediaText;
          if (/width/i.test(c) && matchMedia(c).matches) walk(rule.cssRules, c);
        } else if (cond && rule instanceof CSSStyleRule) {
          for (const prop of Array.from(rule.style)) if (LAYOUT.test(prop)) media.push(`${cond} ${rule.selectorText} ${prop}`);
        } else if ((rule as any).cssRules) walk((rule as any).cssRules, cond);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walk(sheet.cssRules, '');
      } catch {}
    }
    // Floats used for layout: big floated boxes.
    const floats = Array.from(document.body.querySelectorAll('*'))
      .filter((el) => getComputedStyle(el).float !== 'none' && visible(el) && el.getBoundingClientRect().width >= 150 && !el.matches('img'))
      .slice(0, 5)
      .map((el) => (el.id ? `#${el.id}` : el.classList.length ? `${el.tagName.toLowerCase()}.${el.classList[0]}` : el.tagName.toLowerCase()));
    return { regions, perRow, media: [...new Set(media)].sort(), floats, scroll: Math.max(0, document.documentElement.scrollWidth - innerWidth) };
  };

  Object.defineProperty(w, '__g4', { value: g, enumerable: false });
}
