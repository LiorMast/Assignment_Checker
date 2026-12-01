import type { Roster, RosterStudent } from './roster';
import { findGroup } from './mail-parse';

/**
 * The roster as the app owns it (roster.json): groups with their students, plus the moves that
 * changed membership, so an exercise graded before a move still sees the old group. Pure: no file
 * access (the loaders live elsewhere), `now` and the exercise order are parameters.
 */
export interface RosterGroup {
  group: string;
  students: RosterStudent[];
}

export interface RosterMove {
  student: RosterStudent;
  /** null: the student joined the roster. */
  from: string | null;
  /** null: the student left the roster. */
  to: string | null;
  /** The first exercise the move applies to. */
  exercise: string;
  /** ISO time the move was made. */
  at: string;
}

export interface RosterFile {
  version: 1;
  importedFrom?: string;
  importedAt?: string;
  groups: RosterGroup[];
  moves: RosterMove[];
}

/** Shown in the UI, so the messages are Hebrew. */
export class RosterError extends Error {}

export const studentKey = (s: RosterStudent): string => s.id || 'name:' + s.name;

const GROUP_NAME = /^cgroup\d{2,3}$/;
const ID_FORMAT = /^\d{8,9}$/;

/** cgroupNN from "cgroup7", "7" or "CGroup 07"; undefined when it isn't a group name. */
function normalizeGroup(text: string): string | undefined {
  const t = String(text ?? '').trim();
  return findGroup(/^\d{1,3}$/.test(t) ? `cgroup${t}` : t);
}

/** What is wrong with a roster.json's content (English, for logs), or undefined when it is fine. */
export function rosterFileProblem(data: unknown, exercises: string[]): string | undefined {
  const f = data as Partial<RosterFile> | null;
  if (!f || typeof f !== 'object') return 'roster.json is not an object';
  if (f.version !== 1) return `unsupported roster.json version ${String(f.version)}`;
  if (!Array.isArray(f.groups) || !Array.isArray(f.moves)) return 'roster.json needs "groups" and "moves" arrays';
  const names = new Set<string>();
  const ids = new Set<string>();
  const emails = new Set<string>();
  const checkStudent = (s: RosterStudent, where: string, register: boolean): string | undefined => {
    if (!s || typeof s.name !== 'string' || typeof s.id !== 'string' || typeof s.email !== 'string') return `${where}: malformed student`;
    if (s.id !== '' && !ID_FORMAT.test(s.id)) return `${where}: bad student ID "${s.id}"`;
    if (!register) return undefined;
    if (s.id) {
      if (ids.has(s.id)) return `${where}: duplicate student ID ${s.id}`;
      ids.add(s.id);
    }
    const email = s.email.toLowerCase();
    if (email) {
      if (emails.has(email)) return `${where}: duplicate email ${email}`;
      emails.add(email);
    }
    return undefined;
  };
  for (const g of f.groups) {
    if (!g || !GROUP_NAME.test(String(g.group))) return `bad group name "${String(g?.group)}"`;
    if (names.has(g.group)) return `duplicate group ${g.group}`;
    names.add(g.group);
    if (!Array.isArray(g.students)) return `${g.group}: students must be an array`;
    for (const s of g.students) {
      const problem = checkStudent(s, g.group, true);
      if (problem) return problem;
    }
  }
  for (const m of f.moves) {
    if (!m || typeof m !== 'object') return 'malformed move';
    const problem = checkStudent(m.student, 'move', false);
    if (problem) return problem;
    if (!exercises.includes(m.exercise)) return `move of ${studentKey(m.student)} has unknown exercise "${String(m.exercise)}"`;
    for (const end of [m.from, m.to]) if (end !== null && !GROUP_NAME.test(String(end))) return `move of ${studentKey(m.student)} has bad group "${String(end)}"`;
  }
  return undefined;
}

const copyGroups = (groups: RosterGroup[]): RosterGroup[] => groups.map((g) => ({ group: g.group, students: g.students.map((s) => ({ ...s })) }));

/** The groups as they were when `exercise` was graded: today's groups with later moves undone. */
export function membershipAt(file: RosterFile, exercise: string, order: string[]): RosterGroup[] {
  const groups = copyGroups(file.groups);
  const at = order.indexOf(exercise);
  if (at < 0) return groups;
  const later = file.moves
    .filter((m) => order.indexOf(m.exercise) > at)
    .sort((a, b) => order.indexOf(b.exercise) - order.indexOf(a.exercise) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  for (const move of later) {
    const key = studentKey(move.student);
    if (move.to) {
      const to = groups.find((g) => g.group === move.to);
      if (to) to.students = to.students.filter((s) => studentKey(s) !== key);
    }
    if (move.from) {
      let from = groups.find((g) => g.group === move.from);
      if (!from) groups.push((from = { group: move.from, students: [] }));
      from.students.push({ ...move.student });
    }
  }
  return groups;
}

/** The groups as a Roster, like `rosterFromRows`: no empty groups, emails in lower case. */
export function rosterFromGroups(groups: RosterGroup[]): Roster {
  const roster: Roster = { groups: new Map(), byId: new Map(), byEmail: new Map() };
  for (const g of groups) {
    if (!g.students.length) continue;
    const students = g.students.map((s) => ({ name: s.name, id: s.id, email: s.email.toLowerCase() }));
    roster.groups.set(g.group, students);
    for (const s of students) {
      if (s.id) roster.byId.set(s.id, g.group);
      if (s.email) roster.byEmail.set(s.email, g.group);
    }
  }
  return roster;
}

export type RosterOp =
  | { op: 'addGroup'; group: string }
  | { op: 'removeGroup'; group: string }
  | { op: 'addStudent'; group: string; student: RosterStudent; exercise: string }
  | { op: 'removeStudent'; key: string; exercise: string }
  | { op: 'moveStudent'; key: string; to: string; exercise: string }
  | { op: 'editStudent'; key: string; student: RosterStudent };

function knownGroup(file: RosterFile, text: string): RosterGroup {
  const name = normalizeGroup(text);
  const group = name && file.groups.find((g) => g.group === name);
  if (!group) throw new RosterError(`הקבוצה ${name ?? text} אינה ברשימה`);
  return group;
}

function findStudent(file: RosterFile, key: string): { group: RosterGroup; student: RosterStudent } {
  for (const group of file.groups) {
    const student = group.students.find((s) => studentKey(s) === key);
    if (student) return { group, student };
  }
  throw new RosterError(`הסטודנט ${key} אינו ברשימה`);
}

function checkExercise(exercise: string, order: string[]) {
  if (!order.includes(exercise)) throw new RosterError(`התרגיל ${exercise} אינו בלוח הזמנים`);
}

function cleanStudent(s: RosterStudent): RosterStudent {
  const student = { name: String(s.name ?? '').trim(), id: String(s.id ?? '').replace(/\D/g, ''), email: String(s.email ?? '').trim().toLowerCase() };
  if (!student.name && !student.id) throw new RosterError('לסטודנט חייבים להיות שם או ת.ז.');
  if (student.id && !ID_FORMAT.test(student.id)) throw new RosterError(`ת.ז. ${student.id} אינה תקינה (8–9 ספרות)`);
  return student;
}

function checkUnique(file: RosterFile, student: RosterStudent, except?: RosterStudent) {
  for (const g of file.groups)
    for (const s of g.students) {
      if (s === except) continue;
      if (student.id && s.id === student.id) throw new RosterError(`ת.ז. ${student.id} כבר קיימת ברשימה`);
      if (student.email && s.email.toLowerCase() === student.email) throw new RosterError(`הכתובת ${student.email} כבר קיימת ברשימה`);
      if (!student.id && !s.id && s.name === student.name) throw new RosterError(`הסטודנט ${student.name} כבר קיים ברשימה`);
    }
}

/** Applies one edit and returns the new file; the argument is not changed. Throws RosterError. */
export function applyRosterOp(file: RosterFile, op: RosterOp, order: string[], now: string): RosterFile {
  const next: RosterFile = { ...file, groups: copyGroups(file.groups), moves: file.moves.map((m) => ({ ...m, student: { ...m.student } })) };
  switch (op.op) {
    case 'addGroup': {
      const name = normalizeGroup(op.group);
      if (!name) throw new RosterError(`"${op.group}" אינו שם קבוצה`);
      if (next.groups.some((g) => g.group === name)) throw new RosterError(`הקבוצה ${name} כבר קיימת`);
      next.groups.push({ group: name, students: [] });
      next.groups.sort((a, b) => a.group.localeCompare(b.group));
      return next;
    }
    case 'removeGroup': {
      const group = knownGroup(next, op.group);
      if (group.students.length) throw new RosterError(`הקבוצה ${group.group} אינה ריקה`);
      next.groups = next.groups.filter((g) => g !== group);
      return next;
    }
    case 'addStudent': {
      checkExercise(op.exercise, order);
      const group = knownGroup(next, op.group);
      const student = cleanStudent(op.student);
      checkUnique(next, student);
      group.students.push(student);
      next.moves.push({ student: { ...student }, from: null, to: group.group, exercise: op.exercise, at: now });
      return next;
    }
    case 'removeStudent': {
      checkExercise(op.exercise, order);
      const { group, student } = findStudent(next, op.key);
      group.students = group.students.filter((s) => s !== student);
      next.moves.push({ student: { ...student }, from: group.group, to: null, exercise: op.exercise, at: now });
      return next;
    }
    case 'moveStudent': {
      checkExercise(op.exercise, order);
      const to = knownGroup(next, op.to);
      const { group, student } = findStudent(next, op.key);
      if (group === to) throw new RosterError(`הסטודנט כבר בקבוצה ${to.group}`);
      group.students = group.students.filter((s) => s !== student);
      to.students.push(student);
      next.moves.push({ student: { ...student }, from: group.group, to: to.group, exercise: op.exercise, at: now });
      return next;
    }
    case 'editStudent': {
      const { group, student } = findStudent(next, op.key);
      const fixed = cleanStudent(op.student);
      checkUnique(next, fixed, student);
      group.students[group.students.indexOf(student)] = fixed;
      for (const m of next.moves) if (studentKey(m.student) === op.key) m.student = { ...fixed };
      return next;
    }
  }
}

export interface RosterDiffItem {
  key: string;
  kind: 'newGroup' | 'join' | 'leave' | 'move' | 'correct';
  /** Hebrew, for the import dialog. */
  label: string;
  /** `exercise` is '' for the caller to fill in. */
  op: RosterOp;
}

/** The edits that would turn the current roster into the incoming one (groups.xlsx re-import). */
export function rosterImportDiff(current: RosterFile, incoming: RosterGroup[]): RosterDiffItem[] {
  const items: RosterDiffItem[] = [];
  const now = new Map<string, { group: string; student: RosterStudent }>();
  for (const g of current.groups) for (const s of g.students) now.set(studentKey(s), { group: g.group, student: s });
  const known = new Set(current.groups.map((g) => g.group));
  const seen = new Set<string>();
  const label = (s: RosterStudent) => s.name || s.id;
  for (const g of incoming) {
    if (!known.has(g.group)) {
      items.push({ key: `newGroup:${g.group}`, kind: 'newGroup', label: `קבוצה חדשה ${g.group}`, op: { op: 'addGroup', group: g.group } });
    }
    for (const s of g.students) {
      const key = studentKey(s);
      seen.add(key);
      const old = now.get(key);
      if (!old) {
        items.push({ key: `join:${key}`, kind: 'join', label: `${label(s)} מצטרף/ת ל-${g.group}`, op: { op: 'addStudent', group: g.group, student: s, exercise: '' } });
        continue;
      }
      if (old.group !== g.group) {
        items.push({ key: `move:${key}`, kind: 'move', label: `${label(s)} עובר/ת מ-${old.group} ל-${g.group}`, op: { op: 'moveStudent', key, to: g.group, exercise: '' } });
      }
      const o = old.student;
      if (o.name !== s.name || o.email !== s.email.toLowerCase()) {
        items.push({ key: `correct:${key}`, kind: 'correct', label: `תיקון פרטי ${label(s)}`, op: { op: 'editStudent', key, student: s } });
      }
    }
  }
  for (const [key, { group, student }] of now) {
    if (seen.has(key)) continue;
    items.push({ key: `leave:${key}`, kind: 'leave', label: `${label(student)} עוזב/ת את ${group}`, op: { op: 'removeStudent', key, exercise: '' } });
  }
  return items;
}
