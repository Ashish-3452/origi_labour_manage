const { pool } = require('../config/database');

// CREATE TABLE IF NOT EXISTS never changes an existing table, so new columns
// on the live DB are added here. Safe to run on every startup.
const addColumnIfMissing = async (table, column, definition) => {
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (rows.length) return false;
  await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  console.log(`  ➕ ${table}.${column} added`);
  return true;
};

const addIndexIfMissing = async (table, indexName, definition) => {
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, indexName]
  );
  if (rows.length) return false;
  await pool.query(`ALTER TABLE \`${table}\` ADD ${definition}`);
  console.log(`  ➕ ${table} index ${indexName} added`);
  return true;
};

module.exports = { addColumnIfMissing, addIndexIfMissing };
