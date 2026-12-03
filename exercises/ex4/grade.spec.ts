import { defineGradeSpec } from '../../grader/grade-spec';
import { gradeEx4 } from './checks';
import { HONEYPOT } from './honeypot';

// One test per submission. defineGradeSpec checks the AI honeypot first (any hit fails the
// submission), then the rubric (layout, then the game played in fresh loads), then the
// submission-procedure checks.
defineGradeSpec('ex4', gradeEx4, { honeypot: HONEYPOT });
