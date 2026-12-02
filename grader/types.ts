import type { GroupSource } from './mail-parse';

/** One student's submission after `prepare` (stored in .work/<exercise>/manifest.json). */
export interface Submission {
  /** Student ID taken from the file/folder name (or a cleaned-up name when there is none). */
  id: string;
  /** Original file or folder name under submissions/<exercise>/. */
  source: string;
  /** Added by hand in manual-submissions/<exercise>/: the grader chose this zip deliberately. */
  manual?: boolean;
  /** Absolute path of the extracted submission; served as the web root. */
  rootDir?: string;
  /** Entry HTML file, relative to rootDir, with forward slashes. */
  entry?: string;
  /** Set when the submission cannot be graded automatically (shown to the grader). */
  error?: string;
  /** Group name (e.g. cgroup12) when the submission came from `npm run fetch`. */
  group?: string;
  /** Student IDs of the group, taken from the submission mail. */
  students?: string[];
  /** The students' names from the roster (groups.xlsx), in the order of `students`; for checks that look for the team in the site. */
  studentNames?: string[];
  /** Their emails from the roster (lower case): the local parts help find names written in another language. */
  studentEmails?: string[];
  /** The group's submission mail (from npm run fetch), graded by the procedure checks. */
  mail?: SubmissionMail;
  /** Doubts found while preparing (e.g. the zip names hold another group's IDs); manual-review reasons. */
  notes?: string[];
  /** The group handed in its submission of this exercise (e.g. ex1) again: the same HTML/CSS files. Graded as not handed in. */
  previousExercise?: string;
}

export interface SubmissionMail {
  /** Undefined for a submission that came without a mail (manual-submissions/<ex>/cgroupNN/links.txt). */
  subject?: string;
  viewUrl?: string;
  zipUrl?: string;
  /** The exercise number the mail was assigned to. */
  exercise: number;
}

/** A comment from the exercise's comments table that applies to a student. */
export interface Flag {
  key: string;
  no: number;
  text: string;
  /** Points actually deducted (0 = note only). */
  points: number;
  /** What exactly was found, e.g. which box or which file. */
  detail?: string;
}

export interface StudentResult {
  id: string;
  source?: string;
  /** false = could not be graded automatically; the grade is left empty. */
  graded: boolean;
  flags: Flag[];
  /** Reasons for the grader to look at this submission. Never deducted. */
  review: string[];
  /** Screenshot file name under results/<exercise>/screenshots/. */
  screenshot?: string;
  /** Group submissions: graded once, written to grades.xlsx once per student ID. */
  group?: string;
  students?: string[];
  /** A grade the grader typed by hand (grade-edits.json); replaces 100 minus the deductions. */
  manualGrade?: number;
  /** The grader changed this result by hand (grade-edits.json). */
  edited?: boolean;
  /** The grader marked this submission as checked (grade-edits.json). */
  checked?: boolean;
  /** The view link from the submission mail (or links.txt), shown in the GUI's grades tab. */
  viewUrl?: string;
}

/** One group's submission as collected by `npm run fetch` (submissions/<exercise>/.groups.json). */
export interface GroupRecord {
  group: string;
  /** How the mail's group was decided (`assignGroup`): link folder, sender, IDs, subject, or by hand. */
  assignedBy?: GroupSource;
  /** Sources that pointed to another group (Hebrew, for the grader). */
  assignNotes?: string[];
  /** The exercise number the mail was assigned to (title tarN + date). */
  exercise: number;
  /** The group's students from the roster (groups.xlsx); without a roster, the IDs in the subject (or body). */
  students: string[];
  /** ISO date of the mail that was used (the latest one from this group). */
  submittedAt: string;
  subject: string;
  from: string;
  viewUrl?: string;
  zipUrl?: string;
  /** Where cgroupNN.zip came from; null when no zip could be saved. */
  zipSource: 'link' | 'attachment' | 'previous' | null;
  /** Why the zip could not be downloaded from the link (or at all). */
  error?: string;
  late?: boolean;
  /** Deviations from the submission procedure (Hebrew, for the report). */
  violations: string[];
  /** Earlier mails from the same group, which were not used. */
  earlier: { date: string; subject: string; zipUrl?: string }[];
}
