const { pool } = require('../config/database');
const { addColumnIfMissing, addIndexIfMissing } = require('../utils/migrate');

// Khoraki = food money given to a labour, usually ₹1000 a week. It is not
// tied to hajri; it is simply deducted at settlement.
// One row per labour per date: `week_start` holds the date given and
// `total_khoraki` the amount (old column names kept for the live table).
const DEFAULT_KHORAKI = Number(process.env.DEFAULT_KHORAKI) || 1000;
const MAX_KHORAKI = Number(process.env.MAX_KHORAKI_AMOUNT) || 10000;

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

class Khoraki {

  static async createTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS khoraki (
        id INT PRIMARY KEY AUTO_INCREMENT,
        labour_id INT NOT NULL,
        week_start DATE NOT NULL,
        week_end DATE NOT NULL,
        total_hajri DECIMAL(5,2) DEFAULT 0,
        khoraki_rate DECIMAL(10,2) DEFAULT 250,
        total_khoraki DECIMAL(10,2) DEFAULT 0,
        advance_deducted DECIMAL(10,2) DEFAULT 0,
        net_payable DECIMAL(10,2) DEFAULT 0,
        paid_date DATE,
        receipt_no VARCHAR(50),
        status ENUM('PENDING', 'PAID') DEFAULT 'PENDING',
        site_id INT NULL,
        given_by INT NULL,
        settlement_id INT NULL,
        remarks VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (labour_id) REFERENCES labour(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await addColumnIfMissing('khoraki', 'site_id', 'INT NULL');
    await addColumnIfMissing('khoraki', 'given_by', 'INT NULL');
    await addColumnIfMissing('khoraki', 'settlement_id', 'INT NULL');
    await addColumnIfMissing('khoraki', 'remarks', 'VARCHAR(255) NULL');

    // The old screen inserted a new row on every save. Keep the latest row
    // per labour per date, then stop duplicates for good.
    const [idx] = await pool.query(
      `SELECT 1 FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'khoraki' AND INDEX_NAME = 'uniq_labour_date'`
    );
    if (!idx.length) {
      const [del] = await pool.query(
        `DELETE k1 FROM khoraki k1
         JOIN khoraki k2 ON k1.labour_id = k2.labour_id AND k1.week_start = k2.week_start AND k1.id < k2.id`
      );
      if (del.affectedRows) console.log(`  🧹 khoraki: ${del.affectedRows} duplicate rows removed`);
      await addIndexIfMissing('khoraki', 'uniq_labour_date', 'UNIQUE KEY uniq_labour_date (labour_id, week_start)');
    }
    await addIndexIfMissing('khoraki', 'idx_khoraki_settlement', 'INDEX idx_khoraki_settlement (settlement_id)');
    console.log('  ✅ Khoraki table');
  }

  /**
   * Entry screen: active labour of the site plus anyone given khoraki at this
   * site on that date, with today's amount and when they last got khoraki.
   */
  static async getSheet(site_id, date) {
    const [rows] = await pool.query(
      `SELECT l.id AS labour_id, l.name, l.labour_code, l.is_active, lc.category_name,
              k.id AS khoraki_id, k.total_khoraki AS amount, k.settlement_id, k.remarks,
              (SELECT DATE_FORMAT(MAX(k2.week_start), '%Y-%m-%d') FROM khoraki k2
                WHERE k2.labour_id = l.id AND k2.week_start < ?) AS last_date,
              (SELECT k3.total_khoraki FROM khoraki k3
                WHERE k3.labour_id = l.id AND k3.week_start < ?
                ORDER BY k3.week_start DESC LIMIT 1) AS last_amount
       FROM labour l
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       LEFT JOIN khoraki k ON k.labour_id = l.id AND k.week_start = ?
       WHERE (l.is_active = TRUE AND l.site_id = ?) OR k.site_id = ?
       ORDER BY l.name ASC`,
      [date, date, date, site_id, site_id]
    );
    return rows;
  }

  /**
   * Saves khoraki for a site and date in one transaction.
   * entries: [{ labour_id, amount, remarks }]. Amount 0 removes the entry.
   * Entries already included in a settlement can't be changed.
   */
  static async saveBatch({ site_id, date, entries, given_by }) {
    if (!site_id) throw badRequest('Site chuniye');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw badRequest('Date sahi nahi hai');
    if (date > todayIST()) throw badRequest('Aage ki date ki khoraki nahi de sakte');
    if (!Array.isArray(entries) || !entries.length) throw badRequest('Kam se kam ek labour ka amount bharein');

    const sheet = await this.getSheet(site_id, date);
    const byId = new Map(sheet.map((r) => [r.labour_id, r]));

    // Validate everything before writing anything
    const rows = entries.map((e) => {
      const lab = byId.get(Number(e.labour_id));
      if (!lab) throw badRequest(`Labour is site par nahi hai (ID: ${e.labour_id})`);
      const amount = Math.round(Number(e.amount) * 100) / 100;
      if (!Number.isFinite(amount) || amount < 0) throw badRequest(`${lab.name}: amount sahi nahi hai`);
      if (amount > MAX_KHORAKI) throw badRequest(`${lab.name}: ek baar mein ₹${MAX_KHORAKI} se zyada khoraki nahi`);
      if (lab.settlement_id && Number(lab.amount) !== amount) {
        throw badRequest(`${lab.name} ki is din ki khoraki settlement mein ja chuki hai, ab badal nahi sakte`);
      }
      return { lab, amount, remarks: String(e.remarks || '').trim().slice(0, 255) || null };
    }).filter((r) => !r.lab.settlement_id);

    const conn = await pool.getConnection();
    let saved = 0;
    let removed = 0;
    try {
      await conn.beginTransaction();
      for (const { lab, amount, remarks } of rows) {
        if (amount === 0) {
          if (lab.khoraki_id) {
            await conn.query('DELETE FROM khoraki WHERE id = ? AND settlement_id IS NULL', [lab.khoraki_id]);
            removed++;
          }
          continue;
        }
        await conn.query(
          `INSERT INTO khoraki (labour_id, week_start, week_end, total_khoraki, net_payable,
             paid_date, status, site_id, given_by, remarks)
           VALUES (?, ?, ?, ?, ?, ?, 'PAID', ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             total_khoraki = VALUES(total_khoraki), net_payable = VALUES(net_payable),
             site_id = VALUES(site_id), given_by = VALUES(given_by), remarks = VALUES(remarks)`,
          [lab.labour_id, date, date, amount, amount, date, site_id, given_by, remarks]
        );
        saved++;
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const total = rows.reduce((s, r) => s + r.amount, 0);
    return { saved, removed, total: Math.round(total * 100) / 100 };
  }
}

Khoraki.DEFAULT_KHORAKI = DEFAULT_KHORAKI;
Khoraki.MAX_KHORAKI = MAX_KHORAKI;

module.exports = Khoraki;
