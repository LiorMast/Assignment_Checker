/**
 * The control panel's browser entry: the top bar (navigation plus a slot for the running job) and a
 * hash router over the page table below. Pages live in gui/client/pages/ and are added to ROUTES.
 */
import { $, el } from './dom';
import { startJobIndicator } from './job-indicator';
import { exercisePage as renderExercise } from './pages/exercise';
import { groupPage } from './pages/group';
import { groupsPage } from './pages/groups';
import { schedulePage } from './pages/schedule';
import { semesterPage } from './pages/semester';
import { settingsPage } from './pages/settings';

/** Renders a page into its own `main` element; may return a cleanup that runs when the route changes. */
export type Page = (main: HTMLElement, params: Record<string, string>) => void | (() => void) | Promise<void | (() => void)>;

type Section = 'semester' | 'schedule' | 'groups' | 'settings';

const NAV: { section: Section; label: string; href: string }[] = [
  { section: 'semester', label: 'סמסטר', href: '#/' },
  { section: 'schedule', label: 'לוח זמנים', href: '#/schedule' },
  { section: 'groups', label: 'קבוצות', href: '#/groups' },
  { section: 'settings', label: 'הגדרות', href: '#/settings' },
];

const APP_NAME = 'לוח בקרה';
const setTitle = (title: string) => (document.title = `${title} · ${APP_NAME}`);

/** A page that isn't built yet: its title and a line about what will be there. */
const placeholder =
  (title: string | ((params: Record<string, string>) => string), text: string): Page =>
  (main, params) => {
    const heading = typeof title === 'function' ? title(params) : title;
    setTitle(heading);
    main.append(el('h1', {}, heading), el('p', { class: 'placeholder' }, text));
  };

const notFound: Page = (main) => {
  setTitle('הדף לא נמצא');
  main.append(el('h1', {}, 'הדף לא נמצא'), el('p', { class: 'placeholder' }, el('a', { href: '#/' }, 'חזרה לסמסטר')));
};

const exercisePage: Page = (main, { ex, tab, group }) => {
  const result = renderExercise(main, ex, tab, group);
  return result === false ? notFound(main, {}) : result;
};

interface Route {
  pattern: string;
  section: Section;
  page: Page;
}

/** The page table: `:name` matches one segment of the hash path. The first match wins. */
const ROUTES: Route[] = [
  { pattern: '/', section: 'semester', page: semesterPage },
  { pattern: '/ex/:ex', section: 'semester', page: (_main, { ex }) => location.replace(`#/ex/${encodeURIComponent(ex)}/steps`) },
  { pattern: '/ex/:ex/:tab', section: 'semester', page: exercisePage },
  { pattern: '/ex/:ex/:tab/:group', section: 'semester', page: exercisePage },
  { pattern: '/schedule', section: 'schedule', page: schedulePage },
  { pattern: '/groups', section: 'groups', page: groupsPage },
  { pattern: '/groups/:group', section: 'groups', page: groupPage },
  { pattern: '/settings', section: 'settings', page: settingsPage },
];

function matchRoute(hash: string): { route?: Route; params: Record<string, string> } {
  let segments: string[];
  try {
    segments = hash.replace(/^#/, '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return { params: {} };
  }
  for (const route of ROUTES) {
    const parts = route.pattern.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    if (!parts.every((part, i) => part.startsWith(':') || part === segments[i])) continue;
    const params: Record<string, string> = {};
    parts.forEach((part, i) => {
      if (part.startsWith(':')) params[part.slice(1)] = segments[i];
    });
    return { route, params };
  }
  return { params: {} };
}

function topBar(): HTMLElement {
  return el(
    'header',
    { class: 'topbar' },
    el('a', { class: 'brand', href: '#/' }, APP_NAME),
    el('nav', { class: 'nav', 'aria-label': 'ניווט ראשי' }, NAV.map((n) => el('a', { href: n.href, 'data-section': n.section }, n.label))),
    // Filled by the jobs code: the running job and its state.
    el('div', { class: 'job-indicator', id: 'job-indicator', 'aria-live': 'polite' }),
  );
}

let cleanup: (() => void) | undefined;

function render(): void {
  const { route, params } = matchRoute(location.hash);
  cleanup?.();
  cleanup = undefined;
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.nav a')) {
    if (route && link.dataset.section === route.section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // A fresh element per route: a slow page that finishes after the route changed writes into a detached node.
  const main = el('main', { id: 'main', class: 'wrap' });
  $('main').replaceWith(main);
  window.scrollTo(0, 0);
  const done = (result: void | (() => void)) => {
    if (typeof result !== 'function') return;
    // A slow page that finished after the route changed is already gone: clean it up now, so its listeners don't leak.
    if (main.isConnected) cleanup = result;
    else result();
  };
  try {
    const result = (route?.page ?? notFound)(main, params);
    if (result instanceof Promise) {
      main.setAttribute('aria-busy', 'true');
      result
        .then(done, (error) => showError(main, error))
        .finally(() => main.removeAttribute('aria-busy'));
    } else done(result);
  } catch (error) {
    showError(main, error);
  }
}

function showError(main: HTMLElement, error: unknown): void {
  console.error(error);
  main.append(el('p', { class: 'error', role: 'alert' }, error instanceof Error ? error.message : String(error)));
}

document.body.append(topBar(), el('main', { id: 'main', class: 'wrap' }));
window.addEventListener('hashchange', render);
startJobIndicator();
render();
