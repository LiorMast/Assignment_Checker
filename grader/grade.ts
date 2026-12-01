import type { StudentResult } from './types';

/** 100 minus the deductions (or the grader's hand grade); undefined when the submission could not be graded. */
export function gradeOf(result: StudentResult): number | undefined {
  if (!result.graded) return undefined;
  if (result.manualGrade !== undefined) return result.manualGrade;
  return Math.max(0, 100 - result.flags.reduce((sum, f) => sum + f.points, 0));
}

/** Feedback text for the student. Manual-review reasons are for the grader and are left out. */
export function feedbackText(title: string, r: StudentResult): string {
  const grade = gradeOf(r);
  const who = r.group ? [`קבוצה: ${r.group}`, `ת"ז: ${r.students?.join(', ') || '–'}`] : [`ת"ז: ${r.id}`];
  const lines = [title, ...who, `ציון: ${grade ?? 'ייקבע לאחר בדיקה ידנית'}`, ''];
  if (r.flags.length) {
    lines.push('הערות:');
    for (const f of r.flags) {
      const points = f.points ? `הורדה של ${f.points} נק'` : f.text.includes('לא ירדו נקודות') ? '' : 'ללא הורדת נקודות';
      lines.push(`• (${f.no}) ${f.text}${points ? ` – ${points}` : ''}`);
      if (f.detail) lines.push(`    פירוט: ${f.detail}`);
    }
  } else if (grade !== undefined) {
    lines.push('לא נמצאו הערות – כל הכבוד!');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
