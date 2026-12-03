import { defineComments, type CommentDef } from '../../../grader/comments';

/**
 * Exercise 4 comments table ("טבלת הערות"), version 1: the lotto game (Grid | Flex | Media query | JS).
 * Comments are numbered in the order below. Points follow last year's ex4 table where it had the
 * same comment with points (see CHANGELOG.md for the mapping), otherwise they are proposals to be
 * tuned in calibration. The AI honeypot is the shared comment 107 (grader/protocol-comments.ts).
 * Bonus comments have negative points (the grade can go above 100); they are given by hand.
 * Once grades are published with this version, freeze it and make v2.
 */
export const DEFS = {
  // ניתנות ידנית בלבד (לא נבדקות אוטומטית)
  AI_GENERATED: { text: 'העבודה נמצאה כנוצרת על ידי מחולל קוד ולא נכתבה על ידכם – העבודה נפסלת (ציון 0)', points: 100 },
  UNCLEAR_PAGE: { text: 'הדף לא ברור / לא קריא', points: 3 },
  MESSY_LAYOUT: { text: 'הדף לא מסודר: האלמנטים ממוקמים בחוסר פרופורציה וללא סדר', points: 5 },
  AESTHETICS: { text: '10% מציון התרגיל ניתן על הצגת התכנים בצורה ברורה, מסודרת ואסתטית', points: 3 },
  DUPLICATE_CODE: { text: 'יש בקוד שכפולים מיותרים – היה אפשר להשתמש בפונקציות ובמשתני עזר במקום לשכפל קוד', points: 2 },
  RESULTS_ABOVE_FORM: {
    text: 'סדר ההצגה בדף מבלבל: התוצאות מוצגות לפני טופס הלוטו – עדיף קודם את הטופס למילוי ומתחתיו את התוצאות',
    points: 2,
  },
  BONUS_FULL: { text: 'בונוס: אנימציות מעניינות ושונות לזכייה ולהפסד – כל הכבוד!', points: -5 },
  BONUS_PARTIAL: { text: 'בונוס חלקי על אנימציות לתוצאת ההגרלה', points: -3 },

  // לוח הלוטו והכפתורים
  BOARD_INCOMPLETE: {
    text: 'לא הצגתם את לוח הלוטו בצורה מלאה – נדרשים בחירה של 6 מספרים מתוך 1-37 ובחירה של מספר חזק אחד מתוך 1-7',
    points: 10,
  },
  BOARD_NOT_AT_LOAD: { text: 'כשהדף נפתח היה צריך להציג את לוח הלוטו מיד, ולא רק אחרי לחיצה על כפתור', points: 2 },
  STRONG_PRESELECTED: {
    text: 'המספר החזק מסומן מראש כשהדף נטען (ברירת מחדל) – היה צריך לחייב את המשתמש לבחור מספר חזק בעצמו',
    points: 2,
  },
  NO_END_BUTTON: { text: 'חסר כפתור "סיים הגרלות"', points: 5 },
  NO_AUTO_BUTTON: { text: 'חסר כפתור "מזל אוטומטי" שממלא את הטופס באופן אקראי', points: 5 },
  BUTTON_NAMES: { text: 'שמות הכפתורים אינם כנדרש: "בדיקת הגרלה", "סיים הגרלות" ו"מזל אוטומטי"', points: 1 },

  // בדיקת תקינות הטופס
  NO_VALIDATION: {
    text: 'לא בדקתם שהמשתמש בחר 6 מספרים ומספר חזק לפני ההגרלה – ההגרלה מתבצעת גם כשהטופס לא מולא, והיה צריך לתת חיווי מתאים',
    points: 10,
  },
  VALIDATION_PARTIAL: {
    text: 'בדיקת הטופס חלקית: במצב שבו הטופס לא מולא עד הסוף (למשל פחות מ-6 מספרים או ללא מספר חזק) ההגרלה בכל זאת מתבצעת',
    points: 3,
  },
  NO_COMPLETE_MESSAGE: { text: 'כשהטופס לא מולא עד הסוף לא הוצגה למשתמש הודעה שעליו להשלים אותו', points: 2 },
  MORE_THAN_SIX: { text: 'אפשר לבחור יותר מ-6 מספרים ולהגריל – היה צריך לאפשר בדיוק 6 מספרים או לתת חיווי', points: 2 },
  COUNTS_CLICKS: {
    text: 'הספירה של כמות המספרים בקוד לא נכונה: נספרות לחיצות ולא מספרים שונים (ביטול בחירה לא נלקח בחשבון)',
    points: 3,
  },
  TWO_STRONG: { text: 'אפשר לבחור יותר ממספר חזק אחד ולהגריל – יש לאפשר בחירה של מספר חזק אחד בלבד', points: 5 },
  DUPLICATES: { text: 'אפשר לבחור את אותו מספר פעמיים ולהגריל – יש למנוע בחירה כפולה של אותו מספר', points: 5 },
  OUT_OF_RANGE: {
    text: 'לא הגבלתם את המשתמש להזין רק מספרים בטווח 1-37 ומספר חזק בטווח 1-7 – מספר מחוץ לטווח מתקבל וההגרלה מתבצעת',
    points: 3,
  },
  CHARGED_ON_INVALID: { text: 'ירד כסף למשתמש גם כשהטופס לא תקין וההגרלה לא התבצעה', points: 2 },
  CLEARED_ON_INVALID: {
    text: 'הפקדים מתנקים גם כשהטופס לא מולא כראוי – הניקוי צריך להתבצע רק אחרי הגרלה תקינה',
    points: 2,
  },
  MESSAGES_WHILE_SELECTING: {
    text: 'הודעות על כמות המספרים קופצות כבר בזמן הבחירה ולא בלחיצה על "בדיקת הגרלה"',
    points: 2,
  },

  // ההגרלה והצגת התוצאות
  RESULTS_BEFORE_CHECK: { text: 'תוצאות ההגרלה מוצגות לפני שהמשתמש סיים לבחור ולחץ על "בדיקת הגרלה"', points: 5 },
  NO_RESULTS: {
    text: 'לא הצגתם את תוצאות ההגרלה על גבי הדף (המספרים שהוגרלו לצד המספרים שבחר המשתמש)',
    points: 8,
  },
  RESULTS_PARTIAL: {
    text: 'הצגת תוצאות ההגרלה חלקית: חסר המספר החזק שהוגרל או המספרים שבחר המשתמש, מוצג undefined, או שהתוצאות מוצגות רק בהודעה קופצת',
    points: 3,
  },
  NO_OUTCOME: { text: 'אין חיווי של הצלחה או כישלון לאחר בדיקת ההגרלה', points: 2 },
  NOT_CLEARED: { text: 'לא ניקיתם את הפקדים (החזרתם למצב ההתחלתי) לאחר ההגרלה', points: 8 },
  CLEAR_BY_BUTTON: {
    text: 'ניקוי הפקדים היה צריך להתבצע אוטומטית מיד לאחר ההגרלה ולא בלחיצה על כפתור אחר',
    points: 2,
  },
  TOO_MANY_ALERTS: {
    text: 'מעמיס על המשתמש ללחוץ OK על הודעות רבות (למשל הודעה לכל מספר שהוגרל) – אם התוצאות מוצגות בדף אין צורך בהודעות קופצות',
    points: 3,
  },
  CONSTANT_DRAW: { text: 'המספרים (6 + חזק) מוגרלים פעם אחת בטעינת הדף ונשארים קבועים לכל המשחק – יש להגריל בכל הגרלה מחדש', points: 6 },
  DRAW_RANGE: { text: 'טווח ההגרלה של המחשב שגוי (המספר החזק לא יכול להיות 7 / המספרים לא מגיעים ל-37, או מוגרל מספר מחוץ לטווח)', points: 3 },

  // הכסף והזכיות
  NO_MONEY_SHOWN: { text: 'לא הצגתם את הכסף שבידי המשתמש', points: 8 },
  MONEY_NOT_AT_START: { text: 'הסכום שבידי המשתמש (1000) היה צריך להיות מוצג כבר כשהדף נטען, לפני ההגרלה הראשונה', points: 2 },
  MONEY_NOT_UPDATED: { text: 'לא עדכנתם את הסכום של המשתמש אחרי כל הגרלה (עלות כרטיס 300)', points: 2 },
  PRIZE_WRONG: {
    text: 'חישוב הזכייה שגוי: 6 מספרים + חזק = 1000, 6 מספרים = 600, 4 מספרים + חזק = 400, וכל ניחוש אחר אינו מזכה',
    points: 3,
    perUnit: true,
    max: 8,
  },
  PRIZE_SET_NOT_ADDED: {
    text: 'במקרה של זכייה קבעתם את הסכום של המשתמש להיות סכום הפרס במקום להוסיף את הפרס לסכום שבידו',
    points: 2,
  },
  COST_ONLY_ON_LOSS: { text: 'אתם מורידים 300 רק בהפסד: בזכייה אתם רק מוסיפים את הפרס ולא מורידים את עלות הכרטיס', points: 2 },
  NO_MONEY_CHECK: { text: 'היה צריך לא לאפשר למשתמש להגריל כשאין לו מספיק כסף (פחות מ-300)', points: 3 },
  NO_OUT_OF_MONEY_MSG: { text: 'אין הודעה כאשר לא נשאר למשתמש מספיק כסף להגרלה נוספת', points: 2 },
  END_NOT_DISABLED: {
    text: 'אחרי לחיצה על "סיים הגרלות" אפשר עדיין להגריל – היה צריך להפוך את הפקדים ללא לחיצים או להסתיר אותם',
    points: 3,
  },
  END_NO_MESSAGE: { text: 'בלחיצה על "סיים הגרלות" לא הוצגה הודעה שהמשחק הסתיים עם הסכום הסופי של המשתמש', points: 2 },
  AUTO_INVALID: {
    text: 'כפתור "מזל אוטומטי" אינו ממלא את הטופס כנדרש: 6 מספרים שונים בטווח 1-37 ומספר חזק בטווח 1-7, באופן אקראי ובמקום הבחירות הקיימות',
    points: 3,
  },
  AUTO_STILL_ACTIVE: { text: 'כפתור "מזל אוטומטי" ממשיך לפעול אחרי שהמשחק הסתיים – היה צריך להשבית אותו', points: 2 },
  GAME_BROKEN: { text: 'משחק הלוטו לא עובד: בלחיצה על "בדיקת הגרלה" עם טופס מלא מתרחשת שגיאה ולא קורה דבר', points: 30 },
  JS_ERRORS: { text: 'יש שגיאות JavaScript בקונסול בזמן המשחק (למשל קריאה לפונקציה או לאלמנט שאינם קיימים)', points: 1 },

  // עימוד, רספונסיביות וקבצים
  TABLES_USED: { text: 'נעשה שימוש בטבלאות – בתרגיל זה אין להשתמש בטבלאות כלל', points: 5 },
  NOT_FLEX_GRID: { text: 'חלוקת האלמנטים בדף לא נעשתה בעזרת Grid / Flex בלבד (למשל float או ללא Grid / Flex כלל)', points: 6 },
  NO_MEDIA_QUERIES: {
    text: 'לא נעשה שימוש ב-Media query כדי שהדף יראה טוב בסמארטפון, בטאבלט ובדסקטופ',
    points: 6,
  },
  ONE_LAYOUT: {
    text: 'המשחק נראה אותו דבר בכל גדלי המסך – נדרשים לפחות שני סוגי תצוגה (למשל מחשב ומובייל)',
    points: 4,
  },
  HORIZONTAL_SCROLL: { text: 'במצב מובייל הטופס לא מוצג כראוי: נוצרת גלילה לצדדים לא נוחה למשתמש', points: 3 },
  CSS_NOT_EXTERNAL: { text: 'העיצוב לא נכתב בקובץ CSS חיצוני (external) המקושר לדף', points: 3 },
  JS_NOT_EXTERNAL: { text: 'קוד ה-JavaScript לא נכתב בקובץ JS חיצוני המקושר לדף', points: 3 },
  INLINE_STYLE: { text: 'שימוש ב-style inline בקוד ה-HTML', points: 1 },
  NO_SCREENSHOTS: { text: 'לא צורף קובץ zip עם צילומי מסך של הדף בכל אחד מהגדלים (סמארטפון, טאבלט ודסקטופ)', points: 3 },
  FEW_SCREENSHOTS: { text: 'צורפו פחות מ-3 צילומי מסך – נדרש צילום בכל אחד מהגדלים (סמארטפון, טאבלט ודסקטופ)', points: 1 },
} satisfies Record<string, CommentDef>;

export const C = defineComments(DEFS);
