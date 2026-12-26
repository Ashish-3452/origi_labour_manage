const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { pool } = require('../config/database');
const Payment = require('../models/Payment');
const { writeAdvanceReceipt } = require('../utils/advanceReceiptPdf');

// A supervisor with an assigned site only sees and pays labour of that site
const supervisorSite = (user) =>
  (user.role === 'SUPERVISOR' && user.assigned_site_id ? user.assigned_site_id : null);

const sendError = (res, err) => {
  if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
  console.error('Payment error:', err);
  res.status(500).json({ success: false, error: 'Server error. Please try again.' });
};

const logActivity = (req, action, description) => pool.query(
  'INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
  [req.user.id, action, description, req.ip]
).catch((e) => console.error('Activity log error:', e.message));

// Give Advance
router.post('/advance', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const result = await Payment.giveAdvance(
      { ...req.body, created_by: req.user.id },
      supervisorSite(req.user)
    );
    await logActivity(req, 'PAYMENT', `Advance ₹${req.body.amount} to labour ID ${req.body.labour_id} (${result.receipt_no})`);
    res.json({ success: true, data: result, message: 'Advance de diya gaya!' });
  } catch (err) {
    sendError(res, err);
  }
});

// All advances (filter: labour_id). MUST be before /:id style routes.
router.get('/all-history', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const site_id = supervisorSite(req.user) || req.query.site_id || null;
    const [data, stats] = await Promise.all([
      Payment.listAdvances({ labour_id: req.query.labour_id || null, site_id }),
      Payment.advanceStats(site_id)
    ]);
    res.json({ success: true, data, stats });
  } catch (err) {
    sendError(res, err);
  }
});

// Advances of one labour
router.get('/history/:labourId', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const data = await Payment.listAdvances({ labour_id: req.params.labourId, site_id: supervisorSite(req.user) });
    res.json({ success: true, data });
  } catch (err) {
    sendError(res, err);
  }
});

// Advance receipt PDF
router.get('/advance/:id/receipt', authenticate, authorize('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'), async (req, res) => {
  try {
    const adv = await Payment.getAdvance(req.params.id);
    if (!adv) return res.status(404).json({ success: false, error: 'Advance nahi mila' });
    const site = supervisorSite(req.user);
    if (site && Number(adv.site_id) !== Number(site)) {
      return res.status(403).json({ success: false, error: 'Ye receipt aapki site ki nahi hai' });
    }

    const file = `Advance_${adv.receipt_no.replace(/\//g, '-')}_${adv.labour_code}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file}"`);
    writeAdvanceReceipt(adv, res);
  } catch (err) {
    sendError(res, err);
  }
});

// Cancel a wrong advance (admin only). The record and receipt stay, marked CANCELLED.
router.post('/advance/:id/cancel', authenticate, authorize('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    await Payment.cancelAdvance(req.params.id, req.body.reason, req.user.id);
    await logActivity(req, 'PAYMENT_CANCEL', `Advance ID ${req.params.id} cancelled: ${req.body.reason}`);
    res.json({ success: true, message: 'Advance cancel ho gaya' });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
