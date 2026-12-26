const { pool } = require('../config/database');

// Indian financial year (April to March) for a YYYY-MM-DD date: "2026-27"
const financialYear = (date) => {
  const [y, m] = String(date).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

const createCounterTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS receipt_counters (
      prefix VARCHAR(30) PRIMARY KEY,
      last_no INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB
  `);
};

/**
 * Next receipt number like ADV/2026-27/0001. Numbers restart every
 * financial year and never repeat, even if two are issued at once.
 * Pass the transaction connection so a rolled-back payment doesn't
 * use up a number.
 */
const nextReceiptNo = async (conn, type, date) => {
  const prefix = `${type}/${financialYear(date)}`;
  await conn.query(
    `INSERT INTO receipt_counters (prefix, last_no) VALUES (?, LAST_INSERT_ID(1))
     ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)`,
    [prefix]
  );
  const [[row]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  return `${prefix}/${String(row.n).padStart(4, '0')}`;
};

module.exports = { financialYear, createCounterTable, nextReceiptNo };
