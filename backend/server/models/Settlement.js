const { pool } = require('../config/database');
const { addColumnIfMissing, addIndexIfMissing } = require('../utils/migrate');
const { nextReceiptNo } = require('../utils/receiptNo');

/*
 * Settlement = the labour's full account (hisaab) since their last settlement.
 *
 *   net = opening balance + wages − khoraki given − advance given
 *
 * Balance sign: positive = we owe the labour, negative = labour owes us (dues).
 * At settlement we pay some or all of a positive net, or receive some or all
 * of a negative net. Whatever is left becomes the closing balance and carries
 * into the next settlement as its opening balance.
 *
 * Every attendance, khoraki and advance row that is counted gets this
 * settlement's id, so it is never counted twice and can't be edited later.
 * Rows without a settlement_id are "unsettled" and make up the live balance.
 */

const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER'];

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const ATT_UNSETTLED = 'FROM attendance WHERE labour_id = ? AND settlement_id IS NULL AND date <= ?';
const KHO_UNSETTLED = 'FROM khoraki WHERE labour_id = ? AND settlement_id IS NULL AND week_start <= ?';
const ADV_UNSETTLED = `FROM payments WHERE labour_id = ? AND payment_type = 'ADVANCE' AND status = 'PAID'
                       AND settlement_id IS NULL AND payment_date <= ?`;

const SETTLEMENT_SELECT = `
  SELECT st.*, DATE_FORMAT(st.settlement_date, '%Y-%m-%d') AS settlement_date,
         DATE_FORMAT(st.period_from, '%Y-%m-%d') AS period_from,
         DATE_FORMAT(st.period_to, '%Y-%m-%d') AS period_to,
         l.name, l.labour_code, l.mobile, l.aadhar_last4,
         s.site_name, s.location AS site_location,
         u.name AS created_by_name, cu.name AS cancelled_by_name
  FROM settlements st
  JOIN labour l ON st.labour_id = l.id
  LEFT JOIN sites s ON st.site_id = s.id
  LEFT JOIN users u ON st.created_by = u.id
  LEFT JOIN users cu ON st.cancelled_by = cu.id
`;

// Money totals from rows, shared by the live balance and the settlement itself
const computeNet = (opening, wages, khoraki, advance) =>
  round2(Number(opening) + Number(wages) - Number(khoraki) - Number(advance));

class Settlement {

  static async createTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS settlements (
        id INT PRIMARY KEY AUTO_INCREMENT,
        labour_id INT NOT NULL,
        site_id INT NULL,
        receipt_no VARCHAR(50) UNIQUE,
        settlement_date DATE NOT NULL,
        period_from DATE NULL,
        period_to DATE NOT NULL,
        opening_balance DECIMAL(12,2) DEFAULT 0,
        days_worked DECIMAL(6,1) DEFAULT 0,
        total_hajri DECIMAL(8,2) DEFAULT 0,
        wages DECIMAL(12,2) DEFAULT 0,
        khoraki_total DECIMAL(12,2) DEFAULT 0,
        advance_total DECIMAL(12,2) DEFAULT 0,
        net_amount DECIMAL(12,2) DEFAULT 0,
        paid_to_labour DECIMAL(12,2) DEFAULT 0,
        received_from_labour DECIMAL(12,2) DEFAULT 0,
        closing_balance DECIMAL(12,2) DEFAULT 0,
        payment_mode ENUM('CASH', 'UPI', 'BANK_TRANSFER') DEFAULT 'CASH',
        transaction_ref VARCHAR(100),
        remarks VARCHAR(255),
        labour_left BOOLEAN DEFAULT FALSE,
        status ENUM('DONE', 'CANCELLED') DEFAULT 'DONE',
        cancel_reason VARCHAR(255),
        cancelled_by INT NULL,
        cancelled_at DATETIME NULL,
        created_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_settle_labour (labour_id, status),
        INDEX idx_settle_date (settlement_date),
        FOREIGN KEY (labour_id) REFERENCES labour(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // Link columns on the rows a settlement counts
    await addColumnIfMissing('attendance', 'settlement_id', 'INT NULL');
    await addColumnIfMissing('payments', 'settlement_id', 'INT NULL');
    await addIndexIfMissing('attendance', 'idx_att_settlement', 'INDEX idx_att_settlement (labour_id, settlement_id)');
    await addIndexIfMissing('payments', 'idx_pay_settlement', 'INDEX idx_pay_settlement (labour_id, settlement_id)');
    console.log('  ✅ Settlements table');
  }

  // Latest valid settlement of a labour (the chain's last link)
  static async lastSettlement(labour_id, conn = pool, lock = false) {
    const [[row]] = await conn.query(
      `SELECT id, receipt_no, closing_balance, DATE_FORMAT(settlement_date, '%Y-%m-%d') AS settlement_date
       FROM settlements WHERE labour_id = ? AND status = 'DONE'
       ORDER BY id DESC LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
      [labour_id]
    );
    return row || null;
  }

  /**
   * Live account of one labour: everything not yet settled up to `upto`
   * (default today), with the rows behind each total.
   */
  static async getBalance(labour_id, upto = todayIST()) {
    const [[labour]] = await pool.query(
      `SELECT l.id, l.name, l.labour_code, l.mobile, l.is_active, l.site_id, l.our_rate_8hr,
              l.our_ot_rate_hr, s.site_name, lc.category_name
       FROM labour l
       LEFT JOIN sites s ON l.site_id = s.id
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       WHERE l.id = ?`, [labour_id]
    );
    if (!labour) throw badRequest('Labour nahi mila');

    const [last, [attendance], [khoraki], [advances]] = await Promise.all([
      this.lastSettlement(labour_id),
      pool.query(
        `SELECT DATE_FORMAT(a.date, '%Y-%m-%d') AS date, a.regular_hours, a.overtime_hours, a.total_hajri,
                a.our_payment, a.status, a.is_finalized, s.site_name
         FROM attendance a LEFT JOIN sites s ON a.site_id = s.id
         WHERE a.labour_id = ? AND a.settlement_id IS NULL AND a.date <= ?
         ORDER BY a.date DESC`, [labour_id, upto]
      ),
      pool.query(
        `SELECT id, DATE_FORMAT(week_start, '%Y-%m-%d') AS date, total_khoraki AS amount, remarks
         ${KHO_UNSETTLED} ORDER BY week_start DESC`, [labour_id, upto]
      ),
      pool.query(
        `SELECT id, DATE_FORMAT(payment_date, '%Y-%m-%d') AS date, total_amount AS amount, receipt_no, purpose
         ${ADV_UNSETTLED} ORDER BY payment_date DESC, id DESC`, [labour_id, upto]
      )
    ]);

    const sum = (rows, key) => round2(rows.reduce((s, r) => s + Number(r[key] || 0), 0));
    const opening = round2(last ? last.closing_balance : 0);
    const wages = sum(attendance, 'our_payment');
    const khorakiTotal = sum(khoraki, 'amount');
    const advanceTotal = sum(advances, 'amount');

    return {
      labour,
      upto,
      last_settlement: last,
      opening_balance: opening,
      days_worked: attendance.filter((a) => a.status !== 'absent').length,
      total_hajri: sum(attendance, 'total_hajri'),
      wages,
      khoraki_total: khorakiTotal,
      advance_total: advanceTotal,
      net: computeNet(opening, wages, khorakiTotal, advanceTotal),
      draft_days: attendance.filter((a) => !a.is_finalized).map((a) => a.date),
      attendance,
      khoraki,
      advances
    };
  }

  /**
   * Live net for many labour at once (balance list screen).
   * Includes active labour, and inactive ones who still have money pending.
   */
  static async listBalances(site_id = null) {
    const [rows] = await pool.query(
      `SELECT l.id, l.name, l.labour_code, l.mobile, l.is_active, l.site_id, s.site_name,
              COALESCE(att.wages, 0) AS wages, COALESCE(att.hajri, 0) AS total_hajri,
              COALESCE(att.drafts, 0) AS draft_days,
              COALESCE(kh.total, 0) AS khoraki_total, COALESCE(adv.total, 0) AS advance_total,
              COALESCE(ls.closing_balance, 0) AS opening_balance,
              DATE_FORMAT(ls.settlement_date, '%Y-%m-%d') AS last_settlement_date
       FROM labour l
       LEFT JOIN sites s ON l.site_id = s.id
       LEFT JOIN (SELECT labour_id, SUM(our_payment) AS wages, SUM(total_hajri) AS hajri,
                         SUM(is_finalized = FALSE) AS drafts
                  FROM attendance WHERE settlement_id IS NULL GROUP BY labour_id) att ON att.labour_id = l.id
       LEFT JOIN (SELECT labour_id, SUM(total_khoraki) AS total
                  FROM khoraki WHERE settlement_id IS NULL GROUP BY labour_id) kh ON kh.labour_id = l.id
       LEFT JOIN (SELECT labour_id, SUM(total_amount) AS total FROM payments
                  WHERE payment_type = 'ADVANCE' AND status = 'PAID' AND settlement_id IS NULL
                  GROUP BY labour_id) adv ON adv.labour_id = l.id
       LEFT JOIN (SELECT st.labour_id, st.closing_balance, st.settlement_date FROM settlements st
                  JOIN (SELECT labour_id, MAX(id) AS id FROM settlements WHERE status = 'DONE'
                        GROUP BY labour_id) m ON m.id = st.id) ls ON ls.labour_id = l.id
       ${site_id ? 'WHERE l.site_id = ?' : ''}
       ORDER BY l.name ASC`,
      site_id ? [site_id] : []
    );

    return rows
      .map((r) => ({
        ...r,
        wages: round2(r.wages),
        total_hajri: round2(r.total_hajri),
        draft_days: Number(r.draft_days),
        khoraki_total: round2(r.khoraki_total),
        advance_total: round2(r.advance_total),
        opening_balance: round2(r.opening_balance),
        net: computeNet(r.opening_balance, r.wages, r.khoraki_total, r.advance_total)
      }))
      .filter((r) => r.is_active || r.net !== 0 || r.wages || r.khoraki_total || r.advance_total);
  }

  /**
   * Settles a labour's account up to `settlement_date`, in one transaction.
   * data: { labour_id, settlement_date, paid_amount, received_amount,
   *         payment_mode, transaction_ref, remarks, labour_left, expected_net, created_by }
   */
  static async settle(data) {
    const settlement_date = data.settlement_date || todayIST();
    const paid = round2(data.paid_amount);
    const received = round2(data.received_amount);
    const payment_mode = data.payment_mode || 'CASH';
    const transaction_ref = String(data.transaction_ref || '').trim() || null;
    const remarks = String(data.remarks || '').trim().slice(0, 255) || null;

    if (!data.labour_id) throw badRequest('Labour chuniye');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(settlement_date)) throw badRequest('Date sahi nahi hai');
    if (settlement_date > todayIST()) throw badRequest('Aage ki date ka settlement nahi ho sakta');
    if (paid < 0 || received < 0) throw badRequest('Amount minus mein nahi ho sakta');
    if (paid > 0 && received > 0) throw badRequest('Ek settlement mein ya to paisa dena hai ya lena, dono nahi');
    if (!PAYMENT_MODES.includes(payment_mode)) throw badRequest('Payment mode sahi nahi hai');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[labour]] = await conn.query(
        'SELECT id, name, site_id, is_active FROM labour WHERE id = ? FOR UPDATE', [data.labour_id]
      );
      if (!labour) throw badRequest('Labour nahi mila');

      const last = await this.lastSettlement(labour.id, conn, true);
      if (last && settlement_date < last.settlement_date) {
        throw badRequest(`Pichhla settlement ${last.settlement_date} ka hai, usse pehle ki date nahi chal sakti`);
      }

      const [drafts] = await conn.query(
        `SELECT DATE_FORMAT(date, '%d-%m-%Y') AS d ${ATT_UNSETTLED} AND is_finalized = FALSE ORDER BY date`,
        [labour.id, settlement_date]
      );
      if (drafts.length) {
        throw badRequest(`${drafts.length} din ki attendance abhi draft hai (${drafts.map((r) => r.d).join(', ')}). Pehle use finalize karein.`);
      }

      // Create the record first, then claim the rows for it, then total what
      // was claimed: rows added meanwhile simply go to the next settlement.
      const receipt_no = await nextReceiptNo(conn, 'SET', settlement_date);
      const [ins] = await conn.query(
        `INSERT INTO settlements (labour_id, site_id, receipt_no, settlement_date, period_to,
           payment_mode, transaction_ref, remarks, labour_left, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [labour.id, labour.site_id, receipt_no, settlement_date, settlement_date,
         payment_mode, transaction_ref, remarks, !!data.labour_left, data.created_by]
      );
      const id = ins.insertId;

      await conn.query(`UPDATE attendance SET settlement_id = ? WHERE labour_id = ? AND settlement_id IS NULL AND date <= ?`,
        [id, labour.id, settlement_date]);
      await conn.query(`UPDATE khoraki SET settlement_id = ? WHERE labour_id = ? AND settlement_id IS NULL AND week_start <= ?`,
        [id, labour.id, settlement_date]);
      await conn.query(
        `UPDATE payments SET settlement_id = ? WHERE labour_id = ? AND payment_type = 'ADVANCE'
         AND status = 'PAID' AND settlement_id IS NULL AND payment_date <= ?`,
        [id, labour.id, settlement_date]);

      const [[att]] = await conn.query(
        `SELECT COALESCE(SUM(our_payment), 0) AS wages, COALESCE(SUM(total_hajri), 0) AS hajri,
                COALESCE(SUM(status <> 'absent'), 0) AS days, DATE_FORMAT(MIN(date), '%Y-%m-%d') AS first_date
         FROM attendance WHERE settlement_id = ?`, [id]);
      const [[kho]] = await conn.query(
        `SELECT COALESCE(SUM(total_khoraki), 0) AS total, DATE_FORMAT(MIN(week_start), '%Y-%m-%d') AS first_date
         FROM khoraki WHERE settlement_id = ?`, [id]);
      const [[adv]] = await conn.query(
        `SELECT COALESCE(SUM(total_amount), 0) AS total, DATE_FORMAT(MIN(payment_date), '%Y-%m-%d') AS first_date
         FROM payments WHERE settlement_id = ?`, [id]);

      const opening = round2(last ? last.closing_balance : 0);
      const wages = round2(att.wages);
      const khorakiTotal = round2(kho.total);
      const advanceTotal = round2(adv.total);
      const net = computeNet(opening, wages, khorakiTotal, advanceTotal);

      if (data.expected_net !== undefined && data.expected_net !== null &&
          Math.abs(round2(data.expected_net) - net) > 0.009) {
        throw badRequest(`Hisaab badal gaya hai (ab ₹${net}). Balance dobara dekhkar settle karein.`);
      }
      if (paid > 0 && paid > net) {
        throw badRequest(net > 0 ? `Labour ko zyada se zyada ₹${net} de sakte hain` : 'Labour ka kuchh baaki nahi hai, paisa dene ke liye Advance use karein');
      }
      if (received > 0 && received > -net) {
        throw badRequest(net < 0 ? `Labour se zyada se zyada ₹${-net} lene hain` : 'Labour par koi dues nahi hai');
      }
      const nothingCounted = !wages && !khorakiTotal && !advanceTotal && !Number(att.days);
      if (nothingCounted && net === 0) throw badRequest('Settle karne ke liye kuchh nahi hai');
      if (nothingCounted && !paid && !received) throw badRequest('Naya kuchh nahi hai. Dues wapas mila ho to amount bharein.');

      const closing = round2(net - paid + received);
      const firstDates = [att.first_date, kho.first_date, adv.first_date].filter(Boolean);
      const period_from = firstDates.length ? firstDates.sort()[0] : null;

      await conn.query(
        `UPDATE settlements SET period_from = ?, opening_balance = ?, days_worked = ?, total_hajri = ?,
           wages = ?, khoraki_total = ?, advance_total = ?, net_amount = ?, paid_to_labour = ?,
           received_from_labour = ?, closing_balance = ?
         WHERE id = ?`,
        [period_from, opening, Number(att.days), round2(att.hajri), wages, khorakiTotal, advanceTotal,
         net, paid, received, closing, id]
      );
      await conn.query(
        'UPDATE labour SET total_advance_recovered = total_advance_recovered + ? WHERE id = ?',
        [advanceTotal, labour.id]
      );
      if (data.labour_left) {
        await conn.query('UPDATE labour SET is_active = FALSE WHERE id = ?', [labour.id]);
      }

      await conn.commit();
      return { id, receipt_no, net, paid, received, closing_balance: closing };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // Undo a wrong settlement. Only the labour's latest one, so the chain of
  // opening/closing balances stays correct.
  static async cancel(id, reason, userId) {
    const why = String(reason || '').trim();
    if (why.length < 3) throw badRequest('Cancel karne ka kaaran likhein');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[st]] = await conn.query('SELECT * FROM settlements WHERE id = ? FOR UPDATE', [id]);
      if (!st) throw badRequest('Settlement nahi mila');
      if (st.status === 'CANCELLED') throw badRequest('Ye settlement pehle hi cancel ho chuka hai');

      await conn.query('SELECT id FROM labour WHERE id = ? FOR UPDATE', [st.labour_id]);
      const last = await this.lastSettlement(st.labour_id, conn, true);
      if (!last || last.id !== st.id) {
        throw badRequest(`Sirf aakhri settlement cancel ho sakta hai (${last ? last.receipt_no : '-'}). Pehle use cancel karein.`);
      }

      await conn.query('UPDATE attendance SET settlement_id = NULL WHERE settlement_id = ?', [id]);
      await conn.query('UPDATE khoraki SET settlement_id = NULL WHERE settlement_id = ?', [id]);
      await conn.query('UPDATE payments SET settlement_id = NULL WHERE settlement_id = ?', [id]);
      await conn.query(
        'UPDATE labour SET total_advance_recovered = GREATEST(total_advance_recovered - ?, 0) WHERE id = ?',
        [st.advance_total, st.labour_id]
      );
      if (st.labour_left) {
        await conn.query('UPDATE labour SET is_active = TRUE WHERE id = ?', [st.labour_id]);
      }
      await conn.query(
        `UPDATE settlements SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW()
         WHERE id = ?`, [why, userId, id]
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

  static async get(id) {
    const [rows] = await pool.query(`${SETTLEMENT_SELECT} WHERE st.id = ?`, [id]);
    return rows[0];
  }

  static async list({ labour_id, site_id, limit = 300 } = {}) {
    const where = [];
    const params = [];
    if (labour_id) { where.push('st.labour_id = ?'); params.push(labour_id); }
    if (site_id) { where.push('st.site_id = ?'); params.push(site_id); }
    params.push(Number(limit));
    const [rows] = await pool.query(
      `${SETTLEMENT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY st.settlement_date DESC, st.id DESC LIMIT ?`, params
    );
    return rows;
  }
}

Settlement.computeNet = computeNet;

module.exports = Settlement;
