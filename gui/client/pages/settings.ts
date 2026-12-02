/** The settings page: Gmail status (never the values), the roster source, the LAN addresses (with the WSL steps) and the self-test. */
import { api } from '../api';
import { el, toast } from '../dom';

interface Settings {
  gmail: { user: boolean; password: boolean };
  rosterSource: 'roster.json' | 'groups.xlsx' | null;
  urls: string[];
  wslNat: boolean;
  port: number;
}

const yes = (ok: boolean, text: string) => el('li', { class: ok ? 'status ok' : 'status warn' }, `${ok ? '✓' : '✗'} ${text}`);

export async function settingsPage(main: HTMLElement): Promise<void> {
  document.title = 'הגדרות · לוח בקרה';
  const s = await api<Settings>('GET', '/api/settings');
  const gmailOk = s.gmail.user && s.gmail.password;
  const selftest = el('button', { class: 'btn', type: 'button' }, 'בדיקה עצמית');
  selftest.addEventListener('click', async () => {
    selftest.disabled = true;
    try {
      await api('POST', '/api/jobs', { kind: 'selftest' });
      toast('הבדיקה העצמית התחילה');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      selftest.disabled = false;
    }
  });
  main.append(
    el('h1', {}, 'הגדרות'),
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
