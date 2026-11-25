import { openSite, test, type Site } from './fixtures';
import type { Grader } from './grader';
import { loadManifest } from './prepare';
import { checkHoneypot, type Honeypot } from './honeypot';
import { checkProtocol, flagPreviousExercise } from './protocol';

export interface GradeSpecOptions {
  /** The AI honeypot hidden in this exercise's instructions (exercises/<ex>/honeypot.ts); checked before the rubric. */
  honeypot?: Honeypot;
  /** Files the exercise asks for besides the site (e.g. README.docx), not "unrelated files". */
  allowedFiles?: RegExp;
}

/**
 * Generates one test per submission in the manifest (written by `npm run grade -- <exercise>`).
 * Every exercise's grade.spec.ts is just `defineGradeSpec('exN', gradeExN)`: after the exercise's
 * own rubric, the submission-procedure checks (grader/protocol.ts) run for every submission.
 * With `options.honeypot`, the AI-honeypot check (grader/honeypot.ts) runs before the rubric.
 */
export function defineGradeSpec(exercise: string, gradeExercise: (site: Site, g: Grader) => Promise<void>, options: GradeSpecOptions = {}) {
  for (const submission of loadManifest(exercise)) {
    test.describe(() => {
      test.use({ submission });
      const details = { annotation: { type: 'student', description: submission.id } };

      if (submission.error) {
        test(submission.id, details, async ({ g }) => {
          g.review(submission.error!, { fatal: true });
          g.complete();
        });
      } else if (submission.previousExercise) {
        // The group's previous exercise again: not handed in (grade 0), nothing else to check.
        test(submission.id, details, async ({ g }) => {
          flagPreviousExercise(g, submission);
          g.complete();
        });
      } else {
        test(submission.id, details, async ({ g, page }, info) => {
          for (const note of submission.notes ?? []) g.review(note);
          // First, from the files alone: a hit decides the grade, and a page that fails to open must not hide it.
          if (options.honeypot) await checkHoneypot(submission, g, options.honeypot);
          const site = await openSite(page, submission, info);
          try {
            await gradeExercise(site, g);
            await checkProtocol(site, g, { allowedFiles: options.allowedFiles });
          } finally {
            await site.close();
          }
          g.complete();
        });
      }
    });
  }
}
