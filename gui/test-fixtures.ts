import { C } from '../exercises/ex1/comments';
import type { StudentResult } from '../grader/types';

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
