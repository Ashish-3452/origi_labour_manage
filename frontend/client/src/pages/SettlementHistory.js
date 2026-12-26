import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, MenuItem, Button, Alert, CircularProgress,
  Chip, Stack, IconButton, Dialog, DialogTitle, DialogContent, DialogActions, Tooltip, Autocomplete
} from '@mui/material';
import { ArrowBack, Handshake, PictureAsPdf, Share, Cancel, AccountBalanceWallet } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { siteAPI, labourAPI, settlementAPI, handleSettlementReceipt, canShareFiles } from '../services/api';

const money = (n) => `₹${Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const niceDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');

const SettlementHistory = () => {
  const navigate = useNavigate();
  const shareable = useMemo(canShareFiles, []);

  const [sites, setSites] = useState([]);
  const [labours, setLabours] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [labour, setLabour] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    siteAPI.getAll().then((res) => setSites(res.data.data)).catch(() => {});
    labourAPI.getAll().then((res) => setLabours(res.data.data || [])).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (siteId) params.site_id = siteId;
      if (labour) params.labour_id = labour.id;
      const res = await settlementAPI.list(params);
      setRows(res.data.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Settlement list load nahi hui');
    } finally {
      setLoading(false);
    }
  }, [siteId, labour]);

  useEffect(() => { load(); }, [load]);

  const receipt = async (r, action) => {
    try {
      await handleSettlementReceipt(r.id, r.receipt_no, action);
    } catch {
      setError('Receipt download nahi hui');
    }
  };

  const doCancel = async () => {
    setCancelling(true);
    try {
      const res = await settlementAPI.cancel(cancelRow.id, reason);
      setSuccess(res.data.message);
      setCancelRow(null);
      setReason('');
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Cancel nahi hua');
      setCancelRow(null);
    } finally {
      setCancelling(false);
    }
  };

  const valid = rows.filter((r) => r.status === 'DONE');
  const totalPaid = valid.reduce((s, r) => s + Number(r.paid_to_labour), 0);
  const totalReceived = valid.reduce((s, r) => s + Number(r.received_from_labour), 0);

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 1000, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2, gap: 1, flexWrap: 'wrap' }}>
          <IconButton onClick={() => navigate(-1)}><ArrowBack /></IconButton>
          <Handshake sx={{ color: '#1a237e' }} />
          <Typography variant="h5" fontWeight="bold" sx={{ flex: 1 }}>Settlement History</Typography>
          <Button size="small" startIcon={<AccountBalanceWallet />} onClick={() => navigate('/labour/balance')}>
            Labour Balance
          </Button>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}

        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={7}>
            <Autocomplete size="small" options={labours} value={labour} onChange={(_, v) => setLabour(v)}
              getOptionLabel={(o) => `${o.name} (${o.labour_code})`}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              renderInput={(p) => <TextField {...p} label="Labour (sab ke liye khaali chhodein)" />} />
          </Grid>
          <Grid item xs={12} sm={5}>
            <TextField fullWidth size="small" select label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <MenuItem value="">Sabhi sites</MenuItem>
              {sites.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.site_name}</MenuItem>)}
            </TextField>
          </Grid>
        </Grid>

        <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Chip label={`Settlements: ${valid.length}`} />
          <Chip color="success" label={`Labour ko diya: ${money(totalPaid)}`} />
          <Chip color="error" label={`Labour se mila: ${money(totalReceived)}`} />
        </Stack>

        {loading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}
        {!loading && rows.length === 0 && (
          <Typography align="center" color="text.secondary" sx={{ py: 4 }}>Abhi koi settlement nahi hua</Typography>
        )}

        <Stack spacing={1}>
          {!loading && rows.map((r) => {
            const cancelled = r.status === 'CANCELLED';
            const closing = Number(r.closing_balance);
            return (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5, opacity: cancelled ? 0.65 : 1 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight="bold">
                      {r.name} <Typography component="span" variant="caption" color="text.secondary">({r.labour_code})</Typography>
                    </Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.receipt_no} · {niceDate(r.settlement_date)}{r.site_name ? ` · ${r.site_name}` : ''}
                    </Typography>
                    <Typography variant="caption" display="block">
                      Kamaai {money(r.wages)} − Khoraki {money(r.khoraki_total)} − Advance {money(r.advance_total)}
                      {Number(r.opening_balance) !== 0 && ` ${Number(r.opening_balance) > 0 ? '+' : '−'} Pichhla ${money(r.opening_balance)}`}
                    </Typography>
                    <Typography variant="caption" display="block" fontWeight="bold">
                      {Number(r.paid_to_labour) > 0 && `Diya ${money(r.paid_to_labour)}`}
                      {Number(r.received_from_labour) > 0 && `Mila ${money(r.received_from_labour)}`}
                      {closing !== 0 && (
                        <span style={{ color: closing > 0 ? '#2e7d32' : '#c62828' }}>
                          {' '}· {closing > 0 ? `Baaki ${money(closing)}` : `Dues ${money(closing)}`}
                        </span>
                      )}
                      {r.labour_left ? ' · Kaam chhoda' : ''}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    {cancelled ? (
                      <Tooltip title={`${r.cancel_reason || ''}${r.cancelled_by_name ? ` (${r.cancelled_by_name})` : ''}`}>
                        <Chip size="small" color="error" label="Cancelled" />
                      </Tooltip>
                    ) : (
                      <Chip size="small" color="success" label="Done" />
                    )}
                    <Tooltip title="Receipt"><IconButton size="small" onClick={() => receipt(r, 'download')}><PictureAsPdf /></IconButton></Tooltip>
                    {shareable && (
                      <Tooltip title="Share"><IconButton size="small" color="success" onClick={() => receipt(r, 'share')}><Share /></IconButton></Tooltip>
                    )}
                    {!cancelled && (
                      <Tooltip title="Cancel"><IconButton size="small" color="error" onClick={() => setCancelRow(r)}><Cancel /></IconButton></Tooltip>
                    )}
                  </Box>
                </Box>
              </Paper>
            );
          })}
        </Stack>
      </Paper>

      <Dialog open={!!cancelRow} onClose={() => !cancelling && setCancelRow(null)} fullWidth maxWidth="xs">
        <DialogTitle>Settlement cancel karein?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {cancelRow?.receipt_no} ({cancelRow?.name}) cancel hoga. Uski attendance, khoraki aur advance wapas
            balance mein aa jayenge. Sirf labour ka aakhri settlement cancel ho sakta hai.
          </Typography>
          <TextField fullWidth autoFocus label="Cancel karne ka kaaran" value={reason} onChange={(e) => setReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelRow(null)} disabled={cancelling}>Nahi</Button>
          <Button color="error" variant="contained" onClick={doCancel} disabled={cancelling || reason.trim().length < 3}>
            Haan, cancel karo
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default SettlementHistory;
