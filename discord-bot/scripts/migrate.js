// Brings database.sqlite up to date WITHOUT starting the bot (adds missing columns, creates new tables).
// The bot does the same automatically at start-up; this is for running worker.js on its own.
require('dotenv').config({ quiet: true });
const path = require('path');
const { createDb } = require('../panel/db');

(async () => {
  const db = createDb({ storage: path.join(__dirname, '..', 'database.sqlite') });
  const { addedColumns } = await db.init();
  console.log(addedColumns.length ? `Added columns: ${addedColumns.join(', ')}` : 'Database is already up to date.');
  process.exit(0);
})().catch((err) => { console.error('Migration failed:', err.message); process.exit(1); });
