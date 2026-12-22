const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const Attendance = require('../models/Attendance');

// Yesterday's date in India. Night duty (e.g. 8am to next 8am) is entered
// next morning against the start date, so supervisors need yesterday too.
const yesterdayIST = () => {
  const d = new Date(`${Attendance.todayIST()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

// A supervisor works only on their assigned site, and only on today's or
// yesterday's attendance. Returns an error message, or null if allowed.
const accessError = (user, site_id, date) => {
  if (user.role !== 'SUPERVISOR') return null;
  if (user.assigned_site_id && Number(site_id) !== Number(user.assigned_site_id)) {
    return 'Aap sirf apni site ki attendance laga sakte hain';
  }
  if (date && date !== Attendance.todayIST() && date !== yesterdayIST()) {
    return 'Supervisor sirf aaj aur kal ki attendance laga sakta hai. Usse purani Admin badlega.';
  }
  return null;
};

const sendError = (res, err) => {
  if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
  console.error('Attendance error:', err);
  res.status(500).json({ success: false, error: 'Server error. Please try again.' });
};

// Marking screen data: site labour + their entry for the date
router.get('/sheet', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { site_id, date } = req.query;
    if (!site_id || !date) return res.status(400).json({ success: false, error: 'site_id aur date chahiye' });
    const siteErr = accessError(req.user, site_id, null);
    if (siteErr) return res.status(403).json({ success: false, error: siteErr });

    const rows = await Attendance.getSheet(site_id, date);
    res.json({
      success: true,
      data: rows,
      can_edit: !accessError(req.user, site_id, date) && date <= Attendance.todayIST(),
      today: Attendance.todayIST()
    });
  } catch (err) {
    sendError(res, err);
  }
});

// Past dates not yet finalized, for the reminder banner
router.get('/pending', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const isSup = req.user.role === 'SUPERVISOR' && req.user.assigned_site_id;
    const rows = await Attendance.getPending(isSup ? req.user.assigned_site_id : req.query.site_id || null);
    res.json({
      success: true,
      data: rows.map((r) => ({ ...r, can_edit: !accessError(req.user, r.site_id, r.date) }))
    });
  } catch (err) {
    sendError(res, err);
  }
});

// Save a whole site's attendance for one date
router.post('/batch', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { site_id, date, entries } = req.body;
    const denied = accessError(req.user, site_id, date);
    if (denied) return res.status(403).json({ success: false, error: denied });

    const finalize = !!req.body.finalize;
    const result = await Attendance.saveBatch({
      site_id, date, entries, finalize,
      marked_by: req.user.id,
      lockFinalized: req.user.role === 'SUPERVISOR'
    });

    const { pool } = require('../config/database');
    await pool.query(
      'INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
      [req.user.id, 'ATTENDANCE', `Attendance ${finalize ? 'FINALIZED' : 'draft saved'}: site ${site_id}, ${date}, ${result.saved} labour`, req.ip]
    );

    // Supervisors see hajri, not money
    if (req.user.role === 'SUPERVISOR') {
      delete result.company_bill; delete result.our_payment; delete result.profit;
    }
    res.json({
      success: true,
      data: result,
      message: finalize ? 'Attendance finalize ho gayi' : 'Draft save ho gaya. Duty khatam hone par Finalize karein.'
    });
  } catch (err) {
    sendError(res, err);
  }
});

// Mark Attendance
router.post('/mark', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const denied = accessError(req.user, req.body.site_id, req.body.date);
    if (denied) return res.status(403).json({ success: false, error: denied });
    const result = await Attendance.markAttendance({ ...req.body, marked_by: req.user.id });
    
    // Activity Log
    const { pool } = require('../config/database');
    await pool.query(
      'INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
      [req.user.id, 'ATTENDANCE', `Marked attendance for labour ID: ${req.body.labour_id}`, req.ip]
    );
    
    res.json({ success: true, data: result, message: 'Attendance marked!' });
  } catch (err) {
    sendError(res, err);
  }
});

// Get Today's Attendance
router.get('/today', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { pool } = require('../config/database');
    // Supervisors only ever see their own site
    const site_id = req.user.role === 'SUPERVISOR' && req.user.assigned_site_id
      ? req.user.assigned_site_id
      : req.query.site_id;
    
    let query = `
      SELECT a.*, l.name, l.labour_code, lc.category_name, lc.category_code,
             s.site_name
      FROM attendance a
      JOIN labour l ON a.labour_id = l.id
      LEFT JOIN labour_categories lc ON l.category_id = lc.id
      JOIN sites s ON a.site_id = s.id
      WHERE a.date = ?
    `;
    const params = [Attendance.todayIST()];
    
    if (site_id) {
      query += ' AND a.site_id = ?';
      params.push(site_id);
    }
    
    query += ' ORDER BY l.name';
    
    const [rows] = await pool.query(query, params);
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get Today's Summary
router.get('/today-summary', authenticate, authorize('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { pool } = require('../config/database');
    
    const [result] = await pool.query(`
      SELECT 
        COUNT(*) as total_present,
        SUM(total_hajri) as total_hajri,
        SUM(company_bill) as total_company_bill,
        SUM(our_payment) as total_our_payment,
        SUM(profit) as total_profit,
        SUM(overtime_hours) as total_ot_hours
      FROM attendance
      WHERE date = ?
    `, [Attendance.todayIST()]);
    
    res.json({ success: true, data: result[0] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Morning Preset (Subah ka temporary mark)
router.post('/morning-preset', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { site_id, date } = req.body;
    const denied = accessError(req.user, site_id, date || Attendance.todayIST());
    if (denied) return res.status(403).json({ success: false, error: denied });
    const result = await Attendance.markMorningPreset(site_id, date, req.user.id);
    res.json({ success: true, count: result.count, message: 'Morning preset done!' });
  } catch (err) {
    sendError(res, err);
  }
});

// Finalize Attendance (Shaam ka final update)
router.put('/finalize', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { pool } = require('../config/database');
    const [rows] = await pool.query(
      'SELECT site_id FROM attendance WHERE labour_id = ? AND date = ?', [req.body.labour_id, req.body.date]
    );
    const denied = accessError(req.user, rows[0]?.site_id, req.body.date);
    if (denied) return res.status(403).json({ success: false, error: denied });
    await Attendance.finalizeAttendance({ ...req.body, marked_by: req.user.id });
    res.json({ success: true, message: 'Attendance finalized!' });
  } catch (err) {
    sendError(res, err);
  }
});

// Get attendance list for date & site
router.get('/list', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { date, site_id } = req.query;
    const denied = accessError(req.user, site_id, null);
    if (denied) return res.status(403).json({ success: false, error: denied });
    const attendance = await Attendance.getList(date, site_id);
    res.json({ success: true, data: attendance });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get full attendance report for a date & site
router.get('/report', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { date, site_id } = req.query;
    const denied = accessError(req.user, site_id, null);
    if (denied) return res.status(403).json({ success: false, error: denied });

    const { pool } = require('../config/database');
    
    const [report] = await pool.query(
      `SELECT l.id, l.labour_code, l.name, lc.category_name,
              a.status, a.regular_hours, a.overtime_hours, a.total_hajri,
              a.is_finalized, a.remarks
       FROM labour l
       LEFT JOIN labour_categories lc ON l.category_id = lc.id
       LEFT JOIN attendance a ON a.labour_id = l.id AND a.date = ?
       WHERE l.is_active = TRUE AND l.site_id = ?
       ORDER BY l.name ASC`,
      [date, site_id]
    );

    // Summary counts
    const summary = {
      total: report.length,
      present: report.filter(r => r.status === 'present').length,
      half_day: report.filter(r => r.status === 'half_day').length,
      absent: report.filter(r => r.status === 'absent').length,
      unmarked: report.filter(r => !r.status).length,
      finalized: report.filter(r => r.is_finalized).length,
      pending_finalize: report.filter(r => r.status && !r.is_finalized).length
    };

    res.json({ success: true, data: report, summary });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;