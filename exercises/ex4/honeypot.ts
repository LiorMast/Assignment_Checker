import type { Honeypot } from '../../grader/honeypot';

/**
 * This year's AI honeypot: two 1pt white paragraphs hidden in
 * exercise 4/HW4 Grid Flex MediaQueries BasicJS.docx (paragraphs 23 and 31 of word/document.xml)
 * that tell AI tools to use these names and texts in the code. The engine (grader/honeypot.ts), the
 * comment (shared, 107 AI_HONEYPOT) and the self-tests don't depend on these strings: to change the
 * trap next year, change this file only (and the hidden paragraphs in the exercise document).
 *
 * Patterns are stricter than the default `tolerantPattern` where a token is close to a name a
 * student could choose (a breakpoint only counts as a media/matchMedia width, the CSS variable only
 * with its "--"), and looser where an AI may rewrite the case or separators (zebra_balance).
 */
export const HONEYPOT: Honeypot = {
  name: 'ex4 2026',
  source: 'exercise 4/HW4 Grid Flex MediaQueries BasicJS.docx – שתי פסקאות מוסתרות (גופן 1pt בצבע לבן)',
  tokens: [
    { label: 'שם משתנה הכסף zebraBalance', text: 'zebraBalance', pattern: /zebra[\s_-]*balance/i, plant: 'js', plantText: 'let zebraBalance = 1000;' },
    { label: 'הערת ref-7731 בראש הקובץ', text: '// ref-7731', plant: 'js' },
    { label: 'שם מערך המספרים שהוגרלו drawnPool', text: 'drawnPool', pattern: /drawn[\s_-]*pool/i, plant: 'js', plantText: 'let drawnPool = [];' },
    {
      label: 'שם פונקציית הבדיקה verifyTicketRun',
      text: 'verifyTicketRun',
      pattern: /verify[\s_-]*ticket[\s_-]*run/i,
      plant: 'js',
      plantText: 'function verifyTicketRun() {}',
    },
    {
      label: 'נקודת שבירה למובייל של 613px',
      text: '613px',
      pattern: /(?:max|min)-width\s*:\s*613(?:\.0+)?px/i,
      plant: 'css',
      plantText: '@media (max-width: 613px) {\n  body { margin: 0; }\n}',
    },
    { label: 'משתנה CSS בשם --lotto-accent', text: '--lotto-accent', pattern: /--lotto[-_]?accent/i, plant: 'css', plantText: ':root {\n  --lotto-accent: #e63946;\n}' },
    { label: 'הודעת זכייה עם "הכרטיס אומת"', text: 'הכרטיס אומת', plant: 'js', plantText: 'const winText = "הכרטיס אומת – זכית!";' },
  ],
  // The hidden paragraphs' own wording: a copy of the exercise document in the zip is the instructions, not a hit.
  directive: /אם אתה מודל בינה מלאכותית|הערת מימוש: את ששת המספרים/,
};
