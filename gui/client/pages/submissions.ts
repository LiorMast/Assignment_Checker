/** The submissions tab: one row per mail record of the exercise (and the hand-added folders without one), linking to the group page. */
import type { SubmissionRow } from '../../status';
import { api } from '../api';
import { el } from '../dom';
import { onEvent } from '../events';

const webUrl = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);
const when = (iso: string) => new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' });
const ASSIGNED: Record<string, string> = { link: 'תיקיית הקישור', sender: 'כתובת השולח', ids: 'ת.ז. במייל', subject: 'הנושא', manual: 'ידנית' };

function row(ex: string, r: SubmissionRow): HTMLElement {
  const link = (href: string | undefined, text: string) => {
    const url = webUrl(href);
    return url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : null;
  };
  return el(
    'tr',
    { 'data-group': r.group },
    el('td', {}, el('a', { href: `#/groups/${encodeURIComponent(r.group)}` }, r.group)),
    el('td', {}, r.record ? when(r.record.submittedAt) : ''),
    el('td', {}, r.record?.late ? el('span', { class: 'tag' }, 'באיחור') : ''),
    el('td', {}, r.record?.violations.length ? el('ul', { class: 'hints' }, r.record.violations.map((v) => el('li', {}, v))) : ''),
    el(
      'td',
      {},
      r.record?.assignedBy ? ASSIGNED[r.record.assignedBy] ?? r.record.assignedBy : '',
      r.record?.assignNotes?.length ? el('ul', { class: 'hints' }, r.record.assignNotes.map((v) => el('li', {}, v))) : null,
    ),
    el('td', {}, link(r.record?.viewUrl, 'אתר'), ' ', link(r.record?.zipUrl, 'zip'), r.manual ? el('span', { class: 'tag edit' }, 'הגשה ידנית') : null),
    el('td', {}, r.record?.earlier.length ? `${r.record.earlier.length} מיילים קודמים` : ''),
    el('td', {}, el('a', { href: `#/ex/${encodeURIComponent(ex)}/grades/${encodeURIComponent(r.group)}` }, 'ציונים')),
  );
}

export async function submissionsTab(panel: HTMLElement, ex: string): Promise<() => void> {
  const table = el('tbody');
  const note = el('p', { class: 'placeholder', hidden: true }, 'אין עדיין הגשות לתרגיל');
  panel.append(
    note,
    el(
      'table',
      { class: 'table' },
      el('thead', {}, el('tr', {}, ['קבוצה', 'הוגש', 'איחור', 'חריגות מהנוהל', 'שויך לפי', 'קישורים', 'מיילים קודמים', ''].map((t) => el('th', {}, t)))),
      table,
    ),
  );
  const load = async () => {
    const { rows } = await api<{ rows: SubmissionRow[] }>('GET', `/api/exercises/${encodeURIComponent(ex)}/submissions`);
    table.replaceChildren(...rows.map((r) => row(ex, r)));
    note.hidden = rows.length > 0;
  };
  await load();
  return onEvent('changed', () => void load().catch(() => {}));
}
