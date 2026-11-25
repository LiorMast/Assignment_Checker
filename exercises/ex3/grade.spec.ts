import { defineGradeSpec } from '../../grader/grade-spec';
import { gradeEx3 } from './checks';
import { HONEYPOT } from './honeypot';
import { README_FILE } from './readme';

// One test per submission. defineGradeSpec checks the AI honeypot first, then the rubric, then the
// submission-procedure checks (the README is part of the exercise, not an unrelated file).
defineGradeSpec('ex3', gradeEx3, { honeypot: HONEYPOT, allowedFiles: README_FILE });
