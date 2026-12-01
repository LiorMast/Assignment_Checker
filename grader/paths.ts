import path from 'node:path';

/** Project root (the folder that holds package.json). */
export const ROOT = path.resolve(__dirname, '..');

/** Where the data folders live: the project root, or GRADER_DATA_ROOT (tests run against a temp copy). Code and exercises/ stay at ROOT. */
export const DATA_ROOT = process.env.GRADER_DATA_ROOT ? path.resolve(process.env.GRADER_DATA_ROOT) : ROOT;

/** Input: one zip or folder per student, named with the student's ID. */
export const submissionsDir = (exercise: string) => path.join(DATA_ROOT, 'submissions', exercise);

/** Extracted copies of the submissions, rebuilt on every run. */
export const workDir = (exercise: string) => path.join(DATA_ROOT, '.work', exercise);

export const manifestPath = (exercise: string) => path.join(workDir(exercise), 'manifest.json');

/** Output: grades.xlsx, results.json, feedback/, screenshots/, summary.html. */
export const resultsDir = (exercise: string) => path.join(DATA_ROOT, 'results', exercise);

/** Written by `npm run fetch`: each group's mail details, read by `prepare` (dot file, so it isn't a submission). */
export const groupsFile = (exercise: string) => path.join(submissionsDir(exercise), '.groups.json');

/** Added by hand: manual-submissions/<exercise>/cgroupNN/<one zip>; replaces the group's mailed zip. */
export const manualDir = (exercise: string) => path.join(DATA_ROOT, 'manual-submissions', exercise);

/** Saved from grades-viewer.html: the grader's hand edits, applied whenever the reports are written (grader/edits.ts). */
export const editsFile = (exercise: string) => path.join(manualDir(exercise), 'grade-edits.json');

/** Written by `npm run fetch`: each group's zip extracted, for looking at the files by hand. */
export const unzippedDir = (exercise: string) => path.join(DATA_ROOT, 'unzipped', exercise);
