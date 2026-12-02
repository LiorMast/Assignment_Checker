import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { C } from '../exercises/ex1/comments';
import { ROOT } from '../grader/paths';
import type { RosterFile } from '../grader/roster-file';
import type { GroupRecord, StudentResult } from '../grader/types';

const flag = (key: keyof typeof C, points?: number, detail?: string) =>
  ({ key, no: C[key].no, text: C[key].text, points: points ?? C[key].points, ...(detail ? { detail } : {}) }) as StudentResult['flags'][number];

/** Three ex1 results (a group with three comments, an ungraded group, a student without a group). A fresh copy on each call. */
export function ex1Results(): StudentResult[] {
  return [
    { id: '111111118', group: 'cgroup01', students: ['111111118', '222222226'], graded: true, flags: [flag('NO_HEADER'), flag('BOX_NO_LIST', 3, 'קופסת CSS'), flag('FEW_BOXES', 6, 'חסרות 2')], review: [], viewUrl: 'https://proj.ruppin.ac.il/cgroup01/test2/tar1/index.html' },
    { id: 'cgroup02', group: 'cgroup02', students: ['333333334'], graded: false, flags: [flag('NO_RTL')], review: ['הבדיקה האוטומטית לא הושלמה: timeout'] },
    { id: '444444442', graded: true, flags: [], review: ['נראה כמו פתרון של השנה שעברה'] },
  ];
}

/** The roster fixture: cgroup01 (A 111111118, B 222222226) and cgroup02 (C 333333334). */
export function rosterFixture(): RosterFile {
  return {
    version: 1,
    groups: [
      {
        group: 'cgroup01',
        students: [
          { name: 'אביב אלון', id: '111111118', email: 'aviv.alon@example.com' },
          { name: 'בר ברק', id: '222222226', email: 'bar.barak@example.com' },
        ],
      },
      { group: 'cgroup02', students: [{ name: 'גל גולן', id: '333333334', email: 'gal.golan@example.com' }] },
    ],
    moves: [],
  };
}

/**
 * Writes a small data root for the GUI tests (pass it as GRADER_DATA_ROOT): ex1's results
 * (`ex1Results()`), cgroup01's mail record (late, one violation) and mail text, its graded copy
 * (a page whose script calls the API) and screenshot, and roster.json unless `roster: false`.
 */
export function makeDataRoot(dir: string, opts: { roster?: boolean } = {}): string {
  const root = path.resolve(dir);
  if (root === ROOT) throw new Error('makeDataRoot: refusing to write into the project root');
  const write = (rel: string, data: string | Uint8Array) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  const record: GroupRecord = {
    group: 'cgroup01',
    assignedBy: 'link',
    exercise: 1,
    students: ['111111118', '222222226'],
    submittedAt: '2026-11-06T09:30:00.000Z',
    subject: 'cgroup01 tar1 111111118 222222226',
    from: 'aviv.alon@example.com',
    viewUrl: 'https://proj.ruppin.ac.il/cgroup01/test2/tar1/index.html',
    zipUrl: 'https://proj.ruppin.ac.il/cgroup01/test2/tar1.zip',
    zipSource: 'link',
    late: true,
    violations: ['הוגש באיחור (06.11.2026, 11:30)'],
    earlier: [],
  };
  write('results/ex1/results.json', JSON.stringify(ex1Results(), null, 2));
  write('submissions/ex1/.groups.json', JSON.stringify({ cgroup01: record }, null, 2));
  write('submissions/ex1/.mail/cgroup01.txt', 'שלום,\nמצורפת ההגשה של cgroup01 לתרגיל 1.\nhttps://proj.ruppin.ac.il/cgroup01/test2/tar1/index.html\n');
  write(
    '.work/ex1/cgroup01/index.html',
    `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><title>cgroup01</title></head>
<body>
<h1>האתר של cgroup01</h1>
<p id="out">...</p>
<script>
  fetch('/api/overview').then((r) => r.text()).then((t) => (document.getElementById('out').textContent = t), (e) => (document.getElementById('out').textContent = 'blocked: ' + e));
</script>
</body>
</html>
`,
  );
  // Any bytes do: only the type and the path matter.
  write('results/ex1/screenshots/cgroup01.jpg', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]));
  if (opts.roster !== false) write('roster.json', JSON.stringify(rosterFixture(), null, 2) + '\n');
  return root;
}

/** Writes a groups.xlsx in the real layout (Hebrew headers, a password column), up to three students per group. */
export async function writeGroupsXlsx(file: string, groups: RosterFile['groups']): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  const header = ['שם קבוצה', 'סיסמה קבוצה'];
  for (let n = 1; n <= 3; n++) header.push(`שם סטודנט ${n}`, `ת.ז. סטודנט ${n}`, `איימל סטודנט ${n}`);
  sheet.addRow(header);
  for (const g of groups) sheet.addRow([g.group, 'secret', ...g.students.slice(0, 3).flatMap((s) => [s.name, s.id, s.email])]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await workbook.xlsx.writeFile(file);
}
