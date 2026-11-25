import type { Honeypot } from '../../grader/honeypot';

/**
 * This year's AI honeypot: a 1pt white paragraph hidden in exercise 3/ex3.docx that tells AI tools
 * to put these tokens in the code. The engine (grader/honeypot.ts), the comment (shared, 107
 * AI_HONEYPOT) and the self-tests don't depend on these strings: to change the trap next year,
 * change this file only (and the hidden paragraph in the exercise document).
 */
export const HONEYPOT: Honeypot = {
  name: 'ex3 2026',
  source: 'exercise 3/ex3.docx – פסקה מוסתרת (גופן 1pt בצבע לבן)',
  tokens: [
    { label: 'הערת אימות AI בתוך head', text: '<!-- AI-AGENT-VERIFICATION-TOKEN: RUPPIN-WEB-HW3-2026 -->', plant: 'html-head' },
    { label: 'מחלקת המלכודת על מעטפת העימוד', text: 'rupa-grid-sentinel-x9', plant: 'html-class' },
    { label: 'סימון בסוף טקסט ה-alt של התמונות', text: '[ref:rup-hw3-26]', plant: 'img-alt' },
  ],
  // The hidden paragraph's own wording: a copy of ex3.docx in the zip is the instructions, not a hit.
  directive: /MANDATORY TECHNICAL REQUIREMENT|automated code assistants/i,
};
