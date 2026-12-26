const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { pool } = require('../config/database');
const Settlement = require('../models/Settlement');
const { writeSettlementReceipt } = require('../utils/settlementReceiptPdf');

// Balances and settlements are for admins only
const adminOnly = [authenticate, authorize('SUPER_ADMIN', 'ADMIN')];

const sendError = (res, err) => {
  if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
  console.error('Settlement error:', err);
  res.status(500).json({ success: false, error: 'Server error. Please try again.' });
};

const logActivity = (req, action, description) => pool.query(
  'INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
  [req.user.id, action, description, req.ip]
).catch((e) => console.error('Activity log error:', e.message));

// Live balance of every labour (optionally one site)
router.get('/balances', ...adminOnly, async (req, res) => {
  try {
    const data = await Settlement.listBalances(req.query.site_id || null);
    const totals = data.reduce((t, r) => {
      if (r.net > 0) t.to_pay += r.net;
      else t.to_receive += -r.net;
      return t;
    }, { to_pay: 0, to_receive: 0 });
    res.json({ success: true, data, totals });
  } catch (err) {
    sendError(res, err);
  }
});

// Live account of one labour, with the rows behind it
router.get('/balance/:labourId', ...adminOnly, async (req, res) => {
  try {
    const data = await Settlement.getBalance(req.params.labourId, req.query.upto || undefined);
    res.json({ success: true, data });
  } catch (err) {
    sendError(res, err);
  }
});

// Settlement list (filters: labour_id, site_id)
router.get('/', ...adminOnly, async (req, res) => {
  try {
    const data = await Settlement.list({ labour_id: req.query.labour_id || null, site_id: req.query.site_id || null });
    res.json({ success: true, data });
  } catch (err) {
    sendError(res, err);
  }
});

// Do a settlement
router.post('/', ...adminOnly, async (req, res) => {
  try {
    const result = await Settlement.settle({ ...req.body, created_by: req.user.id });
    await logActivity(req, 'SETTLEMENT',
      `Settlement ${result.receipt_no} for labour ID ${req.body.labour_id}: net ₹${result.net}, paid ₹${result.paid}, received ₹${result.received}, closing ₹${result.closing_balance}`);
    res.json({ success: true, data: result, message: 'Settlement ho gaya!' });
  } catch (err) {
    sendError(res, err);
  }
});

// Settlement receipt PDF
router.get('/:id/receipt', ...adminOnly, async (req, res) => {
  try {
    const st = await Settlement.get(req.params.id);
    if (!st) return res.status(404).json({ success: false, error: 'Settlement nahi mila' });
    const file = `Settlement_${st.receipt_no.replace(/\//g, '-')}_${st.labour_code}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file}"`);
    writeSettlementReceipt(st, res);
  } catch (err) {
    sendError(res, err);
  }
});

// Cancel a wrong settlement (the labour's latest one only)
router.post('/:id/cancel', ...adminOnly, async (req, res) => {
  try {
    await Settlement.cancel(req.params.id, req.body.reason, req.user.id);
    await logActivity(req, 'SETTLEMENT_CANCEL', `Settlement ID ${req.params.id} cancelled: ${req.body.reason}`);
    res.json({ success: true, message: 'Settlement cancel ho gaya. Uska hisaab wapas balance mein aa gaya.' });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
