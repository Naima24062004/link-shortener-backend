const { Pool } = require('pg');

const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'linkshortener',
  password: 'postgresql123', // <-- put your real postgres password here
  port: 5432,
});

module.exports = pool;