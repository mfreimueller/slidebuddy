import { getDb } from '../db/connection.js';
import { checkDeckHtml, formatHtmlReport } from '../lib/decks/check_html.js';

// Read-only: runs no migrations and writes nothing. Safe to run on the server before deploying a new version.
const db = getDb();
let code = 0;
try {
  console.log(formatHtmlReport(await checkDeckHtml(db)));
} catch (e) {
  console.error((e as Error).message);
  code = 1;
} finally {
  await db.close();
}
process.exit(code);
