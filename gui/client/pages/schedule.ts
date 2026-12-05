/**
 * The schedule page: the exercises of exercises/schedule.md (key, title, publish and due dates) in a
 * table where exercises are added, edited and removed, then saved together. The page checks with the
 * server's own `planSchedule` before it lets you save.
 */
import { lateFromText, nextExerciseDates, normalizeRow, planSchedule, type InUse, type ScheduleRow } from '../../../grader/schedule-text';
import { api, ApiError } from '../api';
import { el, icon, num, setBusy, toast } from '../dom';
import { onEvent } from '../events';

interface ScheduleState {
  rows: ScheduleRow[];
  /** Exercises that can't be removed or get another key, with the reason. */
  inUse: InUse;
  /** The file's hash: a save names the version it was based on. */
  version: string;
}

interface RowFields {
  /** The saved row; undefined for an exercise added in the page. */
  orig?: ScheduleRow;
  tr: HTMLTableRowElement;
  /** Undefined when the exercise is in use: its key stays. */
  key?: HTMLInputElement;
  title: HTMLInputElement;
  publish: HTMLInputElement;
  dueDay: HTMLInputElement;
  dueTime: HTMLInputElement;
  late: HTMLElement;
}

const input = (type: 'text' | 'date' | 'time', k: string, value: string, label: string, attrs: Record<string, unknown> = {}) =>
  el('input', { class: 'field', type, 'data-k': k, value, dir: k.startsWith('title:') ? 'rtl' : 'ltr', 'aria-label': label, autocomplete: 'off', ...attrs });

const same = (a: ScheduleRow, b: ScheduleRow) => a.key === b.key && a.title === b.title && a.publish === b.publish && a.due === b.due;

/** Israel's date today, YYYY-MM-DD. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export async function schedulePage(main: HTMLElement): Promise<() => void> {
  document.title = 'לוח זמנים · לוח בקרה';
  let saved: ScheduleState = await api<ScheduleState>('GET', '/api/schedule');
  let fields: RowFields[] = [];
  let added = 0;

  const banner = el(
    'div',
    { class: 'banner', id: 'schedule-banner', role: 'status', hidden: true },
    el('span', {}, 'לוח הזמנים השתנה במקום אחר'),
    el('button', { class: 'btn small', type: 'button', onclick: () => void reload() }, 'טעינה מחדש (השינויים כאן יאבדו)'),
  );
  const problem = el('p', { class: 'error', id: 'schedule-problem', role: 'alert', hidden: true });
  const tbody = el('tbody', {});
  const add = el('button', { class: 'btn', type: 'button', id: 'schedule-add' }, icon('plus'), 'הוספת תרגיל');
  const save = el('button', { class: 'btn primary', type: 'button', id: 'schedule-save', disabled: true }, 'שמירה');
  const revert = el('button', { class: 'btn', type: 'button', id: 'schedule-revert', disabled: true }, 'ביטול השינויים');

  /** The table in the fields, one row per exercise, in the page's order. */
  const current = (): ScheduleRow[] =>
    fields.map((f) =>
      normalizeRow({
        key: f.key ? f.key.value : f.orig!.key,
        title: f.title.value,
        publish: f.publish.value,
        due: f.dueTime.value ? `${f.dueDay.value} ${f.dueTime.value}` : f.dueDay.value,
      }),
    );
  const dirty = () => {
    const rows = current();
    return rows.length !== saved.rows.length || rows.some((r, i) => !same(r, saved.rows[i]));
  };

  const update = () => {
    const rows = current();
    fields.forEach((f, i) => {
      f.tr.classList.toggle('changed', !!f.orig && !same(rows[i], f.orig));
      const late = lateFromText(rows[i].due);
      f.late.replaceChildren(...(late ? ['באיחור מ־', num(late)] : []));
    });
    const plan = planSchedule(saved.rows, rows, saved.inUse);
    const text = 'problem' in plan ? plan.problem : '';
    problem.textContent = text;
    problem.hidden = !text;
    const changed = dirty();
    save.disabled = !changed || !!text;
    revert.disabled = !changed;
  };

  const rowFields = (row: ScheduleRow, orig: ScheduleRow | undefined): RowFields => {
    const id = orig ? orig.key : `new${++added}`;
    const used = orig ? saved.inUse[orig.key] : undefined;
    const [day, time = ''] = row.due.split(' ');
    const f: RowFields = {
      orig,
      tr: el('tr', { 'data-ex': id, class: orig ? '' : 'added' }),
      key: used ? undefined : input('text', `key:${id}`, row.key, 'מפתח התרגיל', { class: 'field key', placeholder: 'ex6', spellcheck: 'false' }),
      title: input('text', `title:${id}`, row.title, 'שם התרגיל', { placeholder: '6' }),
      publish: input('date', `publish:${id}`, row.publish, 'תאריך פרסום'),
      dueDay: input('date', `due:${id}`, day, 'יום ההגשה'),
      dueTime: input('time', `time:${id}`, time, 'שעת ההגשה (ריק: עד חצות)'),
      late: el('span', { class: 'sub late' }),
    };
    const remove =
      !used &&
      el(
        'button',
        {
          class: 'icon-btn danger',
          type: 'button',
          'data-k': `remove:${id}`,
          'aria-label': 'מחיקת התרגיל',
          title: 'מחיקת התרגיל',
          onclick: () => {
            fields = fields.filter((x) => x !== f);
            f.tr.remove();
            update();
          },
        },
        icon('trash'),
      );
    f.tr.append(
      el('td', {}, f.key ?? el('code', { title: `המפתח קבוע: ${used}` }, row.key), orig && el('a', { class: 'sub ex-link', href: `#/ex/${encodeURIComponent(orig.key)}/steps` }, 'לתרגיל')),
      el('td', {}, f.title),
      el('td', {}, f.publish),
      el('td', {}, el('div', { class: 'due' }, f.dueDay, f.dueTime), f.late),
      el('td', {}, remove),
    );
    return f;
  };

  const render = () => {
    banner.hidden = true;
    fields = saved.rows.map((row) => rowFields(row, row));
    tbody.replaceChildren(...fields.map((f) => f.tr));
    update();
  };

  const reload = async () => {
    saved = await api<ScheduleState>('GET', '/api/schedule');
    render();
  };

  add.addEventListener('click', () => {
    const rows = current();
    const next = Math.max(0, ...rows.map((r) => Number.parseInt(r.key.slice(2), 10)).filter(Number.isFinite)) + 1;
    const last = [...rows].filter((r) => r.publish).sort((a, b) => (a.publish < b.publish ? -1 : 1)).pop();
    const f = rowFields({ key: `ex${next}`, title: String(next), ...nextExerciseDates(last, today()) }, undefined);
    fields.push(f);
    tbody.append(f.tr);
    update();
    f.title.focus();
    f.title.select();
  });
  save.addEventListener('click', async () => {
    setBusy(save, true);
    try {
      saved = await api<ScheduleState>('PUT', '/api/schedule', { base: saved.version, rows: current() });
      setBusy(save, false);
      render();
      toast('לוח הזמנים נשמר');
    } catch (e) {
      setBusy(save, false);
      if (e instanceof ApiError && e.status === 409) banner.hidden = false;
      toast(e instanceof Error ? e.message : String(e));
      update();
    }
  });
  revert.addEventListener('click', render);
  tbody.addEventListener('input', update);
  tbody.addEventListener('change', update);

  main.append(
    el('h1', {}, 'לוח זמנים'),
    el(
      'p',
      { class: 'sub' },
      'התרגילים מתפרסמים בבוקר יום הפרסום, וההגשה עד סוף יום ההגשה (חצות, שעון ישראל), או עד השעה שנקבעה. ',
      'המועדים הם ברירת המחדל של הורדת המיילים (מתאריך, מועד הגשה), והם קובעים לאיזה תרגיל שייך כל מייל ומתי הגשה נחשבת מאוחרת. ',
      'המפתח (ex6, ex5b) הוא שם התרגיל בתיקיות ובפקודות; חלקים של אותו תרגיל (ex5a, ex5b) חולקים את המספר במיילים.',
    ),
    banner,
    problem,
    el(
      'div',
      { class: 'schedule-table' },
      el(
        'table',
        { class: 'table schedule' },
        el('thead', {}, el('tr', {}, el('th', {}, 'מפתח'), el('th', {}, 'שם'), el('th', {}, 'פרסום'), el('th', {}, 'הגשה עד'), el('th', { 'aria-label': 'מחיקה' }))),
        tbody,
      ),
    ),
    el('div', { class: 'actions schedule-actions' }, save, revert, add),
    el(
      'p',
      { class: 'sub' },
      'השמירה מסדרת את התרגילים לפי תאריך הפרסום. תרגיל שכבר יש לו בודק, הגשות, תוצאות או שינויי הרכב בקבוצות נשאר במקומו בסדר התרגילים, ואי אפשר למחוק אותו או לשנות את המפתח שלו. ',
      'שינוי מועד חל מההורדה הבאה של המיילים: הגשות שכבר הורדו נשארות מסומנות לפי המועד הקודם עד שמורידים שוב. ',
      'תרגיל חדש נבדק אוטומטית רק אחרי שמוסיפים לו בודק בקוד; עד אז אפשר להוריד את ההגשות שלו. ',
      'הכול נשמר בקובץ ',
      el('code', {}, 'exercises/schedule.md'),
      '.',
    ),
  );
  render();

  // Another device (or a hand edit of the file): reload, unless there are changes not saved here.
  const off = onEvent('changed', (e) => {
    if (e.what !== 'schedule') return;
    void api<ScheduleState>('GET', '/api/schedule')
      .then((next) => {
        if (next.version === saved.version) return; // the echo of this page's own save
        if (dirty()) banner.hidden = false;
        else {
          saved = next;
          render();
        }
      })
      .catch(() => {});
  });
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (dirty()) event.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);
  return () => {
    off();
    window.removeEventListener('beforeunload', beforeUnload);
  };
}
