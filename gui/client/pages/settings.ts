/** The settings page: Gmail status (never the values), the online grades sheet, the roster source, the LAN addresses (with the WSL steps) and the self-test. */
import { api, ApiError } from '../api';
import { el, setBusy, toast, type Child } from '../dom';

interface Settings {
  gmail: { user: boolean; password: boolean };
  rosterSource: 'roster.json' | 'groups.xlsx' | null;
  urls: string[];
  wslNat: boolean;
  port: number;
  online: OnlineSettings;
}

export interface OnlineSettings {
  sheet: string | null;
  lastYearSheet: string | null;
  key: { present: boolean; email: string | null };
}

const yes = (ok: boolean, text: string) => el('li', { class: ok ? 'status ok' : 'status warn' }, `${ok ? '✓' : '✗'} ${text}`);
const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/** A Google Sheets link field: save it, and check that the service account can open it. */
function sheetLink(field: 'onlineSheet' | 'lastYearSheet', label: string, value: string | null, help: Child): HTMLElement {
  const input = el('input', { class: 'field', type: 'url', dir: 'ltr', value: value ?? '', placeholder: 'https://docs.google.com/spreadsheets/d/…', 'aria-label': label, 'data-k': field });
  const result = el('p', { class: 'sub', 'aria-live': 'polite', 'data-k': `${field}-result` });
  const save = el('button', { class: 'btn primary', type: 'button', 'data-k': `${field}-save` }, 'שמירה');
  const check = el('button', { class: 'btn', type: 'button', 'data-k': `${field}-check` }, 'בדיקת חיבור');
  const busy = async (button: HTMLButtonElement, run: () => Promise<void>) => {
    save.disabled = check.disabled = true;
    setBusy(button, true);
    try {
      await run();
    } catch (e) {
      result.textContent = messageOf(e);
      result.className = 'error';
    } finally {
      setBusy(button, false);
      save.disabled = check.disabled = false;
    }
  };
  save.addEventListener('click', () =>
    busy(save, async () => {
      await api('PUT', '/api/settings', { [field]: input.value.trim() || null });
      result.className = 'sub';
      result.textContent = 'נשמר';
    }),
  );
  check.addEventListener('click', () =>
    busy(check, async () => {
      const r = await api<{ title: string; tabs: string[] }>('POST', '/api/settings/online-check', { which: field });
      result.className = 'sub';
      result.textContent = `מחובר: "${r.title}" (${r.tabs.length} לשוניות: ${r.tabs.join(', ')})`;
    }),
  );
  return el('div', { class: 'link-setting' }, el('h3', {}, label), el('p', { class: 'sub' }, help), el('div', { class: 'link-row' }, input, save, check), result);
}

function onlineCard(o: OnlineSettings): HTMLElement {
  return el(
    'section',
    { class: 'card', 'data-section': 'online' },
    el('h2', {}, 'מיקום פרסום מקוון'),
    el(
      'p',
      {},
      'גיליון הציונים של הקורס ב-Google Sheets הוא מקור האמת: בלשונית הציונים אפשר לפרסם אליו תרגיל (לשונית "ציוני מטלה N" נוספת או מתעדכנת) ולסנכרן ממנו את הציונים.',
    ),
    el('ul', {}, yes(o.key.present, o.key.present ? `חשבון שירות: ${o.key.email}` : 'מפתח חשבון שירות של Google')),
    o.key.present
      ? el('p', { class: 'note' }, 'שתפו כל גיליון עם ', el('code', { dir: 'ltr' }, o.key.email ?? ''), ' כעורך (לגיליון של השנה שעברה מספיק צופה).')
      : el(
          'div',
          { class: 'note', 'data-k': 'key-help' },
          el('p', {}, 'הגישה לגיליון היא דרך חשבון שירות של Google. פעם אחת:'),
          el(
            'ol',
            {},
            el('li', {}, 'ב-Google Cloud Console: ליצור פרויקט ולהפעיל בו את Google Sheets API'),
            el('li', {}, 'ליצור Service Account, ובלשונית Keys להוסיף מפתח מסוג JSON'),
            el('li', {}, 'לשמור את הקובץ שהורד בתיקיית הפרויקט בשם ', el('code', {}, 'google-service-account.json'), ' ולרענן את הדף'),
            el('li', {}, 'לשתף את הגיליון עם כתובת המייל של חשבון השירות כעורך'),
          ),
        ),
    sheetLink('onlineSheet', 'גיליון הציונים של הקורס', o.sheet, 'הקישור לגיליון שאליו מתפרסמים הציונים.'),
    sheetLink('lastYearSheet', 'ציוני השנה שעברה', o.lastYearSheet, [
      'נקרא כשכותבים בודק לתרגיל חדש: ',
      el('code', { dir: 'ltr' }, 'npm run last-year -- exN'),
      ' שומר את הלשונית של התרגיל בתיקיית התרגיל.',
    ]),
  );
}

export async function settingsPage(main: HTMLElement): Promise<void> {
  document.title = 'הגדרות · לוח בקרה';
  const s = await api<Settings>('GET', '/api/settings');
  const gmailOk = s.gmail.user && s.gmail.password;
  const selftest = el('button', { class: 'btn', type: 'button' }, 'בדיקה עצמית');
  selftest.addEventListener('click', async () => {
    setBusy(selftest, true);
    try {
      await api('POST', '/api/jobs', { kind: 'selftest' });
      toast('הבדיקה העצמית התחילה');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(selftest, false);
    }
  });
  main.append(
    el('h1', {}, 'הגדרות'),
    onlineCard(s.online),
    el(
      'section',
      { class: 'card', 'data-section': 'gmail' },
      el('h2', {}, 'Gmail'),
      el('ul', {}, yes(s.gmail.user, 'GMAIL_USER'), yes(s.gmail.password, 'GMAIL_APP_PASSWORD')),
      !gmailOk &&
        el(
          'p',
          { class: 'note' },
          'הורדת מיילים צריכה קובץ ',
          el('code', {}, '.env'),
          ' בתיקיית הפרויקט (העתיקו את ',
          el('code', {}, '.env.example'),
          ') עם GMAIL_USER ו-GMAIL_APP_PASSWORD, סיסמת אפליקציה של גוגל ולא סיסמת החשבון. אחר כך יש להפעיל מחדש את השרת.',
        ),
    ),
    el(
      'section',
      { class: 'card', 'data-section': 'roster' },
      el('h2', {}, 'רשימת הקבוצות'),
      el('p', {}, s.rosterSource ? `נקראת מ-${s.rosterSource}` : 'אין רשימת קבוצות. ייבאו groups.xlsx בדף הקבוצות.'),
    ),
    el(
      'section',
      { class: 'card', 'data-section': 'network' },
      el('h2', {}, 'כתובות ברשת'),
      s.urls.length
        ? el('ul', {}, s.urls.map((u) => el('li', {}, el('code', {}, u))))
        : el('p', { class: 'placeholder' }, 'השרת פועל במחשב הזה בלבד.'),
      s.wslNat &&
        el(
          'div',
          { class: 'note', 'data-wsl': '' },
          el('p', {}, 'WSL2 במצב NAT: מכשירים אחרים ברשת עדיין לא מגיעים לשרת. פעם אחת, ב-Windows:'),
          el(
            'ol',
            {},
            el('li', {}, 'ב-', el('code', {}, '%UserProfile%\\.wslconfig'), ' להוסיף ', el('code', {}, '[wsl2]'), ' ו-', el('code', {}, 'networkingMode=mirrored')),
            el('li', {}, 'להריץ ', el('code', {}, 'wsl --shutdown'), ', לפתוח שוב את WSL ולהפעיל מחדש את ', el('code', {}, 'npm run gui')),
            el('li', {}, 'לפתוח את הפורט בחומת האש, ב-PowerShell כמנהל: ', el('code', {}, `New-NetFirewallRule -DisplayName "Grader GUI" -Direction Inbound -Protocol TCP -LocalPort ${s.port} -Action Allow`)),
          ),
        ),
    ),
    el('section', { class: 'card', 'data-section': 'selftest' }, el('h2', {}, 'בדיקה עצמית'), el('p', { class: 'sub' }, 'מריצה את הבדיקות העצמיות של הבודק. זה לוקח כמה דקות.'), selftest),
  );
}
