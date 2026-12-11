// First start on a new server: create the tables and load the sample data.
// Does nothing if the database is already set up.
const fs = require('fs');
const path = require('path');
const { pool } = require('../db');

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT to_regclass('public.customers') AS found");
    if (!rows[0].found) {
      for (const file of ['schema.sql', 'seed.sql', 'functions.sql']) {
        await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', file), 'utf8'));
      }
      console.log('Database created and sample data loaded');
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
