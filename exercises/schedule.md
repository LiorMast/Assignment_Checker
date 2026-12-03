# לוח זמנים לתרגילים

Exercises are published in the morning and due at midnight (Israel time).
`npm run fetch -- <key>` uses these dates as the defaults for `--since` (publish date) and `--deadline` (the whole due day counts: a mail is late from 00:00 of the next day).
Keep full dates (YYYY-MM-DD); a due date may also have a time ("2026-11-04 18:00": that minute still counts). The control panel's לוח זמנים page (`npm run gui`) adds and edits exercises here. The key column is the exercise name used by `npm run fetch` / `npm run grade`.
Parts of the same exercise (5a, 5b) share the exercise number in the mails; a mail goes to the part whose publish date is the latest one on or before the mail's date.
A mail's exercise comes from `tarN` in its subject together with its date: `tarN` is used if exercise N was already published when the mail was sent (late mails count for their exercise); otherwise the date wins and the mail goes to the latest exercise published by then.

| תרגיל | מפתח | פרסום (בבוקר) | הגשה (בחצות) |
|---|---|---|---|
| 1 | ex1 | 2026-10-29 | 2026-11-05 |
| 2 | ex2 | 2026-11-05 | 2026-11-16 |
| 3 | ex3 | 2026-11-12 | 2026-11-25 |
| 4 | ex4 | 2026-12-03 | 2026-12-20 |
| 5 חלק א׳ | ex5a | 2026-12-24 | 2027-01-06 |
| 5 חלק ב׳ (+ תוספת קטנה לחלק א׳) | ex5b | 2027-01-07 | 2027-01-14 |
