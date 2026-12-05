/**
 * The confirmation before publishing to the online grades sheet: what the publish would change in the exercise's
 * tab (students' grades and comment numbers, the comments table), and the button that publishes.
 */
import type { PublishCommentChange, PublishDiff, PublishRowChange } from '../../../grader/online-sheet';
import { el, setBusy, type Child } from '../dom';

const EMPTY = '—';

/** "before ← after" (right to left), the value alone for an added or removed row, empty when unchanged. */
function change(pair: [string, string] | undefined, row: { added?: boolean; removed?: boolean }): Child {
  if (!pair) return '';
  if (row.added) return el('ins', {}, pair[1] || EMPTY);
  if (row.removed) return el('del', {}, pair[0] || EMPTY);
  return [el('del', {}, pair[0] || EMPTY), ' ← ', el('ins', {}, pair[1] || EMPTY)];
}

const status = (row: { added?: boolean; removed?: boolean }) =>
  row.added ? el('span', { class: 'tag done' }, 'חדש') : row.removed ? el('span', { class: 'tag' }, 'יוסר') : '';

function rowsTable(rows: PublishRowChange[]): HTMLElement {
  return el(
    'table',
    { class: 'table diff', 'data-k': 'publish-rows' },
    el('thead', {}, el('tr', {}, el('th', {}, 'ת״ז'), el('th', {}, 'ציון'), el('th', {}, 'מספרי הערות'))),
    el(
      'tbody',
      {},
      rows.map((r) => el('tr', { 'data-id': r.id }, el('td', {}, r.id, ' ', status(r)), el('td', {}, change(r.grade, r)), el('td', {}, change(r.numbers, r)))),
    ),
  );
}

function commentsTable(comments: PublishCommentChange[]): HTMLElement {
  return el(
    'table',
    { class: 'table diff', 'data-k': 'publish-comments' },
    el('thead', {}, el('tr', {}, el('th', {}, 'מס׳'), el('th', {}, 'תוכן ההערה'), el('th', {}, 'הורדה'))),
    el(
      'tbody',
      {},
      comments.map((c) => el('tr', { 'data-no': String(c.no) }, el('td', {}, String(c.no), ' ', status(c)), el('td', {}, change(c.text, c)), el('td', {}, change(c.points, c)))),
    ),
  );
}

/**
 * Opens the dialog. `publish` runs when the grader confirms; the dialog closes when it ends, and shows its error
 * (staying open) when it fails.
 */
export function openPublishDialog(opts: { sheetName: string; url: string; diff: PublishDiff; publish: () => Promise<void>; force?: boolean }): void {
  const { diff, sheetName } = opts;
  const dialog = el('dialog', { class: 'import-dialog publish-dialog', id: 'publish-dialog' });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const confirm = el(
    'button',
    { class: opts.force ? 'btn primary danger' : 'btn primary', type: 'button', 'data-k': 'publish-confirm' },
    diff.newTab ? 'הוספת הלשונית' : opts.force ? 'פרסום ודריסת הגיליון' : 'פרסום',
  );
  const cancel = el('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'ביטול');
  confirm.addEventListener('click', async () => {
    setBusy(confirm, true);
    cancel.disabled = true;
    error.hidden = true;
    try {
      await opts.publish();
      dialog.close();
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : String(e);
      error.hidden = false;
    } finally {
      setBusy(confirm, false);
      cancel.disabled = false;
    }
  });

  const added = diff.rows.filter((r) => r.added).length;
  const body: Child[] = diff.newTab
    ? [el('p', {}, `בגיליון אין עדיין לשונית "${sheetName}": היא תתווסף עם ${added} שורות של סטודנטים ו-${diff.comments.length} הערות בטבלת ההערות.`)]
    : !diff.rows.length && !diff.comments.length
      ? [el('p', {}, 'הלשונית כבר מציגה את הציונים שכאן: הפרסום לא ישנה בה ערכים (רק יחזיר את העיצוב).')]
      : [
          el('p', {}, 'אלה השינויים שהפרסום יכתוב בלשונית ', el('a', { href: opts.url, target: '_blank', rel: 'noopener' }, sheetName), ':'),
          diff.rows.length ? [el('h3', {}, `סטודנטים (${diff.rows.length})`), rowsTable(diff.rows)] : null,
          diff.comments.length ? [el('h3', {}, `טבלת ההערות (${diff.comments.length})`), commentsTable(diff.comments)] : null,
        ];
  dialog.append(
    el(
      'div',
      { class: 'dlg' },
      el('div', { class: 'dlg-head' }, el('h2', {}, `פרסום לגיליון המקוון – ${sheetName}`)),
      el(
        'div',
        { class: 'dlg-body' },
        opts.force ? el('p', { class: 'warning', 'data-k': 'publish-force' }, 'השינויים שנעשו בגיליון ולא סונכרנו יימחקו: הערכים המסומנים באדום יוחלפו בציונים שכאן.') : null,
        body,
        error,
      ),
      el('div', { class: 'dlg-foot' }, el('span'), confirm, cancel),
    ),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
