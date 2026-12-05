import ExcelJS from 'exceljs';
import path from 'node:path';
import { writeFileAtomic } from './files';
import { findTab, sheetsClient, SheetsError } from './google-sheets';
import { ROOT } from './paths';
import { loadSettings, spreadsheetIdOf } from './settings';

const USAGE = `Usage: npm run last-year -- <exercise>

  Saves last year's grades of the exercise (the "ציוני מטלה N" tab of the spreadsheet set as
  "ציוני השנה שעברה" in the control panel's settings) as "exercise N/last_year_grades_exN.xlsx",
  for writing and calibrating the exercise's grader. Uses the service account (google-service-account.json).`;

async function main(): Promise<number> {
  const [key] = process.argv.slice(2);
  const number = /^ex(\d+)[a-z]?$/.exec(key ?? '')?.[1];
  if (!number) {
    console.error(USAGE);
    return 1;
  }
  const id = spreadsheetIdOf(loadSettings().lastYearSheet);
  if (!id) {
    console.error("No link to last year's grades: set it in the control panel's settings (ציוני השנה שעברה).");
    return 1;
  }
  const sheets = sheetsClient();
  if (!sheets) {
    console.error('No Google service account key: put google-service-account.json in the project folder (see the settings page).');
    return 1;
  }
  const { title, tabs } = await sheets.spreadsheet(id);
  const tab = findTab(tabs, `ציוני מטלה ${number}`);
  if (!tab) {
    console.error(`"${title}" has no tab "ציוני מטלה ${number}". Its tabs: ${tabs.map((t) => t.title.trim()).join(', ')}`);
    return 1;
  }
  const grid = await sheets.readTab(id, tab.title, 'A1:Z');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(tab.title.trim(), { views: [{ rightToLeft: true }] });
  for (const row of grid) sheet.addRow(row.map((v) => v ?? null));
  const file = path.join(ROOT, `exercise ${number}`, `last_year_grades_${key}.xlsx`);
  writeFileAtomic(file, (await workbook.xlsx.writeBuffer()) as unknown as Uint8Array);
  console.log(`${path.relative(process.cwd(), file)}: ${grid.length} rows from "${title}" / ${tab.title.trim()}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof SheetsError ? `Google Sheets: ${error.message}` : error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
