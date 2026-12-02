/** The groups page: the roster list, the import from groups.xlsx (with a diff), and a group's students (move between groups). */
import type { RosterDiffItem, RosterGroup } from '../../../grader/roster-file';
import { api } from '../api';
import { el, toast } from '../dom';
import { onEvent } from '../events';

interface RosterState {
  source: 'roster.json' | 'groups.xlsx' | null;
  current: RosterGroup[];
  xlsxNewer: boolean;
  order: string[];
  defaultExercise: string;
}

interface Preview {
  baseline: boolean;
  incoming: RosterGroup[];
  items: RosterDiffItem[];
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function exerciseSelect(state: RosterState, label: string): HTMLLabelElement {
  const select = el('select', { class: 'field', name: 'exercise' }, state.order.map((ex) => el('option', { value: ex, selected: ex === state.defaultExercise }, ex)));
  return el('label', { class: 'opt' }, label, select);
}

/** The import dialog: one checkbox per difference and the exercise they apply from. `bytes` is an uploaded file, else groups.xlsx on disk. */
async function openImport(state: RosterState, bytes: Blob | undefined, done: () => void): Promise<void> {
  let preview: Preview;
  try {
    preview = await api<Preview>('POST', '/api/roster/import/preview', bytes);
  } catch (e) {
    toast(errorText(e));
    return;
  }
  const dialog = el('dialog', { class: 'import-dialog' });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const boxes = preview.items.map((item) => ({ item, box: el('input', { type: 'checkbox', checked: true, 'data-key': item.key }) }));
  const exercise = exerciseSelect(state, 'החל מתרגיל');
  const confirm = el('button', { class: 'btn primary', type: 'button' }, preview.baseline ? 'ייבוא' : 'החל את המסומנים');
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    try {
      await api('POST', '/api/roster/import/apply', {
        incoming: preview.incoming,
        keys: boxes.filter((b) => b.box.checked).map((b) => b.item.key),
        exercise: exercise.querySelector('select')!.value,
      });
      dialog.close();
      toast('הרשימה עודכנה');
      done();
    } catch (e) {
      error.textContent = errorText(e);
      error.hidden = false;
      confirm.disabled = false;
    }
  });
  const cancel = el('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'ביטול');
  const body = preview.baseline
    ? el('p', {}, `ייבוא ראשוני: ${preview.incoming.length} קבוצות. אחריו הרשימה נשמרת באפליקציה (roster.json) ושינויים נעשים בה.`)
    : preview.items.length
      ? el('div', { class: 'import-items' }, boxes.map(({ item, box }) => el('label', { class: 'opt' }, box, item.label)))
      : el('p', {}, 'אין הבדלים בין הקובץ לרשימה הנוכחית.');
  dialog.append(
    el(
      'div',
      { class: 'dlg' },
      el('div', { class: 'dlg-head' }, el('h2', {}, 'ייבוא מ-groups.xlsx')),
      el('div', { class: 'dlg-body' }, body, error),
      el('div', { class: 'dlg-foot' }, preview.baseline || preview.items.length ? [exercise, confirm, cancel] : [cancel]),
    ),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** The "import" controls: the button reads groups.xlsx from the data folder; the link picks a file from this device. */
function importButtons(state: RosterState, label: string, reload: () => void): HTMLElement {
  const input = el('input', { type: 'file', accept: '.xlsx', hidden: true });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    // Sent as raw bytes with the xlsx type (a form-like type would be refused).
    if (file) void openImport(state, new Blob([file], { type: XLSX_TYPE }), reload);
  });
  return el(
    'span',
    { class: 'actions' },
    el('button', { class: 'btn primary', type: 'button', onclick: () => void openImport(state, undefined, reload) }, label),
    el('button', { class: 'btn', type: 'button', onclick: () => input.click() }, 'בחירת קובץ…'),
    input,
  );
}

const searchText = (g: RosterGroup) => [g.group, ...g.students.flatMap((s) => [s.name, s.id, s.email])].join(' ').toLowerCase();

export async function groupsPage(main: HTMLElement): Promise<() => void> {
  document.title = 'קבוצות · לוח בקרה';
  const body = el('div');
  main.append(el('h1', {}, 'קבוצות'), body);
  let query = '';
  let state: RosterState;
  // One search box for the page's life: a redraw (a change event) must not replace it under the typist.
  const search = el('input', { type: 'search', class: 'field', placeholder: 'חיפוש לפי קבוצה, שם, ת.ז. או מייל', 'aria-label': 'חיפוש' });
  const list = el('div', { class: 'cards', id: 'group-list' });
  const fill = () => {
    const q = query.trim().toLowerCase();
    list.replaceChildren(
      ...state.current
        .filter((g) => !q || searchText(g).includes(q))
        .map((g) =>
          el(
            'article',
            { class: 'card', 'data-group': g.group },
            el('h2', {}, el('a', { href: `#/groups/${encodeURIComponent(g.group)}` }, g.group)),
            g.students.length
              ? el('ul', { class: 'hints' }, g.students.map((s) => el('li', { 'data-id': s.id }, `${s.name || s.id}${s.email ? ` · ${s.email}` : ''}`)))
              : el('p', { class: 'note' }, 'אין סטודנטים'),
          ),
        ),
    );
  };
  search.addEventListener('input', () => {
    query = search.value;
    fill();
  });
  // The search box and the list stay in the page across redraws (a change event): re-inserting the box would drop the typist's focus.
  const top = el('div');
  const searchTools = el('div', { class: 'tools' }, search);
  body.append(top, searchTools, list);
  const draw = () => {
    const parts: HTMLElement[] = [];
    if (state.xlsxNewer) {
      parts.push(el('p', { class: 'warning', role: 'status' }, 'הקובץ groups.xlsx חדש יותר מרשימת הקבוצות באפליקציה. השינויים בו לא נקראים עד שמייבאים אותם.'));
    }
    if (state.source !== 'roster.json') {
      parts.push(
        el(
          'article',
          { class: 'card', id: 'import-card' },
          el('h2', {}, 'רשימת הקבוצות נקראת מ-groups.xlsx'),
          el('p', { class: 'sub' }, 'ייבוא ראשוני שומר את הרשימה באפליקציה, כך ששינויי שיבוץ יחולו מתרגיל מסוים ואילך.'),
          importButtons(state, 'ייבוא', reload),
        ),
      );
    } else {
      parts.push(el('div', { class: 'tools' }, importButtons(state, 'ייבוא מ-groups.xlsx', reload)));
    }
    top.replaceChildren(...parts);
    searchTools.hidden = !state.current.length;
    fill();
  };
  async function reload() {
    state = await api<RosterState>('GET', '/api/roster');
    draw();
  }
  await reload();
  return onEvent('changed', (e) => {
    if (e.what === 'roster') void reload().catch(() => {});
  });
}

/** A group's students, each with a form to move them to another group from a chosen exercise. */
export async function groupPage(main: HTMLElement, { group: name }: Record<string, string>): Promise<() => void> {
  document.title = `${name} · לוח בקרה`;
  const body = el('div');
  main.append(el('h1', {}, name), el('p', { class: 'sub' }, el('a', { href: '#/groups' }, 'חזרה לקבוצות')), body);
  let state: RosterState;
  const draw = () => {
    const group = state.current.find((g) => g.group === name);
    if (!group) {
      body.replaceChildren(el('p', { class: 'error', role: 'alert' }, `הקבוצה ${name} אינה ברשימה`));
      return;
    }
    const others = state.current.filter((g) => g.group !== name);
    body.replaceChildren(
      el(
        'div',
        { class: 'cards' },
        group.students.map((s) => {
          const target = el('select', { class: 'field', name: 'to', 'aria-label': 'העברה לקבוצה' }, others.map((g) => el('option', { value: g.group }, g.group)));
          const exercise = exerciseSelect(state, 'החל מתרגיל');
          const move = el('button', { class: 'btn small', type: 'button' }, 'העבר');
          move.addEventListener('click', async () => {
            move.disabled = true;
            try {
              state = await api<RosterState>('POST', '/api/roster/ops', {
                ops: [{ op: 'moveStudent', key: s.id || `name:${s.name}`, to: target.value, exercise: exercise.querySelector('select')!.value }],
              });
              toast(`${s.name || s.id} הועבר/ה`);
              draw();
            } catch (e) {
              toast(errorText(e));
              move.disabled = false;
            }
          });
          return el('article', { class: 'card', 'data-id': s.id }, el('h2', {}, s.name || s.id), el('p', { class: 'sub' }, `${s.id} · ${s.email}`), others.length ? el('div', { class: 'tools' }, target, exercise, move) : null);
        }),
      ),
    );
  };
  state = await api<RosterState>('GET', '/api/roster');
  draw();
  return onEvent('changed', (e) => {
    if (e.what === 'roster') void api<RosterState>('GET', '/api/roster').then((s) => ((state = s), draw()), () => {});
  });
}
