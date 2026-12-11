const { Pool, types } = require('pg');

// DATE columns stay plain 'YYYY-MM-DD' strings (no time-zone shifts); COUNT/SUM become numbers.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => Number(v));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://retail@127.0.0.1:5433/online_retail',
});

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
};
