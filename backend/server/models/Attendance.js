const { pool } = require('../config/database');
const Labour = require('./Labour');
const { addColumnIfMissing } = require('../utils/migrate');

const MAX_REGULAR_HOURS = 8;
const MAX_OT_HOURS = 16;

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const round2 = (n) => Math.round(n * 100) / 100;

// Today's date in India (server may run in UTC)
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const checkDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw badRequest('Date sahi nahi hai');
  if (date > todayIST()) throw badRequest('Aage ki date ki attendance nahi lag sakti');
};

/**
 * Turns hours into hajri + money using the labour's own rates.
 *   regularHajri = regular / 8, otHajri = OT / 8
 *   companyBill  = regularHajri × companyRate + OT hours × companyOtRate
 *   ourPayment   = regularHajri × ourRate     + OT hours × ourOtRate
 */
const calculate = (rates, { absent, regular_hours, overtime_hours }) => {
  const reg = absent ? 0 : Number(regular_hours ?? MAX_REGULAR_HOURS);
  const ot = absent ? 0 : Number(overtime_hours ?? 0);

  if (!Number.isFinite(reg) || reg < 0 || reg > MAX_REGULAR_HOURS) {
    throw badRequest(`Regular ghante 0 se ${MAX_REGULAR_HOURS} ke beech hone chahiye (zyada ho to OT mein daalein)`);
  }
  if (!Number.isFinite(ot) || ot < 0 || ot > MAX_OT_HOURS) {
    throw badRequest(`OT ghante 0 se ${MAX_OT_HOURS} ke beech hone chahiye`);
  }

  const regularHajri = reg / 8;
  const otHajri = ot / 8;
  const companyBill = regularHajri * Number(rates.company_rate_8hr) + ot * Number(rates.company_ot_rate_hr);
  const ourPayment = regularHajri * Number(rates.our_rate_8hr) + ot * Number(rates.our_ot_rate_hr);

  let status = 'present';
  if (reg + ot === 0) status = 'absent';
  else if (reg < MAX_REGULAR_HOURS) status = 'half_day';

  return {
    regular_hours: reg,
    overtime_hours: ot,
    regular_hajri: round2(regularHajri),
    ot_hajri: round2(otHajri),
    total_hajri: round2(regularHajri + otHajri),
    company_bill: round2(companyBill),
    our_payment: round2(ourPayment),
    profit: round2(companyBill - ourPayment),
    status
  };
};

// Rows counted in a settlement are frozen
const assertNotSettled = async (labour_id, date) => {
  const [rows] = await pool.query(
    'SELECT settlement_id FROM attendance WHERE labour_id = ? AND date = ?', [labour_id, date]
  );
  if (rows.length && rows[0].settlement_id) {
    throw badRequest('Is din ka hisaab (settlement) ho chuka hai, attendance badal nahi sakti');
  }
};

const UPSERT_SQL = `
  INSERT INTO attendance (labour_id, date, site_id, regular_hours, overtime_hours,
    regular_hajri, ot_hajri, total_hajri, company_bill, our_payment, profit,
    status, remarks, marked_by, is_finalized)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON DUPLICATE KEY UPDATE
    site_id = VALUES(site_id),
    regular_hours = VALUES(regular_hours), overtime_hours = VALUES(overtime_hours),
    regular_hajri = VALUES(regular_hajri), ot_hajri = VALUES(ot_hajri),
    total_hajri = VALUES(total_hajri), company_bill = VALUES(company_bill),
    our_payment = VALUES(our_payment), profit = VALUES(profit),
    status = VALUES(status), remarks = VALUES(remarks),
    marked_by = VALUES(marked_by), is_finalized = VALUES(is_finalized)
`;

const upsertParams = (labour_id, date, site_id, calc, remarks, marked_by, finalized) => [
  labour_id, date, site_id, calc.regular_hours, calc.overtime_hours,
  calc.regular_hajri, calc.ot_hajri, calc.total_hajri,
  calc.company_bill, calc.our_payment, calc.profit,
  calc.status, remarks || null, marked_by, finalized
];

class Attendance {

  static async createTable() {
    const query = `
      CREATE TABLE IF NOT EXISTS attendance (
        id INT PRIMARY KEY AUTO_INCREMENT,
        labour_id INT NOT NULL,
        date DATE NOT NULL,
        site_id INT,
        regular_hours DECIMAL(4,1) DEFAULT 8,
        overtime_hours DECIMAL(4,1) DEFAULT 0,
        regular_hajri DECIMAL(4,2) DEFAULT 1,
        ot_hajri DECIMAL(4,2) DEFAULT 0,
        total_hajri DECIMAL(4,2) DEFAULT 1,
        company_bill DECIMAL(10,2) DEFAULT 0,
        our_payment DECIMAL(10,2) DEFAULT 0,
        profit DECIMAL(10,2) DEFAULT 0,
        status ENUM('present', 'absent', 'half_day') DEFAULT 'present',
        marked_by INT,
        remarks TEXT,
        is_finalized BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_attendance (labour_id, date),
        INDEX idx_date (date),
        INDEX idx_site (site_id),
        FOREIGN KEY (labour_id) REFERENCES labour(id),
        FOREIGN KEY (site_id) REFERENCES sites(id),
        FOREIGN KEY (marked_by) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    try {
      await pool.query(query);
      await addColumnIfMissing('attendance', 'is_finalized', 'BOOLEAN DEFAULT FALSE');
      console.log('  ✅ Attendance table');
    } catch (err) {
      console.error('  ❌ Attendance table:', err.message);
      throw err;
    }
  }

  static todayIST() {
    return todayIST();
  }

  // Single entry (kept for older callers)
  static async markAttendance(data) {
    const { labour_id, date, site_id, marked_by } = data;
    checkDate(date);
    await assertNotSettled(labour_id, date);
    const rates = await Labour.getRates(labour_id);
    const calc = calculate(rates, data);
    await pool.query(UPSERT_SQL, upsertParams(labour_id, date, site_id, calc, data.remarks, marked_by, true));
    return { total_hajri: calc.total_hajri, company_bill: calc.company_bill, our_payment: calc.our_payment, profit: calc.profit };
  }

  /**
   * Saves a whole site's attendance for one date in one transaction.
   * entries: [{ labour_id, absent, regular_hours, overtime_hours, remarks }]
   * finalize: false = draft (can still change), true = final.
   * lockFinalized: true for supervisors, who can't change finalized entries.
   */
  static async saveBatch({ site_id, date, entries, marked_by, finalize = false, lockFinalized = false }) {
    checkDate(date);
    if (!site_id) throw badRequest('Site chuniye');
    if (!Array.isArray(entries) || !entries.length) throw badRequest('Kam se kam ek labour ki attendance bharein');

    const sheet = await this.getSheet(site_id, date);
    const sheetById = new Map(sheet.map((r) => [r.labour_id, r]));

    // Settled rows are frozen: an unchanged copy is skipped, a change is refused
    const sameHours = (e, r) => {
      const reg = e.absent ? 0 : Number(e.regular_hours ?? MAX_REGULAR_HOURS);
      const ot = e.absent ? 0 : Number(e.overtime_hours ?? 0);
      return reg === Number(r.regular_hours) && ot === Number(r.overtime_hours);
    };
    const changedSettled = [];
    entries = entries.filter((e) => {
      const r = sheetById.get(Number(e.labour_id));
      if (!r || !r.settlement_id) return true;
      if (!sameHours(e, r)) changedSettled.push(r.name);
      return false;
    });
    if (changedSettled.length) {
      throw badRequest(`${changedSettled.join(', ')} ka is din ka hisaab (settlement) ho chuka hai, attendance badal nahi sakti`);
    }

    if (lockFinalized) {
      const locked = entries
        .map((e) => sheetById.get(Number(e.labour_id)))
        .filter((r) => r && r.is_finalized);
      if (locked.length) {
        throw badRequest(`${locked.map((r) => r.name).join(', ')} ki attendance finalize ho chuki hai. Badalne ke liye Admin se kahein.`);
      }
    }

    // Finalizing means every labour of the site has a present/absent entry
    if (finalize) {
      const given = new Set(entries.map((e) => Number(e.labour_id)));
      const missing = sheet.filter((r) =>
        !given.has(r.labour_id) && !r.attendance_id &&
        !(r.attendance_site_id && Number(r.attendance_site_id) !== Number(site_id)));
      if (missing.length) {
        throw badRequest(`Finalize se pehle in ${missing.length} labour ki attendance bharein: ${missing.map((r) => r.name).join(', ')}`);
      }
    }

    const ids = [...new Set(entries.map((e) => Number(e.labour_id)))];
    const [rateRows] = ids.length ? await pool.query(
      `SELECT id, name, company_rate_8hr, our_rate_8hr, company_ot_rate_hr, our_ot_rate_hr
       FROM labour WHERE id IN (?)`, [ids]
    ) : [[]];
    const ratesById = new Map(rateRows.map((r) => [r.id, r]));

    // Validate everything before writing anything
    const rows = entries.map((e) => {
      const rates = ratesById.get(Number(e.labour_id));
      if (!rates) throw badRequest(`Labour nahi mila (ID: ${e.labour_id})`);
      try {
        return { labour_id: rates.id, calc: calculate(rates, e), remarks: e.absent ? e.remarks : null };
      } catch (err) {
        throw badRequest(`${rates.name}: ${err.message}`);
      }
    });

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const r of rows) {
        await conn.query(UPSERT_SQL, upsertParams(r.labour_id, date, site_id, r.calc, r.remarks, marked_by, !!finalize));
      }
      // Finalizing also locks the site's untouched drafts for that date
      if (finalize) {
        await conn.query(
          'UPDATE attendance SET is_finalized = TRUE WHERE site_id = ? AND date = ? AND is_finalized = FALSE',
          [site_id, date]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const sum = (k) => round2(rows.reduce((s, r) => s + r.calc[k], 0));
    return {
      finalized: !!finalize,
      saved: rows.length,
      present: rows.filter((r) => r.calc.status !== 'absent').length,
      absent: rows.filter((r) => r.calc.status === 'absent').length,
      total_hajri: sum('total_hajri'),
      ot_hours: sum('overtime_hours'),
      company_bill: sum('company_bill'),
      our_payment: sum('our_payment'),
      profit: sum('profit')
    };
  }

  // Morning: everyone at the site present for 8 hours (draft, not finalized).
  // Existing entries for the day are left as they are.
  static async markMorningPreset(site_id, date, marked_by) {
    const targetDate = date || todayIST();
    checkDate(targetDate);

    const [labour] = await pool.query(
      `SELECT id, company_rate_8hr, our_rate_8hr, company_ot_rate_hr, our_ot_rate_hr
       FROM labour WHERE is_active = TRUE AND site_id = ?`,
      [site_id]
    );

    for (const lab of labour) {
      const calc = calculate(lab, { regular_hours: 8, overtime_hours: 0 });
      await pool.query(
        `INSERT IGNORE INTO attendance (labour_id, date, site_id, regular_hours, overtime_hours,
          regular_hajri, ot_hajri, total_hajri, company_bill, our_payment, profit,
          status, remarks, marked_by, is_finalized)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        upsertParams(lab.id, targetDate, site_id, calc, null, marked_by, false)
      );
    }
    return { count: labour.length };
  }

  // Evening: final hours for one labour
  static async finalizeAttendance(data) {
    const { labour_id, date, marked_by } = data;
    checkDate(date);
    const [existing] = await pool.query(
      'SELECT site_id, settlement_id FROM attendance WHERE labour_id = ? AND date = ?', [labour_id, date]
    );
    if (!existing.length) throw badRequest('Is din ki attendance pehle se nahi lagi hai');
    if (existing[0].settlement_id) throw badRequest('Is din ka hisaab (settlement) ho chuka hai, attendance badal nahi sakti');

    const rates = await Labour.getRates(labour_id);
    const calc = calculate(rates, { ...data, absent: data.status === 'absent' });
    await pool.query(UPSERT_SQL, upsertParams(labour_id, date, existing[0].site_id, calc, data.remarks, marked_by, true));
    return { success: true };
  }

  /**
   * Everything the marking screen needs: all active labour of the site,
   * plus anyone already marked at this site that day, with their entry if any.
   */
  static async getSheet(site_id, date) {
    const [rows] = await pool.query(
      `SELECT l.id AS labour_id, l.name, l.labour_code, lc.category_name,
              a.id AS attendance_id, a.regular_hours, a.overtime_hours, a.total_hajri,
              a.status, a.remarks, a.is_finalized, a.site_id AS attendance_site_id, a.settlement_id
       FROM labour l
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       LEFT JOIN attendance a ON a.labour_id = l.id AND a.date = ?
       WHERE (l.is_active = TRUE AND l.site_id = ?)
          OR (a.site_id = ?)
       ORDER BY l.name ASC`,
      [date, site_id, site_id]
    );
    return rows;
  }

  // Past dates whose attendance is still a draft (today's drafts are normal)
  static async getPending(site_id = null) {
    const params = [todayIST()];
    let where = 'a.is_finalized = FALSE AND a.date < ?';
    if (site_id) { where += ' AND a.site_id = ?'; params.push(site_id); }
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(a.date, '%Y-%m-%d') AS date, a.site_id, s.site_name, COUNT(*) AS pending_count
       FROM attendance a
       JOIN sites s ON a.site_id = s.id
       WHERE ${where}
       GROUP BY a.date, a.site_id, s.site_name
       ORDER BY a.date DESC, s.site_name`,
      params
    );
    return rows;
  }

  // Attendance list for a date/site
  static async getList(date, site_id) {
    const [rows] = await pool.query(
      `SELECT a.*, l.name, l.labour_code, lc.category_name, s.site_name
       FROM attendance a
       JOIN labour l ON a.labour_id = l.id
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       JOIN sites s ON a.site_id = s.id
       WHERE a.date = ? AND a.site_id = ?
       ORDER BY l.name ASC`,
      [date, site_id]
    );
    return rows;
  }
}

Attendance.calculate = calculate;

module.exports = Attendance;
