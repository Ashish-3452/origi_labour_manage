const { pool } = require('../config/database');
const aadhar = require('../utils/aadhar');
const { addColumnIfMissing, addIndexIfMissing } = require('../utils/migrate');

const RATE_FIELDS = ['company_rate_8hr', 'our_rate_8hr', 'company_ot_rate_hr', 'our_ot_rate_hr'];

// Columns safe to send to the browser (never aadhar_enc / aadhar_hash)
const PUBLIC_COLUMNS = `
  l.id, l.labour_code, l.name, l.mobile, l.address, l.photo_path,
  l.category_id, l.site_id, l.emergency_contact, l.bank_account, l.ifsc_code,
  l.is_active, l.registration_date,
  l.company_rate_8hr, l.our_rate_8hr, l.company_ot_rate_hr, l.our_ot_rate_hr,
  l.aadhar_last4,
  l.total_advance_taken, l.total_advance_recovered,
  (l.total_advance_taken - l.total_advance_recovered) AS balance_due,
  lc.category_name, lc.category_code, s.site_name
`;

const withMask = (row) => {
  if (!row) return row;
  const { aadhar_last4, ...rest } = row;
  return { ...rest, aadhar_masked: aadhar.mask(aadhar_last4) };
};

const badRequest = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

// Validates and normalizes input. `isUpdate` makes every field optional.
const cleanInput = (data, isUpdate) => {
  const out = {};
  const has = (k) => data[k] !== undefined;

  if (!isUpdate || has('name')) {
    const name = String(data.name || '').trim();
    if (name.length < 2) throw badRequest('Naam kam se kam 2 akshar ka hona chahiye');
    out.name = name;
  }

  for (const k of ['mobile', 'emergency_contact']) {
    if (!has(k)) continue;
    const v = String(data[k] || '').trim();
    if (v && !/^[6-9]\d{9}$/.test(v)) {
      throw badRequest(`${k === 'mobile' ? 'Mobile' : 'Emergency contact'} 10 digit ka sahi number hona chahiye`);
    }
    out[k] = v || null;
  }

  for (const k of ['category_id', 'site_id']) {
    if (!isUpdate || has(k)) {
      if (!data[k]) throw badRequest(k === 'site_id' ? 'Site chuniye' : 'Category (skill) chuniye');
      out[k] = data[k];
    }
  }

  for (const k of RATE_FIELDS) {
    if (isUpdate && !has(k)) continue;
    const n = Number(data[k]);
    if (data[k] === '' || data[k] === null || data[k] === undefined || !Number.isFinite(n) || n < 0) {
      throw badRequest('Saare 4 rate bharna zaroori hai (0 ya usse zyada)');
    }
    out[k] = n;
  }
  if (!isUpdate && (out.company_rate_8hr <= 0 || out.our_rate_8hr <= 0)) {
    throw badRequest('Company rate aur hamara rate 0 se zyada hona chahiye');
  }

  for (const k of ['address', 'bank_account', 'ifsc_code']) {
    if (has(k)) out[k] = String(data[k] || '').trim() || null;
  }

  // Empty Aadhar on update = keep the existing one
  const rawAadhar = aadhar.normalize(data.aadhar_no);
  if (rawAadhar) {
    const msg = aadhar.validate(rawAadhar);
    if (msg) throw badRequest(msg);
    Object.assign(out, aadhar.toDbFields(rawAadhar));
  }

  return out;
};

class Labour {

  static async createTable() {
    const query = `
      CREATE TABLE IF NOT EXISTS labour (
        id INT PRIMARY KEY AUTO_INCREMENT,
        labour_code VARCHAR(20) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        mobile VARCHAR(10),
        aadhar_enc VARCHAR(255),
        aadhar_hash CHAR(64),
        aadhar_last4 CHAR(4),
        address TEXT,
        photo_path VARCHAR(255),
        category_id INT NOT NULL,
        site_id INT NOT NULL,
        emergency_contact VARCHAR(15),
        bank_account VARCHAR(20),
        ifsc_code VARCHAR(15),
        company_rate_8hr DECIMAL(10,2) NOT NULL DEFAULT 0,
        our_rate_8hr DECIMAL(10,2) NOT NULL DEFAULT 0,
        company_ot_rate_hr DECIMAL(10,2) NOT NULL DEFAULT 0,
        our_ot_rate_hr DECIMAL(10,2) NOT NULL DEFAULT 0,
        is_active BOOLEAN DEFAULT TRUE,
        total_advance_taken DECIMAL(10,2) DEFAULT 0,
        total_advance_recovered DECIMAL(10,2) DEFAULT 0,
        registration_date DATE DEFAULT (CURRENT_DATE),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_category (category_id),
        INDEX idx_site (site_id),
        INDEX idx_aadhar_hash (aadhar_hash),
        FOREIGN KEY (category_id) REFERENCES labour_categories(id),
        FOREIGN KEY (site_id) REFERENCES sites(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    try {
      await pool.query(query);
      await this.migrate();
      console.log('  ✅ Labour table');
    } catch (err) {
      console.error('  ❌ Labour table:', err.message);
      throw err;
    }
  }

  // Brings an older live table up to the current shape
  static async migrate() {
    const newRateCols = [];
    for (const col of RATE_FIELDS) {
      if (await addColumnIfMissing('labour', col, 'DECIMAL(10,2) NOT NULL DEFAULT 0')) newRateCols.push(col);
    }
    await addColumnIfMissing('labour', 'aadhar_enc', 'VARCHAR(255) NULL');
    await addColumnIfMissing('labour', 'aadhar_hash', 'CHAR(64) NULL');
    await addColumnIfMissing('labour', 'aadhar_last4', 'CHAR(4) NULL');
    await addIndexIfMissing('labour', 'idx_aadhar_hash', 'INDEX idx_aadhar_hash (aadhar_hash)');

    // One-time copy: labour that existed before labour-wise rates get their old category rates
    if (newRateCols.length) {
      await pool.query(`
        UPDATE labour l JOIN labour_categories lc ON l.category_id = lc.id
        SET l.company_rate_8hr = lc.company_rate_8hr, l.our_rate_8hr = lc.our_rate_8hr,
            l.company_ot_rate_hr = lc.company_ot_rate_hr, l.our_ot_rate_hr = lc.our_ot_rate_hr
        WHERE l.company_rate_8hr = 0 AND l.our_rate_8hr = 0
      `);
      console.log('  ➕ Existing labour rates copied from categories (one time)');
    }

    // Encrypt any old plain-text Aadhar numbers, then wipe the plain copy
    const [legacy] = await pool.query(
      `SELECT 1 FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'labour' AND COLUMN_NAME = 'aadhar_no'`
    );
    if (!legacy.length) return;
    const [plain] = await pool.query(
      `SELECT id, aadhar_no FROM labour WHERE aadhar_no IS NOT NULL AND aadhar_no != '' AND aadhar_enc IS NULL`
    );
    if (!plain.length) return;
    if (!process.env.AADHAR_ENC_KEY) {
      console.warn(`  ⚠️ ${plain.length} labour ka Aadhar plain text mein hai. AADHAR_ENC_KEY set karke server restart karein.`);
      return;
    }
    for (const row of plain) {
      const f = aadhar.toDbFields(row.aadhar_no);
      await pool.query(
        'UPDATE labour SET aadhar_enc = ?, aadhar_hash = ?, aadhar_last4 = ?, aadhar_no = NULL WHERE id = ?',
        [f.aadhar_enc, f.aadhar_hash, f.aadhar_last4, row.id]
      );
    }
    console.log(`  🔒 ${plain.length} Aadhar numbers encrypted`);
  }

  static async generateSerialCode() {
    const [rows] = await pool.query('SELECT MAX(id) as maxId FROM labour');
    const nextId = (rows[0].maxId || 0) + 1;
    return `LAB${String(nextId).padStart(3, '0')}`;
  }

  // Same mobile or same Aadhar = same person. Same name is allowed.
  static async assertNotDuplicate({ mobile, aadhar_hash }, excludeId = null) {
    const checks = [];
    if (mobile) checks.push(['mobile = ?', mobile, 'is mobile number']);
    if (aadhar_hash) checks.push(['aadhar_hash = ?', aadhar_hash, 'is Aadhar number']);

    for (const [cond, value, label] of checks) {
      const [rows] = await pool.query(
        `SELECT labour_code, name FROM labour WHERE ${cond} ${excludeId ? 'AND id != ?' : ''} LIMIT 1`,
        excludeId ? [value, excludeId] : [value]
      );
      if (rows.length) {
        throw badRequest(`${label} se pehle se labour registered hai: ${rows[0].name} (${rows[0].labour_code})`);
      }
    }
  }

  static async create(labourData) {
    const data = cleanInput(labourData, false);
    await this.assertNotDuplicate(data);

    const labour_code = await this.generateSerialCode();
    const row = { labour_code, ...data };
    const cols = Object.keys(row);

    const [result] = await pool.query(
      `INSERT INTO labour (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => row[c])
    );

    return { id: result.insertId, labour_code };
  }

  static async getAll(filters = {}) {
    let query = `
      SELECT ${PUBLIC_COLUMNS}
      FROM labour l
      LEFT JOIN labour_categories lc ON l.category_id = lc.id
      LEFT JOIN sites s ON l.site_id = s.id
      WHERE l.is_active = TRUE
    `;
    const params = [];

    if (filters.site_id) {
      query += ' AND l.site_id = ?';
      params.push(filters.site_id);
    }
    if (filters.category_id) {
      query += ' AND l.category_id = ?';
      params.push(filters.category_id);
    }
    if (filters.search) {
      query += ' AND (l.name LIKE ? OR l.mobile LIKE ? OR l.labour_code LIKE ?)';
      const s = `%${filters.search}%`;
      params.push(s, s, s);
    }

    query += ' ORDER BY l.name ASC';
    const [rows] = await pool.query(query, params);
    return rows.map(withMask);
  }

  static async getById(id) {
    const [rows] = await pool.query(
      `SELECT ${PUBLIC_COLUMNS}
       FROM labour l
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       LEFT JOIN sites s ON l.site_id = s.id
       WHERE l.id = ?`, [id]
    );
    return withMask(rows[0]);
  }

  // Rates used by attendance/profit. Labour-wise only.
  static async getRates(id) {
    const [rows] = await pool.query(
      `SELECT ${RATE_FIELDS.join(', ')} FROM labour WHERE id = ?`, [id]
    );
    if (!rows.length) throw new Error(`Labour nahi mila (ID: ${id})`);
    return rows[0];
  }

  static async getInactiveLabour() {
    const [rows] = await pool.query(`
      SELECT ${PUBLIC_COLUMNS}
      FROM labour l
      LEFT JOIN labour_categories lc ON l.category_id = lc.id
      LEFT JOIN sites s ON l.site_id = s.id
      WHERE l.is_active = FALSE
      ORDER BY l.name ASC
    `);
    return rows.map(withMask);
  }

  // Only the fields sent are changed
  static async update(id, labourData) {
    const data = cleanInput(labourData, true);
    await this.assertNotDuplicate(data, id);

    const cols = Object.keys(data);
    if (!cols.length) return true;

    await pool.query(
      `UPDATE labour SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      [...cols.map((c) => data[c]), id]
    );
    return true;
  }

  static async getActiveCount() {
    const [rows] = await pool.query(
      'SELECT COUNT(*) as count FROM labour WHERE is_active = TRUE'
    );
    return rows[0].count;
  }
}

module.exports = Labour;
