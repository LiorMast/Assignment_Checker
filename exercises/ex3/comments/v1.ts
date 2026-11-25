import { defineComments, type CommentDef } from '../../../grader/comments';

/**
 * Exercise 3 comments table ("טבלת הערות"), version 1.
 * Comments are numbered in the order below. Points follow last year's ex3 table where it had the
 * same comment with points (its 3, 68–79), otherwise exercises 1–2 or a proposal; see CHANGELOG.md.
 * The AI honeypot is the shared comment 107 (grader/protocol-comments.ts), so a new trap never
 * changes these numbers. Once grades are published with this version, freeze it and make v2.
 */
export const DEFS = {
  // פסילה – ניתנות ידנית בלבד (לא נבדקות אוטומטית)
  AI_GENERATED: { text: 'העבודה נמצאה כנוצרת על ידי מחולל קוד / מחולל אתרים ולא נכתבה על ידכם – העבודה נפסלת (ציון 0)', points: 100 },
  OFF_TOPIC: {
    text: 'נושא האתר אינו קשור לחברי הקבוצה ואינו מייצג אתכם, ולא אושר מראש – התרגיל לא נבדק (ציון 0)',
    points: 100,
  },
  GENERIC_IMAGES: {
    text: 'האתר עושה שימוש בתמונות גנריות שאינן של חברי הקבוצה – יש להציג תמונות ותוכן מקוריים שלכם',
    points: 5,
  },

  // דפי האתר
  NO_GALLERY: { text: 'חסר דף גלריה (דף HTML נפרד עם אוסף תמונות)', points: 7 },
  NO_CONTACT: { text: 'חסר דף צור קשר (דף HTML נפרד עם טופס יצירת קשר)', points: 7 },
  FEW_OPTIONAL_PAGES: {
    text: 'חסרים דפים אופציונליים – נדרשים בדיוק שני דפים נוספים (בלוג, תיק עבודות, שירותים, המלצות, קורות חיים, תחביבים או רעיון משלכם)',
    points: 5,
    perUnit: true,
    max: 10,
  },
  THIN_PAGE: {
    text: 'דף דל בתוכן (מעט טקסט או רק קישורים) – הדפים צריכים להיות מעניינים מבחינת בחירת האלמנטים והתוכן',
    points: 2,
  },
  NO_TEAM_INFO: { text: 'באתר אין מידע על חברי הקבוצה – האתר צריך להציג את כל חברי הקבוצה', points: 6 },
  TEAM_PARTIAL: { text: 'לא כל חברי הקבוצה מוצגים באתר (לא נמצא השם של חלק מהם) – לא ירדו נקודות', points: 0 },
  NAV_INCOMPLETE: {
    text: 'הניווט אינו נוח: לא מכל דף אפשר להגיע לכל דפי האתר – רצוי תפריט אחיד בכל הדפים עם קישור לכל הדפים',
    points: 3,
  },
  BROKEN_LINKS: {
    text: 'יש קישורים לדפים שאינם קיימים או לנתיב מקומי במחשב שלכם (file:/// או C:\\) – בשרת הקישורים לא עובדים',
    points: 3,
  },
  ORPHAN_PAGES: { text: 'בהגשה יש דפי HTML שאין אליהם קישור מאף דף באתר (לא ירדו נקודות)', points: 0 },

  // דף הגלריה
  GALLERY_FEW_IMAGES: { text: 'בדף הגלריה ארבע תמונות או פחות – נדרשות יותר מ-4 תמונות', points: 1, perUnit: true, max: 4 },
  GALLERY_NO_CAPTIONS: { text: 'לתמונות בגלריה חסרות כתוביות (למשל figure עם figcaption)', points: 2 },
  GALLERY_UNEVEN: { text: 'התמונות בגלריה אינן מיושרות לגודל אחיד – באותה שורה יש תמונות בגדלים שונים מאוד', points: 1 },

  // דף צור קשר
  CONTACT_NO_FORM: { text: 'בדף צור קשר אין טופס יצירת קשר (form עם שדות קלט)', points: 5 },
  FORM_INCOMPLETE: {
    text: 'הטופס אינו שלם: שדות ללא תווית (label), שדה אימייל שאינו type="email", או חסר כפתור שליחה',
    points: 1,
  },
  CONTACT_PER_MEMBER: {
    text: 'בדף צור קשר לא מוצג אמצעי פנייה נפרד לכל אחד מחברי הקבוצה (אימייל / טלפון)',
    points: 3,
  },

  // קבצים, README וספריות
  MAIN_FILE_NAME: {
    text: 'קובץ דף הבית אינו נקרא index.html כנדרש – לכן הלינק לתיקייה בשרת אינו מציג את האתר',
    points: 2,
  },
  NO_README: { text: 'אין קובץ README.docx בהגשה', points: 8 },
  README_FORMAT: { text: 'קובץ ה-README הוגש בפורמט אחר – נדרש קובץ וורד README.docx', points: 1 },
  NO_TEMPLATE_LINK: { text: 'בקובץ ה-README אין קישור לטמפלייט שהורדתם', points: 6 },
  README_INCOMPLETE: {
    text: 'בקובץ ה-README חסרים חלקים: תיאור הפרויקט, סקירת דפים, טכנולוגיות בשימוש ותכונות נוספות שיושמו',
    points: 1,
    perUnit: true,
    max: 3,
  },
  FILE_STRUCTURE: { text: 'מבנה הקבצים לא מסודר – התמונות צריכות להיות בתיקייה ייעודית (למשל images)', points: 2 },
  PAGES_NOT_IN_FOLDER: {
    text: 'כל דפי ה-HTML נמצאים בתיקייה הראשית – נדרש מבנה קבצים מסודר, למשל הדפים (מלבד index.html) בתיקייה ייעודית',
    points: 1,
  },
  FILE_NAMES: {
    text: 'שמות הקבצים חסרי משמעות (למשל page1.html, IMG_1234.jpg, WhatsApp Image...) – יש לתת לקבצים שמות עם משמעות',
    points: 1,
  },
  EXTERNAL_LIBRARY: {
    text: 'נעשה שימוש בספרייה חיצונית (למשל Bootstrap) – האתר צריך להיבנות ב-HTML ו-CSS בלבד ללא ספריות',
    points: 5,
  },
  HEAVY_IMAGES: {
    text: 'יש תמונות כבדות מאוד – יש להקטין אותן כדי שזמן הטעינה ומשקל הדף יהיו קטנים יותר',
    points: 2,
  },

  // HTML
  HTML_ERRORS_FEW: { text: 'קוד HTML לא תקני: מעט שגיאות (למשל תגית שלא נסגרה, id כפול, אלמנט במקום אסור)', points: 1 },
  HTML_ERRORS_MANY: { text: 'קוד HTML לא תקני: שגיאות רבות (תגיות שלא נסגרו, קינון שגוי, id כפול וכו\')', points: 3 },
  SKELETON: { text: 'חסרים רכיבים בשלד הדף (DOCTYPE / meta charset / title) בחלק מהדפים', points: 1 },
  NO_VIEWPORT: {
    text: 'חסרה התגית <meta name="viewport" content="width=device-width, initial-scale=1"> – בלעדיה הדף לא מותאם לטלפון',
    points: 2,
  },
  NO_SEMANTIC: { text: 'לא נעשה שימוש באלמנטים סמנטיים של HTML5 (header, nav, main, footer, section...)', points: 2 },
  SPACING_WITH_BR: {
    text: 'ריווח נעשה בעזרת ריבוי תגיות <br> או &nbsp; – את המרווח יש להגדיר ב-CSS (margin / padding)',
    points: 1,
  },
  UNNEEDED_TAGS: { text: 'נדרש קוד HTML מינימלי: יש תגיות מיותרות (אלמנטים ריקים או עטיפות ללא תפקיד)', points: 1 },
  IMG_NO_ALT: { text: 'לחלק מהתמונות חסרה התכונה alt', points: 1 },
  INLINE_FEW: { text: 'יש מעט עיצובים שנכתבו כ-style inline (נדרש שלא להשתמש ב-inline)', points: 1 },
  INLINE_MANY: { text: 'הוגדרו עיצובים רבים כ-style inline – העיצוב צריך להיות בקובץ CSS', points: 3 },
  NO_RTL: {
    text: 'האתר בעברית אך מוצג משמאל לימין – יש להגדיר dir="rtl" כדי שהעימוד והכיתוב יותאמו לעברית',
    points: 5,
  },
  MIXED_LANGUAGE: {
    text: 'אין אחידות בשפת האתר: חלק מהדפים בעברית וחלק באנגלית – השפה צריכה להיות אחידה בכל הדפים',
    points: 2,
  },
  NO_LANG: { text: 'לא הוגדרה שפת הדף (lang בתגית html) – לא ירדו נקודות', points: 0 },
  PATH_BACKSLASH: { text: 'בנתיב לקובץ נכתב \\ במקום / – יש להשתמש תמיד ב-/ בנתיבים באתר', points: 0 },
  PATH_CASE: {
    text: 'נתיב לקובץ נכתב באותיות גדולות/קטנות שונות משם הקובץ – עובד בשרת הקורס (Windows), אך ייכשל בשרתים שמבחינים ביניהן (Linux)',
    points: 0,
  },
  NO_HTML_COMMENTS: { text: 'אין הערות בקוד ה-HTML – הקוד חייב להיות עם הערות', points: 1 },

  // CSS
  NO_EXTERNAL_CSS: { text: 'בחלק מהדפים העיצוב לא נכתב בקובץ CSS חיצוני (external) המקושר לדף', points: 3 },
  CSS_LINK_BROKEN: {
    text: 'הקישור לקובץ ה-CSS שגוי והעיצוב לא נטען (למשל נתיב מקומי במחשב שלכם) – הדף נבדק לאחר תיקון הקישור',
    points: 2,
  },
  NO_FLEX_GRID: { text: 'עימוד הדף (layout) לא נבנה בעזרת CSS Grid או Flexbox כנדרש', points: 10 },
  FLEX_GRID_PARTIAL: {
    text: 'בחלק מהדפים העימוד לא נבנה בעזרת CSS Grid או Flexbox (כל האלמנטים זה מתחת לזה)',
    points: 3,
  },
  FEW_COLORS: { text: 'נבחרו פחות מ-3 צבעים לאתר – נדרשת בחירת צבעים (לא פחות מ-3)', points: 2 },
  TOO_MANY_COLORS: { text: 'שימוש ביותר מדי צבעים – נדרשת בחירת צבעים נעימה ומצומצמת', points: 1 },
  LOW_CONTRAST: { text: 'יש טקסט שקשה לקרוא בגלל ניגודיות נמוכה בין צבע הטקסט לצבע הרקע', points: 2 },
  NO_FONT: { text: 'לא נבחר גופן לאתר (הגופן הוא ברירת המחדל של הדפדפן)', points: 1 },
  INCONSISTENT_FONT: { text: 'הגופן אינו עקבי באתר – נדרש פונט אחיד לכל האתר', points: 2 },
  NO_HOVER: { text: 'אין אפקט hover מעל אלמנטים אינטראקטיביים (קישורים / כפתורים)', points: 3 },
  HOVER_PARTIAL: { text: 'אפקט hover קיים רק בחלק מהאלמנטים האינטראקטיביים (למשל לקישורים אך לא לכפתורים)', points: 1 },
  UNUSED_CSS: {
    text: 'יש ב-CSS כללים מיותרים שאינם חלים על אף אלמנט באתר (למשל מחלקה שלא קיימת בדפים)',
    points: 1,
  },
  CSS_NOT_EFFICIENT: {
    text: 'ה-CSS אינו מאורגן ויעיל: אותו סלקטור מוגדר שוב ושוב, הגדרות זהות שלא אוחדו, !important רבים או עיצוב בתוך הדפים',
    points: 1,
  },
  MEANINGLESS_CLASSES: { text: 'שמות מחלקות (class) חסרי משמעות (למשל a, b1, div2) – יש לתת שמות משמעותיים', points: 1 },
  NO_CSS_COMMENTS: { text: 'אין הערות בקוד ה-CSS – הקוד חייב להיות עם הערות', points: 2 },
  FEW_CSS_COMMENTS: { text: 'אין מספיק הערות בקוד ה-CSS', points: 1 },
  GIBBERISH: {
    text: 'בקוד או בדף יש טקסט בג\'יבריש (בעיית קידוד) – יש לשמור את הקבצים בקידוד UTF-8, או לכתוב את ההערות באנגלית',
    points: 1,
  },
  BAD_INDENT: { text: 'הקוד אינו עם אינדנטציה מסודרת', points: 2 },

  // עיצוב רספונסיבי
  NO_MEDIA_QUERIES: { text: 'לא נעשה שימוש ב-media queries כדי להתאים את האתר לגדלי מסך שונים', points: 4 },
  HORIZONTAL_SCROLL: {
    text: 'קיימת גלילה אופקית: הדף רחב מהמסך והאלמנטים אינם מותאמים לגודל המסך',
    points: 5,
  },
  MOBILE_NOT_ADAPTED: {
    text: 'במצב מובייל העימוד אינו רספונסיבי: התוכן נשאר בכמה עמודות צרות זו לצד זו והקריאות נפגעת',
    points: 7,
  },
  NAV_HIDDEN_MOBILE: {
    text: 'במצב מובייל התפריט מוסתר ואין דרך לפתוח אותו – אי אפשר לנווט בין הדפים בטלפון',
    points: 3,
  },
  SMALL_TEXT: { text: 'הטקסט קטן מדי ואינו קריא (למשל במצב מובייל) – הטקסט חייב להיות קריא בכל גדלי המסך', points: 3 },
  TEXT_HIDDEN: { text: 'יש טקסט שמוסתר על ידי אלמנטים אחרים (למשל תפריט או כותרת שעולים על התוכן)', points: 2 },
  CONTENT_OVERFLOW: { text: 'יש טקסט שגולש החוצה מגבולות האלמנט שלו (מחוץ לצבע הרקע / המסגרת)', points: 1 },
  IMG_NOT_RESPONSIVE: {
    text: 'התמונות אינן רספונסיביות – במסך צר הן רחבות מהמקום שלהן (למשל חסר max-width: 100%)',
    points: 2,
  },

  // תמונות
  IMG_BROKEN_ONE: { text: 'אחת התמונות לא מוצגת (נתיב שגוי או קובץ חסר)', points: 1 },
  IMG_BROKEN_MANY: { text: 'מספר תמונות לא מוצגות (נתיבים שגויים או קבצים חסרים)', points: 3 },
  IMG_STRETCHED: {
    text: 'יש תמונות מעוותות (יחס הרוחב-גובה שונה מהתמונה המקורית) – יש לשמור על היחס, למשל object-fit: cover',
    points: 2,
  },

  // תוספות
  NO_EXTRAS: {
    text: 'לא הוספתם תוספות מעבר לדרישות הבסיס (למשל אנימציות CSS, מעברים, החלפת ערכת צבעים) – hover ורספונסיביות הם חלק מדרישות הבסיס',
    points: 3,
  },
} satisfies Record<string, CommentDef>;

export const C = defineComments(DEFS);
