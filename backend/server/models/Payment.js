const { pool } = require('../config/database');
const { addColumnIfMissing } = require('../utils/migrate');
const { createCounterTable, nextReceiptNo } = require('../utils/receiptNo');

const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER'];
const MAX_ADVANCE = Number(process.env.MAX_ADVANCE_AMOUNT) || 50000;

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const ADVANCE_SELECT = `
  SELECT p.id, p.labour_id, p.total_amount AS amount, p.payment_mode, p.transaction_ref,
         p.receipt_no, p.status, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date,
         p.purpose, p.remarks, p.site_id, p.created_at, p.cancel_reason, p.cancelled_at, p.settlement_id,
         l.name, l.labour_code, l.mobile, l.aadhar_last4,
         lc.category_name, s.site_name, s.location AS site_location,
         u.name AS given_by_name, cu.name AS cancelled_by_name
  FROM payments p
  JOIN labour l ON p.labour_id = l.id
  LEFT JOIN labour_categories lc ON l.category_id = lc.id
  LEFT JOIN sites s ON p.site_id = s.id
  LEFT JOIN users u ON p.created_by = u.id
  LEFT JOIN users cu ON p.cancelled_by = cu.id
`;

class Payment {

  static async createTable() {
    const query = `
      CREATE TABLE IF NOT EXISTS payments (
        id INT PRIMARY KEY AUTO_INCREMENT,
        labour_id INT NOT NULL,
        payment_type ENUM('ADVANCE', 'KHORAKI', 'SETTLEMENT', 'SALARY') NOT NULL,
        total_amount DECIMAL(10,2) NOT NULL,
        advance_deducted DECIMAL(10,2) DEFAULT 0,
        net_paid DECIMAL(10,2) NOT NULL,
        payment_mode ENUM('CASH', 'UPI', 'BANK_TRANSFER') DEFAULT 'CASH',
        transaction_ref VARCHAR(100),
        receipt_no VARCHAR(50) UNIQUE,
        status ENUM('PENDING', 'PAID', 'CANCELLED') DEFAULT 'PAID',
        payment_date DATE NOT NULL,
        period_start DATE,
        period_end DATE,
        purpose VARCHAR(255),
        site_id INT NULL,
        remarks TEXT,
        created_by INT,
        cancel_reason VARCHAR(255),
        cancelled_by INT NULL,
        cancelled_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_labour (labour_id),
        INDEX idx_date (payment_date),
        INDEX idx_type (payment_type),
        FOREIGN KEY (labour_id) REFERENCES labour(id),
        FOREIGN KEY (created_by) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    try {
      await pool.query(query);
      await addColumnIfMissing('payments', 'purpose', 'VARCHAR(255) NULL');
      await addColumnIfMissing('payments', 'site_id', 'INT NULL');
      await addColumnIfMissing('payments', 'cancel_reason', 'VARCHAR(255) NULL');
      await addColumnIfMissing('payments', 'cancelled_by', 'INT NULL');
      await addColumnIfMissing('payments', 'cancelled_at', 'DATETIME NULL');
      await createCounterTable();
    } catch (err) {
      console.error('  ❌ Payments table:', err.message);
      throw err;
    }
  }

  /**
   * Records an advance, bumps the labour's advance balance and issues a
   * sequential receipt number, all in one transaction.
   * siteRestriction: a supervisor's assigned site (they may only pay their own labour).
   */
  static async giveAdvance(data, siteRestriction = null) {
    const amount = Math.round(Number(data.amount) * 100) / 100;
    const payment_date = data.payment_date || todayIST();
    const payment_mode = data.payment_mode || 'CASH';
    const purpose = String(data.purpose || data.remarks || '').trim();
    const transaction_ref = String(data.transaction_ref || '').trim() || null;

    if (!data.labour_id) throw badRequest('Labour chuniye');
    if (!Number.isFinite(amount) || amount <= 0) throw badRequest('Amount 0 se zyada hona chahiye');
    if (amount > MAX_ADVANCE) throw badRequest(`Ek baar mein ₹${MAX_ADVANCE.toLocaleString('en-IN')} se zyada advance nahi de sakte`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payment_date)) throw badRequest('Date sahi nahi hai');
    if (payment_date > todayIST()) throw badRequest('Aage ki date ka advance nahi de sakte');
    if (!PAYMENT_MODES.includes(payment_mode)) throw badRequest('Payment mode sahi nahi hai');
    if (purpose.length < 2) throw badRequest('Advance ka kaaran (purpose) likhein');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[labour]] = await conn.query(
        'SELECT id, name, site_id, is_active FROM labour WHERE id = ? FOR UPDATE', [data.labour_id]
      );
      if (!labour) throw badRequest('Labour nahi mila');
      if (!labour.is_active) throw badRequest(`${labour.name} active nahi hai`);
      if (siteRestriction && Number(labour.site_id) !== Number(siteRestriction)) {
        throw badRequest('Aap sirf apni site ke labour ko advance de sakte hain');
      }

      const receipt_no = await nextReceiptNo(conn, 'ADV', payment_date);
      const [result] = await conn.query(
        `INSERT INTO payments (labour_id, payment_type, total_amount, net_paid, payment_mode,
           transaction_ref, receipt_no, status, payment_date, purpose, site_id, remarks, created_by)
         VALUES (?, 'ADVANCE', ?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?, ?)`,
        [labour.id, amount, amount, payment_mode, transaction_ref, receipt_no, payment_date,
         purpose, labour.site_id, data.remarks || null, data.created_by]
      );
      await conn.query(
        'UPDATE labour SET total_advance_taken = total_advance_taken + ? WHERE id = ?',
        [amount, labour.id]
      );

      await conn.commit();
      return { id: result.insertId, receipt_no };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // Wrong entries are cancelled, never deleted, so the receipt trail stays intact
  static async cancelAdvance(id, reason, userId) {
    const why = String(reason || '').trim();
    if (why.length < 3) throw badRequest('Cancel karne ka kaaran likhein');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[p]] = await conn.query(
        `SELECT id, labour_id, total_amount, status, settlement_id FROM payments
         WHERE id = ? AND payment_type = 'ADVANCE' FOR UPDATE`, [id]
      );
      if (!p) throw badRequest('Advance nahi mila');
      if (p.status === 'CANCELLED') throw badRequest('Ye advance pehle hi cancel ho chuka hai');
      if (p.settlement_id) throw badRequest('Ye advance settlement mein kat chuka hai. Pehle wo settlement cancel karein.');

      await conn.query(
        `UPDATE payments SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW()
         WHERE id = ?`, [why, userId, id]
      );
      await conn.query(
        'UPDATE labour SET total_advance_taken = GREATEST(total_advance_taken - ?, 0) WHERE id = ?',
        [p.total_amount, p.labour_id]
      );
      await conn.commit();
      return true;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  static async getAdvance(id) {
    const [rows] = await pool.query(`${ADVANCE_SELECT} WHERE p.id = ? AND p.payment_type = 'ADVANCE'`, [id]);
    return rows[0];
  }

  static async listAdvances({ labour_id, site_id, limit = 300 } = {}) {
    let where = "p.payment_type = 'ADVANCE'";
    const params = [];
    if (labour_id) { where += ' AND p.labour_id = ?'; params.push(labour_id); }
    if (site_id) { where += ' AND p.site_id = ?'; params.push(site_id); }
    params.push(Number(limit));
    const [rows] = await pool.query(
      `${ADVANCE_SELECT} WHERE ${where} ORDER BY p.payment_date DESC, p.id DESC LIMIT ?`, params
    );
    return rows;
  }

  // Given = valid advances; outstanding comes from labour balances (recovery happens at settlement)
  static async advanceStats(site_id = null) {
    const [[given]] = await pool.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total_given FROM payments
       WHERE payment_type = 'ADVANCE' AND status = 'PAID' ${site_id ? 'AND site_id = ?' : ''}`,
      site_id ? [site_id] : []
    );
    const [[bal]] = await pool.query(
      `SELECT COALESCE(SUM(total_advance_recovered), 0) AS total_recovered,
              COALESCE(SUM(total_advance_taken - total_advance_recovered), 0) AS total_outstanding
       FROM labour ${site_id ? 'WHERE site_id = ?' : ''}`,
      site_id ? [site_id] : []
    );
    return { ...given, ...bal };
  }
}

Payment.PAYMENT_MODES = PAYMENT_MODES;
Payment.MAX_ADVANCE = MAX_ADVANCE;

module.exports = Payment;
