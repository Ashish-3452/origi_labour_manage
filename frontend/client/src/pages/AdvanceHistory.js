import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, Button, Alert, CircularProgress, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Card, CardContent, Chip, Autocomplete,
  IconButton, Tooltip, Dialog, DialogTitle, DialogContent, DialogActions
} from '@mui/material';
import { History, FileDownload, PictureAsPdf, Receipt, Share, Block, ArrowBack, Add } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { labourAPI, paymentAPI, handleAdvanceReceipt, canShareFiles } from '../services/api';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const ddmmyyyy = (d) => (d ? d.split('-').reverse().join('-') : '-');
const MODE = { CASH: 'Cash', UPI: 'UPI', BANK_TRANSFER: 'Bank' };

const currentUser = () => {
  try { return JSON.parse(localStorage.getItem('user')) || {}; } catch { return {}; }
};

const AdvanceHistory = () => {
  const navigate = useNavigate();
  const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(currentUser().role);
  const shareable = useMemo(canShareFiles, []);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState({ total_given: 0, total_recovered: 0, total_outstanding: 0 });
  const [labourList, setLabourList] = useState([]);
  const [selectedLabour, setSelectedLabour] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [cancelRow, setCancelRow] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await paymentAPI.getAllHistory(selectedLabour ? { labour_id: selectedLabour.id } : undefined);
      setHistory(res.data.data);
      setStats(res.data.stats);
    } catch (err) {
      setError('History load nahi hui');
    } finally {
      setLoading(false);
    }
  }, [selectedLabour]);

  useEffect(() => { loadHistory(); }, [loadHistory]);
  useEffect(() => { labourAPI.getAll().then((res) => setLabourList(res.data.data)).catch(() => {}); }, []);

  const receipt = async (h, action) => {
    setBusyId(h.id);
    try {
      await handleAdvanceReceipt(h.id, h.receipt_no, action);
    } catch (err) {
      if (err.name !== 'AbortError') setError('Receipt download nahi hui');
    } finally {
      setBusyId(null);
    }
  };

  const confirmCancel = async () => {
    if (cancelReason.trim().length < 3) { setError('Cancel ka kaaran likhiye'); return; }
    try {
      await paymentAPI.cancelAdvance(cancelRow.id, cancelReason.trim());
      setSuccess(`${cancelRow.receipt_no} cancel ho gaya. ${cancelRow.name} ka baaki advance ${money(cancelRow.amount)} kam ho gaya.`);
      setCancelRow(null);
      setCancelReason('');
      loadHistory();
    } catch (err) {
      setError(err.response?.data?.error || 'Cancel nahi hua');
    }
  };

  const exportRows = () => history.map((h, idx) => ({
    'S.No': idx + 1,
    'Date': ddmmyyyy(h.payment_date),
    'Receipt No': h.receipt_no,
    'Labour': h.name,
    'Code': h.labour_code,
    'Site': h.site_name || '-',
    'Amount': Number(h.amount),
    'Purpose': h.purpose || h.remarks || '-',
    'Mode': MODE[h.payment_mode] || h.payment_mode,
    'Status': h.status === 'CANCELLED' ? `Cancelled (${h.cancel_reason || ''})` : 'Paid',
    'Given By': h.given_by_name || '-'
  }));

  const handleExportExcel = () => {
    if (!history.length) return;
    const ws = XLSX.utils.json_to_sheet(exportRows());
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Advance History');
    XLSX.writeFile(wb, `Advance_History_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleExportPDF = () => {
    if (!history.length) return;
    const doc = new jsPDF('l');
    doc.setFontSize(16);
    doc.setTextColor(26, 35, 126);
    doc.text('Advance Payment History', 14, 15);
    doc.setFontSize(10);
    doc.setTextColor(80);
    doc.text(`Generated: ${new Date().toLocaleString('en-IN')}${selectedLabour ? `  |  Labour: ${selectedLabour.name}` : ''}`, 14, 22);
    const rows = exportRows();
    autoTable(doc, {
      startY: 28,
      head: [['#', 'Date', 'Receipt', 'Labour', 'Code', 'Site', 'Amount', 'Purpose', 'Mode', 'Status']],
      body: rows.map((r) => [r['S.No'], r.Date, r['Receipt No'], r.Labour, r.Code, r.Site,
        `Rs.${r.Amount.toLocaleString('en-IN')}`, r.Purpose, r.Mode, r.Status]),
      theme: 'grid',
      headStyles: { fillColor: [26, 35, 126], textColor: 255, fontSize: 9 },
      bodyStyles: { fontSize: 8 },
      alternateRowStyles: { fillColor: [245, 245, 245] },
    });
    doc.save(`Advance_History_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const card = (label, value, bg, color) => (
    <Grid item xs={12} sm={4}>
      <Card sx={{ bgcolor: bg }}>
        <CardContent>
          <Typography variant="body2" color={color}>{label}</Typography>
          <Typography variant="h5" fontWeight="bold">{money(value)}</Typography>
        </CardContent>
      </Card>
    </Grid>
  );

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 1200, mx: 'auto', p: { xs: 1, sm: 2, md: 3 }, borderRadius: 3 }}>

        <Box sx={{ display: 'flex', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 1 }}>
          <Button startIcon={<ArrowBack />} onClick={() => navigate('/dashboard')}>Back</Button>
          <History sx={{ fontSize: 30, color: '#1a376e' }} />
          <Typography variant="h5" fontWeight="bold" sx={{ flexGrow: 1 }}>Advance History</Typography>
          <Button variant="contained" startIcon={<Add />} onClick={() => navigate('/payments/advance')}>Naya Advance</Button>
          <Button variant="contained" color="success" startIcon={<FileDownload />}
            onClick={handleExportExcel} disabled={!history.length}>Excel</Button>
          <Button variant="contained" color="error" startIcon={<PictureAsPdf />}
            onClick={handleExportPDF} disabled={!history.length}>PDF</Button>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}

        <Grid container spacing={2} sx={{ mb: 3 }}>
          {card('Kul Advance Diya', stats.total_given, '#e3f2fd', 'primary')}
          {card('Wapas Kata (Settlement mein)', stats.total_recovered, '#e8f5e9', 'success.main')}
          {card('Baaki Advance', stats.total_outstanding, '#ffebee', 'error')}
        </Grid>

        <Grid container spacing={2} sx={{ mb: 2 }} alignItems="center">
          <Grid item xs={12} sm={6}>
            <Autocomplete
              options={labourList}
              value={selectedLabour}
              onChange={(_, v) => setSelectedLabour(v)}
              getOptionLabel={(l) => `${l.name} (${l.labour_code})`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Labour se filter karein" />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Typography variant="body2" color="text.secondary">
              <strong>{history.length}</strong> records
              {selectedLabour && <> · Baaki advance: <b>{money(selectedLabour.balance_due)}</b></>}
            </Typography>
          </Grid>
        </Grid>

        {loading ? (
          <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>
        ) : history.length > 0 ? (
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: '#f5f5f5' }}>
                  <TableCell>Date</TableCell>
                  <TableCell>Receipt No</TableCell>
                  <TableCell>Labour</TableCell>
                  <TableCell>Site</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell>Purpose</TableCell>
                  <TableCell>Mode</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="center">Receipt</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {history.map((h) => {
                  const cancelled = h.status === 'CANCELLED';
                  return (
                    <TableRow key={h.id} hover sx={cancelled ? { opacity: 0.6 } : undefined}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{ddmmyyyy(h.payment_date)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{h.receipt_no}</TableCell>
                      <TableCell>{h.name}<Typography variant="caption" display="block" color="text.secondary">{h.labour_code}</Typography></TableCell>
                      <TableCell>{h.site_name || '-'}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold', textDecoration: cancelled ? 'line-through' : 'none' }}>
                        {money(h.amount)}
                      </TableCell>
                      <TableCell>{h.purpose || h.remarks || '-'}</TableCell>
                      <TableCell>{MODE[h.payment_mode] || h.payment_mode}</TableCell>
                      <TableCell>
                        {cancelled ? (
                          <Tooltip title={`Kaaran: ${h.cancel_reason || '-'}${h.cancelled_by_name ? ` · ${h.cancelled_by_name}` : ''}`}>
                            <Chip size="small" color="error" label="Cancelled" />
                          </Tooltip>
                        ) : <Chip size="small" color="success" label="Paid" />}
                      </TableCell>
                      <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title="Receipt Download">
                          <span>
                            <IconButton size="small" color="primary" disabled={busyId === h.id} onClick={() => receipt(h, 'download')}>
                              <Receipt fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        {shareable && (
                          <Tooltip title="Share">
                            <span>
                              <IconButton size="small" color="success" disabled={busyId === h.id} onClick={() => receipt(h, 'share')}>
                                <Share fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                        {isAdmin && !cancelled && (
                          <Tooltip title="Galat entry? Cancel karein">
                            <IconButton size="small" color="error" onClick={() => { setCancelRow(h); setCancelReason(''); }}>
                              <Block fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Typography align="center" color="text.secondary" sx={{ py: 4 }}>
            Koi advance nahi mila
          </Typography>
        )}
      </Paper>

      <Dialog open={!!cancelRow} onClose={() => setCancelRow(null)} fullWidth maxWidth="xs">
        <DialogTitle>Advance cancel karein?</DialogTitle>
        <DialogContent>
          {cancelRow && (
            <Typography variant="body2" sx={{ mb: 2 }}>
              {cancelRow.receipt_no} · <b>{cancelRow.name}</b> · <b>{money(cancelRow.amount)}</b><br />
              Entry delete nahi hogi. Receipt par "CANCELLED" lag jaayega aur labour ka baaki advance kam ho jaayega.
            </Typography>
          )}
          <TextField fullWidth autoFocus label="Cancel ka kaaran *" value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)} placeholder="Jaise: Galat amount daala tha" />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelRow(null)}>Ruko</Button>
          <Button color="error" variant="contained" onClick={confirmCancel}>Cancel Karein</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default AdvanceHistory;
