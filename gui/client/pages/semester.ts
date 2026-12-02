/** The semester page: one card per exercise (dates, counts, the next step, what needs a re-run). */
import type { ExerciseOverview, SemesterRow } from '../../status';
import { api } from '../api';
import { el, fmt } from '../dom';
import { onEvent } from '../events';

const NEXT_LABEL: Record<ExerciseOverview['next'], string> = {
  fetch: 'הורדת מיילים',
  grade: 'בדיקה',
  review: 'בדיקה ידנית',
  publish: 'פרסום ציונים',
  none: 'אין צעד הבא',
};

/** Which exercise tab the next step opens. */
const NEXT_TAB: Record<ExerciseOverview['next'], string> = { fetch: 'steps', grade: 'steps', review: 'grades', publish: 'reports', none: 'steps' };

const STEP_LABEL = { fetch: 'הורדת מיילים', grade: 'בדיקה', report: 'עדכון דוחות' };

const href = (key: string, tab: string) => `#/ex/${encodeURIComponent(key)}/${tab}`;

const dateText = (iso: string) => (iso ? iso.split('-').reverse().join('.') : '');

function count(label: string, value: number): HTMLElement {
  return el('div', { class: 'stat' }, el('b', { class: 'num' }, value), el('span', {}, label));
}

export function card(e: ExerciseOverview): HTMLElement {
  const empty = !e.error && !e.submitted && !e.graded && !e.review && !e.checked;
  return el(
    'article',
    { class: 'card', 'data-ex': e.key },
    el('h2', {}, el('a', { href: href(e.key, 'steps') }, e.title)),
    el('p', { class: 'sub' }, `פרסום ${dateText(e.publish)} · הגשה עד ${dateText(e.due)}`),
    e.error && el('p', { class: 'error', role: 'alert' }, e.error),
    !e.hasGrader && el('p', { class: 'note' }, 'אין בודק אוטומטי'),
    e.error
      ? null
      : empty
      ? el('p', { class: 'placeholder' }, 'אין עדיין נתונים')
      : el('div', { class: 'stats' }, count('הוגשו', e.submitted), count('נבדקו', e.graded), count('לבדיקה ידנית', e.review), count('אושרו', e.checked)),
    e.next !== 'none' && el('a', { class: 'btn primary small', href: href(e.key, NEXT_TAB[e.next]) }, NEXT_LABEL[e.next]),
    e.hints.length > 0 &&
      el(
        'ul',
        { class: 'hints' },
        e.hints.map((h) => el('li', {}, el('strong', {}, `${STEP_LABEL[h.step]}: `), h.reason)),
      ),
  );
}

const STATUS_CLASS: Record<string, string> = { 'נבדק': 'ok', 'לבדיקה ידנית': 'warn', 'לא הוגש': 'bad' };

/** One row per student, one column per exercise; a cell goes to the group's page. */
export function semesterTable(data: { exercises: string[]; rows: SemesterRow[] }): HTMLElement {
  if (!data.rows.length) return el('p', { class: 'placeholder' }, 'אין רשימת קבוצות');
  return el(
    'div',
    { class: 'semester-table' },
    el(
      'table',
      { class: 'table' },
      el('thead', {}, el('tr', {}, el('th', {}, 'קבוצה'), el('th', {}, 'שם'), data.exercises.map((ex) => el('th', {}, ex)))),
      el(
        'tbody',
        {},
        data.rows.map((r) =>
          el(
            'tr',
            { 'data-id': r.id },
            el('td', {}, el('a', { href: `#/groups/${encodeURIComponent(r.group)}` }, r.group)),
            el('td', {}, r.name || r.id),
            data.exercises.map((ex) => {
              const cell = r.cells[ex];
              if (!cell) return el('td', { class: 'grade-cell' }, '');
              const td = el(
                'td',
                { class: `grade-cell ${STATUS_CLASS[cell.status] ?? ''}`, title: cell.status, tabindex: 0 },
                cell.grade === null ? '–' : fmt(cell.grade),
              );
              td.addEventListener('click', () => (location.hash = `#/groups/${encodeURIComponent(r.group)}`));
              return td;
            }),
          ),
        ),
      ),
    ),
  );
}

export async function semesterPage(main: HTMLElement): Promise<() => void> {
  document.title = 'סמסטר · לוח בקרה';
  const list = el('div', { class: 'cards' });
  const table = el('div', {});
  main.append(el('h1', {}, 'סמסטר'), list, el('h2', {}, 'ציונים'), table);
  const load = async () => {
    const [{ exercises }, semester] = await Promise.all([
      api<{ exercises: ExerciseOverview[] }>('GET', '/api/overview'),
      api<{ exercises: string[]; rows: SemesterRow[] }>('GET', '/api/semester'),
    ]);
    list.replaceChildren(...exercises.map(card));
    table.replaceChildren(semesterTable(semester));
  };
  await load();
  const refresh = () => void load().catch(() => {});
  const offs = [onEvent('changed', refresh), onEvent('job', refresh)];
  return () => offs.forEach((off) => off());
}
