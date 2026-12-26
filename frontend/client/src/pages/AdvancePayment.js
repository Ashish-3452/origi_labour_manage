import React, { useState, useEffect, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, MenuItem, Button, Alert, CircularProgress,
  Autocomplete, InputAdornment, Dialog, DialogTitle, DialogContent, DialogActions, Stack
} from '@mui/material';
import { Payment, ArrowBack, PictureAsPdf, Share, History, Add } from '@mui/icons-material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { labourAPI, paymentAPI, handleAdvanceReceipt, canShareFiles } from '../services/api';

const PURPOSES = ['Ghar bhejne ke liye', 'Ilaaj / Dawai', 'Shaadi', 'Tyohar', 'Kiraya', 'Kharcha', 'Safar / Ghar jaana'];

const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const EMPTY = { labour: null, amount: '', purpose: '', payment_mode: 'CASH', transaction_ref: '', payment_date: localToday() };

const AdvancePayment = () => {
  const navigate = useNavigate();
  const shareable = useMemo(canShareFiles, []);
  const [labour, setLabour] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [done, setDone] = useState(null); // { id, receipt_no, name, amount }
  const [error, setError] = useState('');

  const [searchParams] = useSearchParams();
  const preselectId = searchParams.get('labour_id');

  const loadLabour = () => labourAPI.getAll()
    .then((res) => {
      setLabour(res.data.data);
      // Opened from Labour Balance with ?labour_id=: pick that labour
      const pick = preselectId && res.data.data.find((l) => String(l.id) === String(preselectId));
      if (pick) setForm((f) => (f.labour ? f : { ...f, labour: pick }));
    })
    .catch(() => setError('Labour list load nahi hui'));

  useEffect(() => { loadLabour(); }, []);

  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setError(''); };

  const validate = () => {
    if (!form.labour) return 'Labour chuniye';
    const amt = Number(form.amount);
    if (!(amt > 0)) return 'Amount 0 se zyada daaliye';
    if (form.purpose.trim().length < 2) return 'Advance ka kaaran likhiye';
    if (!form.payment_date) return 'Date chuniye';
    return null;
  };

  const askConfirm = (e) => {
    e.preventDefault();
    const msg = validate();
    if (msg) { setError(msg); return; }
    setConfirmOpen(true);
  };

  const submit = async () => {
    setConfirmOpen(false);
    setLoading(true);
    setError('');
    try {
      const res = await paymentAPI.giveAdvance({
        labour_id: form.labour.id,
        amount: Number(form.amount),
        purpose: form.purpose.trim(),
        payment_mode: form.payment_mode,
        transaction_ref: form.payment_mode === 'CASH' ? null : form.transaction_ref,
        payment_date: form.payment_date
      });
      setDone({ ...res.data.data, name: form.labour.name, amount: Number(form.amount) });
      loadLabour(); // refresh balances
    } catch (err) {
      setError(err.response?.data?.error || 'Advance save nahi hua');
    } finally {
      setLoading(false);
    }
  };

  const receipt = async (action) => {
    setReceiptBusy(true);
    try {
      await handleAdvanceReceipt(done.id, done.receipt_no, action);
    } catch (err) {
      if (err.name !== 'AbortError') setError('Receipt download nahi hui. History page se dobara try karein.');
    } finally {
      setReceiptBusy(false);
    }
  };

  const newAdvance = () => { setDone(null); setForm({ ...EMPTY, payment_date: localToday() }); };

  const balance = form.labour ? Number(form.labour.balance_due || 0) : 0;

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 600, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>

        <Box sx={{ display: 'flex', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 1 }}>
          <Button startIcon={<ArrowBack />} onClick={() => navigate('/dashboard')}>Back</Button>
          <Payment sx={{ fontSize: 30, color: '#1976d2' }} />
          <Typography variant="h5" fontWeight="bold" sx={{ flexGrow: 1 }}>Advance Dein</Typography>
          <Button size="small" startIcon={<History />} onClick={() => navigate('/payments/history')}>History</Button>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

        {done ? (
          <Box sx={{ textAlign: 'center' }}>
            <Alert severity="success" sx={{ mb: 2, textAlign: 'left' }}>
              <b>{done.name}</b> ko <b>{money(done.amount)}</b> advance de diya gaya.<br />
              Receipt No: <b>{done.receipt_no}</b>
            </Alert>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Receipt print karke labour ka sign ya angootha lagwa lijiye. Yahi advance ka saboot hai.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="center">
              <Button variant="contained" color="error" startIcon={<PictureAsPdf />}
                disabled={receiptBusy} onClick={() => receipt('download')}>
                Receipt Download
              </Button>
              {shareable && (
                <Button variant="contained" color="success" startIcon={<Share />}
                  disabled={receiptBusy} onClick={() => receipt('share')}>
                  Share (WhatsApp)
                </Button>
              )}
              <Button variant="outlined" startIcon={<Add />} onClick={newAdvance}>Naya Advance</Button>
            </Stack>
          </Box>
        ) : (
          <form onSubmit={askConfirm} noValidate>
            <Grid container spacing={2}>
              <Grid item xs={12}>
                <Autocomplete
                  options={labour}
                  value={form.labour}
                  onChange={(_, v) => set({ labour: v })}
                  getOptionLabel={(l) => `${l.name} (${l.labour_code})`}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderOption={(props, l) => (
                    <li {...props} key={l.id}>
                      <Box>
                        <Typography>{l.name} ({l.labour_code})</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {l.site_name || '-'} · Baaki advance: {money(l.balance_due)}
                        </Typography>
                      </Box>
                    </li>
                  )}
                  renderInput={(params) => <TextField {...params} label="Labour (naam ya code likhein) *" />}
                />
                {form.labour && (
                  <Typography variant="body2" sx={{ mt: 0.5 }} color={balance > 0 ? 'warning.main' : 'text.secondary'}>
                    Pehle se baaki advance: <b>{money(balance)}</b> · Site: {form.labour.site_name || '-'}
                  </Typography>
                )}
              </Grid>

              <Grid item xs={12} sm={6}>
                <TextField fullWidth label="Amount *" type="number" value={form.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                  inputProps={{ min: 1, step: '1', inputMode: 'decimal' }}
                  InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth type="date" label="Date *" value={form.payment_date}
                  onChange={(e) => set({ payment_date: e.target.value })}
                  inputProps={{ max: localToday() }} InputLabelProps={{ shrink: true }} />
              </Grid>

              <Grid item xs={12}>
                <Autocomplete
                  freeSolo
                  options={PURPOSES}
                  inputValue={form.purpose}
                  onInputChange={(_, v) => set({ purpose: v })}
                  renderInput={(params) => <TextField {...params} label="Kaaran (Purpose) *" placeholder="Jaise: Ghar bhejne ke liye" />}
                />
              </Grid>

              <Grid item xs={12} sm={form.payment_mode === 'CASH' ? 12 : 6}>
                <TextField fullWidth select label="Payment Mode" value={form.payment_mode}
                  onChange={(e) => set({ payment_mode: e.target.value })}>
                  <MenuItem value="CASH">Cash</MenuItem>
                  <MenuItem value="UPI">UPI</MenuItem>
                  <MenuItem value="BANK_TRANSFER">Bank Transfer</MenuItem>
                </TextField>
              </Grid>
              {form.payment_mode !== 'CASH' && (
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth label="Transaction / UTR No" value={form.transaction_ref}
                    onChange={(e) => set({ transaction_ref: e.target.value })} />
                </Grid>
              )}

              <Grid item xs={12}>
                <Button type="submit" variant="contained" fullWidth size="large"
                  disabled={loading} sx={{ py: 1.5, borderRadius: 2 }}>
                  {loading ? <CircularProgress size={24} color="inherit" /> : '💰 Advance Dein'}
                </Button>
              </Grid>
            </Grid>
          </form>
        )}
      </Paper>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>Advance confirm karein</DialogTitle>
        <DialogContent>
          {form.labour && (
            <Typography>
              <b>{form.labour.name}</b> ({form.labour.labour_code}) ko <b>{money(form.amount)}</b> advance
              ({form.payment_mode === 'BANK_TRANSFER' ? 'Bank' : form.payment_mode}) dein?
              <br />Kaaran: {form.purpose}
              <br />Iske baad baaki advance: <b>{money(balance + Number(form.amount || 0))}</b>
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Ruko</Button>
          <Button variant="contained" onClick={submit}>Haan, dein</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default AdvancePayment;
