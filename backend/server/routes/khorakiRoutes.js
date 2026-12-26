const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { pool } = require('../config/database');
const Khoraki = require('../models/Khoraki');

const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const yesterdayIST = () => {
  const d = new Date(`${todayIST()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

// Supervisors: own site only, and only today's or yesterday's khoraki
const accessError = (user, site_id, date) => {
  if (user.role !== 'SUPERVISOR') return null;
  if (user.assigned_site_id && Number(site_id) !== Number(user.assigned_site_id)) {
    return 'Aap sirf apni site ki khoraki de sakte hain';
  }
  if (date && date !== todayIST() && date !== yesterdayIST()) {
    return 'Supervisor sirf aaj aur kal ki khoraki bhar sakta hai. Purani entry Admin badlega.';
  }
  return null;
};

const sendError = (res, err) => {
  if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
  console.error('Khoraki error:', err);
  res.status(500).json({ success: false, error: 'Server error. Please try again.' });
};

// Entry screen: site labour with the date's khoraki and their last khoraki
router.get('/sheet', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { site_id, date } = req.query;
    if (!site_id || !date) return res.status(400).json({ success: false, error: 'site_id aur date chahiye' });
    const siteErr = accessError(req.user, site_id, null);
    if (siteErr) return res.status(403).json({ success: false, error: siteErr });

    const rows = await Khoraki.getSheet(site_id, date);
    res.json({
      success: true,
      data: rows,
      can_edit: !accessError(req.user, site_id, date) && date <= todayIST(),
      today: todayIST(),
      default_amount: Khoraki.DEFAULT_KHORAKI
    });
  } catch (err) {
    sendError(res, err);
  }
});

// Save a site's khoraki for one date. Amount 0 removes an entry.
router.post('/batch-save', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const { site_id, date, entries } = req.body;
    const accErr = accessError(req.user, site_id, date);
    if (accErr) return res.status(403).json({ success: false, error: accErr });

    const result = await Khoraki.saveBatch({ site_id, date, entries, given_by: req.user.id });
    pool.query(
      'INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
      [req.user.id, 'KHORAKI', `Khoraki ${date}, site ${site_id}: ${result.saved} labour, ₹${result.total}`, req.ip]
    ).catch((e) => console.error('Activity log error:', e.message));

    const parts = [`${result.saved} labour ki khoraki save ho gayi (₹${result.total.toLocaleString('en-IN')})`];
    if (result.removed) parts.push(`${result.removed} entry hatayi gayi`);
    res.json({ success: true, data: result, message: parts.join(', ') });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
