import { test, expect } from '@playwright/test';
import { diffEdits, mergeEditsPatch } from './shared/edits-patch';
import type { GradeEdits } from '../grader/apply-edits';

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
