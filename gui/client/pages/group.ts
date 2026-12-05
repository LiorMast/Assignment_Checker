/** One group across the exercises: its students (with the roster editor), then a block per exercise with what came in and the fixes. */
import type { RosterStudent } from '../../../grader/roster';
import type { GroupDetail, GroupExercise, Hint } from '../../status';
import { api } from '../api';
import { el, fmt, setBusy, toast, type Child } from '../dom';
import { onEvent } from '../events';
import { errorText, exerciseSelect, type RosterState } from './groups';

const STEP_LABEL = { fetch: 'הורדת מיילים', grade: 'בדיקה', report: 'עדכון דוחות' } as const;
const ZIP_TYPE = 'application/zip';
const isStudentId = (text: string) => /^\d{8,9}$/.test(text);
/** Only web links are made clickable (a mail's text could hold a javascript: URL). */
const webUrl = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);
const when = (iso: string) => new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' });
const ids = (students: { id: string }[]) => students.map((s) => s.id).join(',');

interface Ctx {
  group: string;
  detail: GroupDetail;
  roster: RosterState;
  hints: Record<string, Hint[]>;
  /** Re-reads everything and redraws. */
  reload(): Promise<void>;
}

/** Runs an action; its failure becomes a toast (the server's Hebrew message) instead of an unhandled rejection. */
async function attempt(button: HTMLButtonElement | undefined, fn: () => Promise<unknown>, done?: string): Promise<void> {
  if (button) setBusy(button, true);
  try {
    await fn();
    if (done) toast(done);
  } catch (e) {
    toast(errorText(e));
  } finally {
    if (button?.isConnected) setBusy(button, false);
  }
}

function field(label: string, input: HTMLElement): HTMLLabelElement {
  return el('label', { class: 'opt' }, el('span', {}, label), input);
}

// ---- the students and the roster editor ----

function studentCard(ctx: Ctx, s: RosterStudent, editable: boolean): HTMLElement {
  const key = s.id || `name:${s.name}`;
  const card = el('article', { class: 'card', 'data-id': s.id }, el('h2', {}, s.name || s.id), el('p', { class: 'sub' }, `${s.id} · ${s.email}`));
  if (!editable) return card;
  const others = ctx.roster.current.filter((g) => g.group !== ctx.group);
  const ops = async (button: HTMLButtonElement, op: unknown, text: string) =>
    attempt(button, async () => {
      await api('POST', '/api/roster/ops', { ops: [op] });
      await ctx.reload();
    }, text);

  const target = el('select', { class: 'field', name: 'to', 'aria-label': 'העברה לקבוצה' }, others.map((g) => el('option', { value: g.group }, g.group)));
  const moveExercise = exerciseSelect(ctx.roster, 'החל מתרגיל');
  const move = el('button', { class: 'btn small', type: 'button' }, 'העבר');
  move.addEventListener('click', () => void ops(move, { op: 'moveStudent', key, to: target.value, exercise: moveExercise.querySelector('select')!.value }, `${s.name || s.id} הועבר/ה`));

  const name = el('input', { class: 'field', name: 'name', value: s.name, 'aria-label': 'שם' });
  const id = el('input', { class: 'field', name: 'id', value: s.id, inputmode: 'numeric', 'aria-label': 'ת.ז.' });
  const email = el('input', { class: 'field', name: 'email', value: s.email, type: 'email', 'aria-label': 'מייל' });
  const save = el('button', { class: 'btn small', type: 'button' }, 'שמירת פרטים');
  save.addEventListener('click', () => void ops(save, { op: 'editStudent', key, student: { name: name.value, id: id.value, email: email.value } }, 'הפרטים נשמרו'));

  const removeExercise = exerciseSelect(ctx.roster, 'מוסר מתרגיל', 'removeExercise');
  const remove = el('button', { class: 'btn small danger', type: 'button' }, 'הסרה');
  remove.addEventListener('click', () => {
    if (confirm(`להסיר את ${s.name || s.id} מהקבוצה?`)) void ops(remove, { op: 'removeStudent', key, exercise: removeExercise.querySelector('select')!.value }, 'הסטודנט הוסר');
  });

  card.append(el('div', { class: 'tools' }, name, id, email, save));
  if (others.length) card.append(el('div', { class: 'tools' }, target, moveExercise, move));
  card.append(el('div', { class: 'tools' }, removeExercise, remove));
  return card;
}

function addStudentForm(ctx: Ctx): HTMLElement {
  const name = el('input', { class: 'field', name: 'name', placeholder: 'שם', 'aria-label': 'שם' });
  const id = el('input', { class: 'field', name: 'id', placeholder: 'ת.ז.', inputmode: 'numeric', 'aria-label': 'ת.ז.' });
  const email = el('input', { class: 'field', name: 'email', type: 'email', placeholder: 'מייל', 'aria-label': 'מייל' });
  const exercise = exerciseSelect(ctx.roster, 'מתחיל מתרגיל', 'addExercise');
  const add = el('button', { class: 'btn small', type: 'button' }, 'הוספת סטודנט');
  add.addEventListener('click', () =>
    void attempt(add, async () => {
      await api('POST', '/api/roster/ops', {
        ops: [{ op: 'addStudent', group: ctx.group, student: { name: name.value, id: id.value, email: email.value }, exercise: exercise.querySelector('select')!.value }],
      });
      await ctx.reload();
    }, 'הסטודנט נוסף'),
  );
  return el('div', { class: 'tools', 'data-role': 'add-student' }, name, id, email, exercise, add);
}

function studentsSection(ctx: Ctx): HTMLElement {
  const section = el('section', { class: 'students' }, el('h2', {}, 'סטודנטים'));
  const editable = ctx.roster.source === 'roster.json' && !isStudentId(ctx.group);
  if (ctx.roster.source !== 'roster.json') section.append(el('p', { class: 'note' }, 'כדי לערוך סטודנטים יש לייבא קודם את groups.xlsx בעמוד הקבוצות.'));
  section.append(ctx.detail.students.length ? el('div', { class: 'cards' }, ctx.detail.students.map((s) => studentCard(ctx, s, editable))) : el('p', { class: 'note' }, 'אין סטודנטים'));
  if (editable) section.append(addStudentForm(ctx));
  return section;
}

// ---- one exercise's block ----

function comments(x: GroupExercise): Child[] {
  const r = x.result;
  if (!r) return [];
  return [
    r.flags.length
      ? el(
          'ul',
          { class: 'flags-list', 'data-role': 'comments' },
          r.flags.map((f) => el('li', {}, `${f.no}. ${f.text}`, f.points ? ` (−${fmt(f.points)})` : '', f.detail ? ` – ${f.detail}` : '')),
        )
      : el('p', { class: 'sub' }, 'אין הערות'),
    r.review.length ? el('div', { class: 'reviews' }, el('strong', {}, 'לבדיקה ידנית'), el('ul', {}, r.review.map((t) => el('li', {}, el('span', {}, t))))) : null,
  ];
}

function links(x: GroupExercise): HTMLElement {
  const a = (href: string | undefined, text: string) => {
    const url = webUrl(href);
    return url ? el('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : null;
  };
  return el(
    'div',
    { class: 'link-list' },
    a(x.record?.viewUrl, 'האתר של הקבוצה'),
    a(x.record?.zipUrl, 'קישור ה-zip'),
    x.preview ? el('a', { class: 'btn small', href: x.preview, target: '_blank', rel: 'noopener noreferrer' }, 'העותק שנבדק') : null,
  );
}

function mailText(group: string, x: GroupExercise): HTMLElement {
  const pre = el('pre', { class: 'job-log' });
  const details = el('details', { class: 'mail' }, el('summary', {}, 'טקסט המייל'), pre);
  let loaded = false;
  details.addEventListener('toggle', async () => {
    if (!details.open || loaded) return;
    loaded = true;
    try {
      const res = await fetch(`/files/mail/${encodeURIComponent(x.exercise)}/${encodeURIComponent(group)}`);
      pre.textContent = res.ok ? await res.text() : 'לא ניתן לקרוא את המייל';
    } catch {
      pre.textContent = 'לא ניתן לקרוא את המייל';
    }
  });
  return details;
}

function previewFrame(x: GroupExercise): HTMLElement {
  const details = el('details', { class: 'preview' }, el('summary', {}, 'תצוגה מקדימה'));
  details.addEventListener('toggle', () => {
    if (details.open && !details.querySelector('iframe')) details.append(el('iframe', { src: x.preview, sandbox: 'allow-scripts allow-forms', title: 'תצוגה מקדימה', style: 'width:100%;height:420px;border:1px solid var(--line);border-radius:8px' }));
  });
  return details;
}

/** The re-run button for a hint: starts the step (a grade hint for one group re-grades only it). */
function hintButton(ctx: Ctx, ex: string, h: Hint): HTMLElement {
  const label = h.step === 'grade' && h.group ? `${STEP_LABEL.grade} של ${h.group}` : STEP_LABEL[h.step];
  const button = el('button', { class: 'btn small primary', type: 'button' }, label);
  button.addEventListener('click', () =>
    void attempt(button, async () => {
      const options = h.step === 'grade' && h.group ? (isStudentId(h.group) ? { student: h.group } : { group: h.group }) : {};
      await api('POST', '/api/jobs', { kind: h.step, exercise: ex, options });
      location.hash = `#/ex/${encodeURIComponent(ex)}/steps`;
    }),
  );
  return el('li', { 'data-step': h.step }, button, ' ', h.reason);
}

/** The exercise's own students (before any is graded apart): the group's current students may differ in an earlier exercise. */
function keepFixer(ctx: Ctx, x: GroupExercise): HTMLElement {
  const students = x.baseMembers;
  const keep = new Set(x.keep ?? students.map((s) => s.id));
  const boxes = students.map((s) => ({ s, box: el('input', { type: 'checkbox', checked: keep.has(s.id), 'data-keep': s.id }) }));
  const save = el('button', { class: 'btn small', type: 'button' }, 'שמירת חברי הקבוצה');
  save.addEventListener('click', () => {
    const chosen = boxes.filter((b) => b.box.checked).map((b) => b.s.id);
    if (!chosen.length) return toast('יש להשאיר לפחות סטודנט אחד בהגשת הקבוצה');
    void attempt(save, async () => {
      // null (nobody graded apart) only when every one of the exercise's students is ticked.
      await api('PUT', `/api/exercises/${encodeURIComponent(x.exercise)}/group-members`, { group: ctx.group, keep: chosen.length === students.length ? null : chosen });
      await ctx.reload();
    }, 'נשמר');
  });
  return el(
    'div',
    { class: 'fix' },
    el('h4', {}, 'סטודנטים שנבדקים בנפרד'),
    el('p', { class: 'sub' }, 'המסומנים נשארים עם הגשת הקבוצה בתרגיל זה; כל סטודנט אחר מקבל ציון בנפרד.'),
    el('div', { class: 'tools' }, boxes.map(({ s, box }) => el('label', { class: 'opt' }, box, s.name || s.id)), save),
  );
}

function sendersFixer(ctx: Ctx, x: GroupExercise): HTMLElement {
  const put = (address: string, group: string | null, text: string) =>
    attempt(undefined, async () => {
      await api('PUT', `/api/exercises/${encodeURIComponent(x.exercise)}/mail-groups`, { address, group });
      await ctx.reload();
    }, text);
  const input = el('input', { class: 'field', name: 'sender', type: 'email', placeholder: 'כתובת מייל של השולח', 'aria-label': 'כתובת שולח' });
  const add = el('button', { class: 'btn small', type: 'button' }, 'הוספת שולח');
  add.addEventListener('click', () => void put(input.value, ctx.group, 'השולח נוסף'));
  const from = x.record?.from?.toLowerCase();
  return el(
    'div',
    { class: 'fix' },
    el('h4', {}, 'שולחים ששייכים לקבוצה'),
    el('p', { class: 'sub' }, 'מייל מהכתובת הזו ייחשב כהגשה של הקבוצה בהורדת המיילים הבאה.'),
    x.senders.length
      ? el(
          'ul',
          { class: 'link-list' },
          x.senders.map((a) => el('li', { 'data-sender': a }, el('span', { class: 'num' }, a), ' ', el('button', { class: 'btn small ghost danger', type: 'button', 'aria-label': `הסרת ${a}`, onclick: () => void put(a, null, 'השולח הוסר') }, 'הסרה'))),
        )
      : null,
    el('div', { class: 'tools' }, input, add, from && !x.senders.includes(from) ? el('button', { class: 'btn small', type: 'button', onclick: () => void put(from, ctx.group, 'השולח נוסף') }, `הוספת ${from}`) : null),
  );
}

function manualFixer(ctx: Ctx, x: GroupExercise): HTMLElement {
  const base = `/api/exercises/${encodeURIComponent(x.exercise)}/manual/${encodeURIComponent(ctx.group)}`;
  const file = el('input', { type: 'file', name: 'zip', accept: '.zip' });
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    // Raw bytes with the zip type (the File's own type could be a form-like one, which the server refuses).
    if (chosen) void attempt(undefined, async () => {
      await api('PUT', `${base}/zip?name=${encodeURIComponent(chosen.name)}`, new Blob([chosen], { type: ZIP_TYPE }));
      await ctx.reload();
    }, 'ה-zip נשמר');
  });
  const text = el('textarea', { class: 'field', name: 'links', rows: '3', placeholder: 'הדביקו כאן את שני הקישורים', 'aria-label': 'קישורים' });
  text.value = x.manual?.links ?? '';
  const saveLinks = el('button', { class: 'btn small', type: 'button' }, 'שמירת הקישורים');
  saveLinks.addEventListener('click', () =>
    void attempt(saveLinks, async () => {
      await api('PUT', `${base}/links`, { text: text.value });
      await ctx.reload();
    }, 'הקישורים נשמרו'),
  );
  const remove = el('button', { class: 'btn small danger', type: 'button' }, 'מחיקת ההגשה הידנית');
  remove.addEventListener('click', () => {
    if (confirm('למחוק את ההגשה הידנית של הקבוצה בתרגיל זה?')) {
      void attempt(remove, async () => {
        await api('DELETE', base);
        await ctx.reload();
      }, 'ההגשה הידנית נמחקה');
    }
  });
  return el(
    'div',
    { class: 'fix' },
    el('h4', {}, 'הגשה שהוספה ידנית'),
    x.manual?.zip ? el('p', { class: 'sub' }, 'קובץ: ', el('span', { 'data-role': 'manual-zip', class: 'num' }, x.manual.zip)) : null,
    el('div', { class: 'tools' }, field('העלאת zip (ה-zip החדש ביותר בתיקייה הוא שנבדק)', file)),
    field('או קישורים של הקבוצה (links.txt)', text),
    el('div', { class: 'tools' }, saveLinks, x.manual ? remove : null),
  );
}

function fixes(ctx: Ctx, x: GroupExercise): HTMLElement {
  const own = (ctx.hints[x.exercise] ?? []).filter((h) => !h.group || h.group === ctx.group);
  return el(
    'section',
    { class: 'fixes' },
    el('h3', {}, 'תיקונים'),
    (x.baseMembers.length > 1 || (x.keep && x.baseMembers.length)) && !isStudentId(ctx.group) ? keepFixer(ctx, x) : null,
    !isStudentId(ctx.group) ? sendersFixer(ctx, x) : null,
    manualFixer(ctx, x),
    own.length ? el('ul', { class: 'hints', 'data-role': 'hints' }, own.map((h) => hintButton(ctx, x.exercise, h))) : null,
  );
}

function exerciseBlock(ctx: Ctx, x: GroupExercise): HTMLElement {
  const r = x.result;
  const record = x.record;
  const differs = ids(x.members) !== ids(ctx.detail.students);
  const gradeText = !r ? (record || x.manual ? 'טרם נבדק' : 'לא הוגש') : x.grade === null || x.grade === undefined ? 'לא נבדק' : fmt(x.grade);
  const grade = el('span', { class: 'grade num', 'data-role': 'grade' }, gradeText);
  return el(
    'article',
    { class: 'card', 'data-ex': x.exercise },
    el('div', { class: 'top' }, el('h2', {}, x.title), grade),
    x.members.length
      ? el(
          'p',
          { class: 'sub', 'data-role': 'members' },
          `חברי הקבוצה בתרגיל: ${x.members.map((s) => s.name || s.id).join(', ')}`,
          differs ? el('span', { class: 'tag edit' }, 'שונים מהרשימה הנוכחית') : null,
        )
      : null,
    record
      ? el(
          'p',
          { class: 'sub' },
          `הוגש ${when(record.submittedAt)}`,
          record.late ? el('span', { class: 'tag' }, 'הוגש באיחור') : null,
          x.manual ? el('span', { class: 'tag edit' }, 'יש הגשה ידנית') : null,
        )
      : null,
    record?.violations.length ? el('ul', { class: 'hints' }, record.violations.map((v) => el('li', {}, v))) : null,
    record?.assignNotes?.length ? el('ul', { class: 'hints' }, record.assignNotes.map((v) => el('li', {}, v))) : null,
    ...comments(x),
    el('div', { class: 'group-links' }, x.screenshot ? el('a', { class: 'shot', href: x.screenshot, target: '_blank', rel: 'noopener' }, el('img', { src: x.screenshot, alt: `צילום מסך של ${ctx.group}` })) : null, links(x)),
    r ? el('a', { class: 'btn small', href: `#/ex/${encodeURIComponent(x.exercise)}/grades/${encodeURIComponent(ctx.group)}` }, 'עריכה בציונים') : null,
    x.hasMail ? mailText(ctx.group, x) : null,
    x.preview ? previewFrame(x) : null,
    fixes(ctx, x),
  );
}

export async function groupPage(main: HTMLElement, { group }: Record<string, string>): Promise<() => void> {
  document.title = `${group} · לוח בקרה`;
  const body = el('div', { class: 'group-page' });
  main.append(el('h1', {}, group), el('p', { class: 'sub' }, el('a', { href: '#/groups' }, 'חזרה לקבוצות')), body);
  let stopped = false;
  const load = async (): Promise<Ctx> => {
    const [detail, roster, overview] = await Promise.all([
      api<GroupDetail>('GET', `/api/groups/${encodeURIComponent(group)}`),
      api<RosterState>('GET', '/api/roster'),
      api<{ exercises: { key: string; hints: Hint[] }[] }>('GET', '/api/overview'),
    ]);
    return { group, detail, roster, hints: Object.fromEntries(overview.exercises.map((e) => [e.key, e.hints])), reload: () => reload() };
  };
  /** Counts typing and ticking, so a redraw that started earlier can tell it would undo an edit. */
  let edits = 0;
  let started = 0;
  body.addEventListener('input', () => edits++);
  body.addEventListener('change', () => edits++);
  async function reload(background = false): Promise<void> {
    const seen = edits;
    const mine = ++started;
    const ctx = await load();
    // A redraw from an event must not undo what was being edited while the data was loading.
    // An older answer must not replace a newer one.
    if (stopped || mine !== started || (background && edits !== seen)) return;
    body.replaceChildren(studentsSection(ctx), ...ctx.detail.exercises.map((x) => exerciseBlock(ctx, x)));
  }
  const first = await load().catch((e) => {
    body.append(el('p', { class: 'error', role: 'alert' }, errorText(e)));
    return undefined;
  });
  if (first) {
    first.reload = () => reload();
    body.replaceChildren(studentsSection(first), ...first.detail.exercises.map((x) => exerciseBlock(first, x)));
  }
  // Another page or the pipeline changed something: redraw, unless someone is typing here.
  const off = onEvent('changed', () => {
    const active = document.activeElement;
    if (active && body.contains(active) && /^(input|textarea|select)$/i.test(active.tagName)) return;
    void reload(true).catch(() => {});
  });
  return () => {
    stopped = true;
    off();
  };
}
