import { test, expect } from '@playwright/test';
import { diffEdits, mergeEditsPatch } from './shared/edits-patch';
import type { GradeEdits } from '../grader/apply-edits';
import { exercises } from '../exercises/registry';
import { C } from '../exercises/ex1/comments';
import { ex1Results } from './test-fixtures';
import { GradesModel, type GradesBase } from './client/grades/model';

test.describe('edits patch', () => {
  test('diffEdits finds changed groups and comments', () => {
    const before: GradeEdits = { version: 1, groups: { a: { grade: 90 } }, comments: { 201: { text: 'x', points: 1 } } };
    const after: GradeEdits = { version: 1, groups: { a: { grade: 95 }, b: { checked: true } } };
    expect(diffEdits(before, after)).toEqual({
      patch: { groups: { a: { grade: 95 }, b: { checked: true } }, comments: { 201: null } },
      base: { groups: { a: { grade: 90 }, b: null }, comments: { 201: { text: 'x', points: 1 } } },
    });
  });

  test('diffEdits ignores key order', () => {
    const before: GradeEdits = { version: 1, groups: { a: { grade: 1, checked: true } } };
    const after: GradeEdits = { version: 1, groups: { a: { checked: true, grade: 1 } } };
    expect(diffEdits(before, after)).toBeUndefined();
  });

  test('merge applies patches to different groups from two devices', () => {
    const start: GradeEdits = { version: 1, groups: { a: { grade: 90 } } };
    const d1 = diffEdits(start, { version: 1, groups: { a: { grade: 90 }, b: { checked: true } } })!;
    const d2 = diffEdits(start, { version: 1, groups: { a: { grade: 90 }, c: { grade: 70 } } })!;
    const m1 = mergeEditsPatch(start, d1.patch, d1.base);
    expect('edits' in m1).toBe(true);
    const m2 = mergeEditsPatch((m1 as { edits: GradeEdits }).edits, d2.patch, d2.base);
    expect(m2).toEqual({ edits: { version: 1, groups: { a: { grade: 90 }, b: { checked: true }, c: { grade: 70 } } } });
  });

  test('merge refuses a stale patch for the same group', () => {
    const start: GradeEdits = { version: 1, groups: { a: { grade: 90 } } };
    const d = diffEdits(start, { version: 1, groups: { a: { grade: 80 } } })!;
    const current: GradeEdits = { version: 1, groups: { a: { grade: 99 } } };
    expect(mergeEditsPatch(current, d.patch, d.base)).toEqual({ conflicts: { groups: { a: { grade: 99 } } } });
  });

  test('merge deletes keys set to null and drops empty maps', () => {
    const start: GradeEdits = { version: 1, groups: { a: { grade: 90 } } };
    const d = diffEdits(start, { version: 1 })!;
    expect(mergeEditsPatch(start, d.patch, d.base)).toEqual({ edits: { version: 1 } });
  });
});

test.describe('grades model', () => {
  const no = (key: keyof typeof C) => C[key].no;
  const base = (): GradesBase => ({
    meta: { exercise: 'ex1', title: 't', sheetName: 's', gradeHeader: 'h', commentsVersion: 'v' },
    comments: exercises.ex1.comments,
    results: ex1Results(),
  });

  test('model ops give the edits the old viewer gave', () => {
    const m = new GradesModel(base(), { version: 1 });
    const o = m.ops;
    o.setPoints('cgroup01', no('NO_HEADER'), 4);
    o.setDetail('cgroup01', no('FEW_BOXES'), 'חסרה 1');
    o.remove('cgroup01', no('BOX_NO_LIST'));
    o.add('cgroup01', no('NO_RTL'));
    o.setCommentText(no('NO_RTL'), 'נוסח חדש');
    o.setChecked('cgroup01', true);
    o.dismiss('cgroup02', 'הבדיקה האוטומטית לא הושלמה: timeout', true);
    o.setGraded('cgroup02');
    o.addNote('cgroup02', 'לבדוק שוב');
    o.setGrade('444444442', 95);
    expect(o.addComment('הערה ידנית', 3)).toBe(201);
    o.setCommentPoints(no('NO_HEADER'), 6);
    o.add('444444442', 201);

    const edits = JSON.parse(m.editsJson()) as GradeEdits;
    expect(edits.groups?.cgroup01?.flags).toEqual({ [no('NO_HEADER')]: { points: 4 }, [no('FEW_BOXES')]: { detail: 'חסרה 1' }, [no('BOX_NO_LIST')]: null, [no('NO_RTL')]: {} });
    expect(edits.groups?.cgroup01?.checked).toBe(true);
    expect(edits.comments).toEqual({ [no('NO_HEADER')]: { points: 6 }, [no('NO_RTL')]: { text: 'נוסח חדש' }, 201: { text: 'הערה ידנית', points: 3 } });
    expect(m.view.groups.map((g) => g.grade)).toEqual([100 - 4 - 6 - C.NO_RTL.points, 100 - C.NO_RTL.points, 95]);

    expect(m.view.byName.get('444444442')!.r.flags.map((f) => f.no)).toEqual([201]);
    expect(m.undo()).toBe(true);
    expect(m.view.byName.get('444444442')!.r.flags).toEqual([]);
    expect(m.redo()).toBe(true);
    expect(m.view.byName.get('444444442')!.r.flags.map((f) => f.no)).toEqual([201]);
  });

  test('commit reports no change, caps undo, and replaceKeys takes no undo step', () => {
    const m = new GradesModel(base(), { version: 1 });
    expect(m.ops.setPoints('cgroup01', no('NO_HEADER'), C.NO_HEADER.points)).toBe(false);
    expect(m.undoStack).toHaveLength(0);
    for (let i = 0; i < 305; i++) m.ops.setGrade('444444442', i % 100);
    expect(m.undoStack).toHaveLength(300);
    m.replaceKeys({ groups: { cgroup01: { checked: true }, '444444442': null }, comments: { 201: { text: 'x', points: 1 } } });
    expect(m.undoStack).toHaveLength(300);
    expect(m.edits).toEqual({ version: 1, groups: { cgroup01: { checked: true } }, comments: { 201: { text: 'x', points: 1 } } });
    expect(m.view.byName.get('cgroup01')!.checked).toBe(true);
    m.ops.deleteComment(201);
    expect(m.edits.comments).toBeUndefined();
  });
});
