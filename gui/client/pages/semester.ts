/** The semester page: one card per exercise (dates, counts, the next step, what needs a re-run). */
import type { ExerciseOverview } from '../../status';
import { api } from '../api';
import { el } from '../dom';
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

export async function semesterPage(main: HTMLElement): Promise<() => void> {
  document.title = 'סמסטר · לוח בקרה';
  const list = el('div', { class: 'cards' });
  main.append(el('h1', {}, 'סמסטר'), list);
  const load = async () => {
    const { exercises } = await api<{ exercises: ExerciseOverview[] }>('GET', '/api/overview');
    list.replaceChildren(...exercises.map(card));
  };
  await load();
  const refresh = () => void load().catch(() => {});
  const offs = [onEvent('changed', refresh), onEvent('job', refresh)];
  return () => offs.forEach((off) => off());
}
