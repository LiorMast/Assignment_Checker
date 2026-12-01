import { test, expect } from '@playwright/test';
import {
  applyRosterOp,
  membershipAt,
  RosterError,
  rosterFileProblem,
  rosterFromGroups,
  rosterImportDiff,
  type RosterFile,
  type RosterGroup,
} from '../grader/roster-file';
import { rosterFromRows } from '../grader/roster';

const A = { name: 'A', id: '111111118', email: 'a@x.com' };
const B = { name: 'B', id: '222222226', email: 'b@x.com' };
const C = { name: 'C', id: '333333334', email: 'c@x.com' };
const order = ['ex1', 'ex2', 'ex3'];
const NOW = '2026-12-01T10:00:00.000Z';
const fixture = (): RosterFile => ({
  version: 1,
  groups: [
    { group: 'cgroup01', students: [{ ...A }, { ...B }] },
    { group: 'cgroup02', students: [{ ...C }] },
  ],
  moves: [],
});
const idsIn = (groups: RosterGroup[], group: string) => groups.find((g) => g.group === group)?.students.map((s) => s.id) ?? [];

test.describe('roster file', () => {
  test("a move from ex2 keeps ex1's membership", () => {
    const f = applyRosterOp(fixture(), { op: 'moveStudent', key: B.id, to: 'cgroup02', exercise: 'ex2' }, order, NOW);
    expect(idsIn(membershipAt(f, 'ex1', order), 'cgroup01')).toContain(B.id);
    expect(idsIn(membershipAt(f, 'ex1', order), 'cgroup02')).not.toContain(B.id);
    for (const ex of ['ex2', 'ex3']) {
      expect(idsIn(membershipAt(f, ex, order), 'cgroup02')).toContain(B.id);
      expect(idsIn(membershipAt(f, ex, order), 'cgroup01')).not.toContain(B.id);
    }
  });

  test('a student who joins from ex3 is not in ex1/ex2; one who leaves from ex2 is still in ex1', () => {
    const D = { name: 'D', id: '444444442', email: 'd@x.com' };
    let f = applyRosterOp(fixture(), { op: 'addStudent', group: 'cgroup02', student: D, exercise: 'ex3' }, order, NOW);
    f = applyRosterOp(f, { op: 'removeStudent', key: A.id, exercise: 'ex2' }, order, NOW);
    expect(idsIn(membershipAt(f, 'ex1', order), 'cgroup02')).not.toContain(D.id);
    expect(idsIn(membershipAt(f, 'ex2', order), 'cgroup02')).not.toContain(D.id);
    expect(idsIn(membershipAt(f, 'ex3', order), 'cgroup02')).toContain(D.id);
    expect(idsIn(membershipAt(f, 'ex1', order), 'cgroup01')).toContain(A.id);
    expect(idsIn(membershipAt(f, 'ex2', order), 'cgroup01')).not.toContain(A.id);
  });

  test('editStudent corrects every exercise', () => {
    let f = applyRosterOp(fixture(), { op: 'moveStudent', key: B.id, to: 'cgroup02', exercise: 'ex2' }, order, NOW);
    f = applyRosterOp(f, { op: 'editStudent', key: B.id, student: { ...B, email: 'new@x.com' } }, order, NOW);
    const ex1 = membershipAt(f, 'ex1', order).find((g) => g.group === 'cgroup01')!;
    expect(ex1.students.find((s) => s.id === B.id)?.email).toBe('new@x.com');
    expect(f.moves[0].student.email).toBe('new@x.com');
  });

  test('a student without an ID is moved by name', () => {
    const dana = { name: 'דנה', id: '', email: '' };
    let f = applyRosterOp(fixture(), { op: 'addStudent', group: 'cgroup01', student: dana, exercise: 'ex1' }, order, NOW);
    f = applyRosterOp(f, { op: 'moveStudent', key: 'name:דנה', to: 'cgroup02', exercise: 'ex2' }, order, NOW);
    expect(f.groups.find((g) => g.group === 'cgroup02')!.students.map((s) => s.name)).toContain('דנה');
    expect(membershipAt(f, 'ex1', order).find((g) => g.group === 'cgroup01')!.students.map((s) => s.name)).toContain('דנה');
  });

  test('group names are normalized', () => {
    const f = applyRosterOp(fixture(), { op: 'addGroup', group: '7' }, order, NOW);
    expect(f.groups.map((g) => g.group)).toContain('cgroup07');
    expect(() => applyRosterOp(fixture(), { op: 'moveStudent', key: B.id, to: 'cgroup99', exercise: 'ex2' }, order, NOW)).toThrow(RosterError);
    expect(() => applyRosterOp(fixture(), { op: 'removeGroup', group: 'cgroup01' }, order, NOW)).toThrow(RosterError);
  });

  test('validation', () => {
    expect(rosterFileProblem(fixture(), order)).toBeUndefined();
    const dup = fixture();
    dup.groups[1].students[0].id = A.id;
    expect(rosterFileProblem(dup, order)).toBeTruthy();
    const bad = fixture();
    bad.groups[1].students[0].id = '123';
    expect(rosterFileProblem(bad, order)).toBeTruthy();
    const mv = applyRosterOp(fixture(), { op: 'moveStudent', key: B.id, to: 'cgroup02', exercise: 'ex2' }, order, NOW);
    mv.moves[0].exercise = 'ex9';
    expect(rosterFileProblem(mv, order)).toBeTruthy();
    expect(rosterFileProblem({ version: 2 }, order)).toBeTruthy();
  });

  test('import diff', () => {
    const D = { name: 'D', id: '444444442', email: 'd@x.com' };
    const incoming: RosterGroup[] = [
      { group: 'cgroup01', students: [{ ...A }] },
      { group: 'cgroup02', students: [{ ...C, email: 'c2@x.com' }, D] },
      { group: 'cgroup03', students: [] },
    ];
    const items = rosterImportDiff(fixture(), incoming);
    const by = (k: string) => items.find((i) => i.kind === k)!;
    expect(by('join').op).toMatchObject({ op: 'addStudent', group: 'cgroup02', exercise: '' });
    expect(by('correct').op).toMatchObject({ op: 'editStudent', key: C.id });
    expect(by('newGroup').op).toEqual({ op: 'addGroup', group: 'cgroup03' });
    expect(by('leave').op).toMatchObject({ op: 'removeStudent', key: B.id, exercise: '' });
    expect(items.length).toBe(4);
  });

  test('a student in another group is a move in the diff', () => {
    const items = rosterImportDiff(fixture(), [
      { group: 'cgroup01', students: [{ ...A }] },
      { group: 'cgroup02', students: [{ ...C }, { ...B }] },
    ]);
    expect(items.map((i) => i.kind)).toEqual(['move']);
    expect(items[0].op).toMatchObject({ op: 'moveStudent', key: B.id, to: 'cgroup02' });
  });

  test('rosterFromGroups matches rosterFromRows', () => {
    const headers = ['שם קבוצה', 'שם סטודנט 1', 'ת.ז סטודנט 1', 'איימל סטודנט 1', 'שם סטודנט 2', 'ת.ז סטודנט 2', 'איימל סטודנט 2'];
    const rows = [headers, ['cgroup01', 'A', A.id, 'A@x.com', 'B', B.id, 'b@x.com'], ['cgroup02', 'C', C.id, 'c@x.com', '', '', '']];
    const expected = rosterFromRows(rows);
    const got = rosterFromGroups([
      { group: 'cgroup01', students: [{ ...A }, { ...B }] },
      { group: 'cgroup02', students: [{ ...C }] },
      { group: 'cgroup03', students: [] },
    ]);
    expect(got.groups).toEqual(expected.groups);
    expect(got.byId).toEqual(expected.byId);
    expect(got.byEmail).toEqual(expected.byEmail);
  });
});
