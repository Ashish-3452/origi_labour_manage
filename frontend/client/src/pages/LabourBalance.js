import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, MenuItem, Button, Alert, CircularProgress,
  Chip, Stack, InputAdornment, IconButton, Dialog, DialogTitle, DialogContent, DialogActions,
  Divider, Accordion, AccordionSummary, AccordionDetails, FormControlLabel, Checkbox,
  Switch, useMediaQuery, useTheme
} from '@mui/material';
import {
  ArrowBack, AccountBalanceWallet, Search, ExpandMore, Payment, Handshake, Close,
  PictureAsPdf, Share, History, Warning
} from '@mui/icons-material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { siteAPI, settlementAPI, handleSettlementReceipt, canShareFiles } from '../services/api';

const money = (n) => `₹${Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const niceDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

// Positive = we have to pay the labour, negative = labour owes us
const NetText = ({ net, size = 'h5' }) => {
  const n = Number(net || 0);
  if (n === 0) return <Typography variant={size} fontWeight="bold" color="text.secondary">Hisaab barabar</Typography>;
  return (
    <Box sx={{ textAlign: 'right' }}>
      <Typography variant={size} fontWeight="bold" color={n > 0 ? 'success.main' : 'error.main'}>{money(n)}</Typography>
      <Typography variant="caption" color={n > 0 ? 'success.main' : 'error.main'}>
        {n > 0 ? 'Labour ko dena hai' : 'Labour se lena hai (dues)'}
      </Typography>
    </Box>
  );
};

const Row = ({ label, value, sign, bold, color }) => (
  <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.6 }}>
    <Typography variant="body2" fontWeight={bold ? 'bold' : 'normal'} color={color}>{label}</Typography>
    <Typography variant="body2" fontWeight={bold ? 'bold' : 'normal'} color={color}>
      {sign}{money(value)}
    </Typography>
  </Box>
);

const LabourBalance = () => {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const [searchParams, setSearchParams] = useSearchParams();
  const shareable = useMemo(canShareFiles, []);

  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [list, setList] = useState([]);
  const [totals, setTotals] = useState({ to_pay: 0, to_receive: 0 });
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Detail
  const [openId, setOpenId] = useState(searchParams.get('labour_id') || null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  // Settle form
  const [settleOpen, setSettleOpen] = useState(false);
  const [form, setForm] = useState({});
  const [preview, setPreview] = useState(null);
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    siteAPI.getAll().then((res) => setSites(res.data.data)).catch(() => {});
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await settlementAPI.getBalances(siteId ? { site_id: siteId } : {});
      setList(res.data.data);
      setTotals(res.data.totals);
    } catch (err) {
      setError(err.response?.data?.error || 'Balance load nahi hua');
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => { loadList(); }, [loadList]);

  const loadDetail = useCallback(async (id) => {
    if (!id) return;
    setDetailLoading(true);
    setDetailError('');
    try {
      const res = await settlementAPI.getBalance(id);
      setDetail(res.data.data);
    } catch (err) {
      setDetail(null);
      setDetailError(err.response?.data?.error || 'Hisaab load nahi hua');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => { if (openId) loadDetail(openId); }, [openId, loadDetail]);

  const openDetail = (id) => {
    setOpenId(String(id));
    setSearchParams({ labour_id: id });
  };

  const closeDetail = () => {
    setOpenId(null);
    setDetail(null);
    setSearchParams({});
  };

  // ---------- Settlement ----------
  const startSettle = () => {
    setForm({
      settlement_date: localToday(),
      amount: detail.net > 0 ? String(detail.net) : '',
      payment_mode: 'CASH', transaction_ref: '', remarks: '', labour_left: false
    });
    setPreview(detail);
    setSettleError('');
    setDone(null);
    setSettleOpen(true);
  };

  // Changing the date changes what is counted, so reload the figures
  const changeSettleDate = async (date) => {
    setForm((f) => ({ ...f, settlement_date: date }));
    if (!date) return;
    try {
      const res = await settlementAPI.getBalance(detail.labour.id, { upto: date });
      setPreview(res.data.data);
      setForm((f) => ({ ...f, amount: res.data.data.net > 0 ? String(res.data.data.net) : '' }));
    } catch (err) {
      setSettleError(err.response?.data?.error || 'Hisaab load nahi hua');
    }
  };

  const net = preview ? Number(preview.net) : 0;
  const amount = round2(form.amount);
  const closing = net > 0 ? round2(net - amount) : round2(net + amount);
  const amountError =
    form.amount !== '' && (!Number.isFinite(amount) || amount < 0) ? 'Amount sahi nahi hai'
      : amount > Math.abs(net) ? `Zyada se zyada ${money(net)}` : '';
  const nothingNew = preview && !preview.wages && !preview.khoraki_total && !preview.advance_total && !preview.days_worked;

  const handleSettle = async () => {
    setSettling(true);
    setSettleError('');
    try {
      const res = await settlementAPI.settle({
        labour_id: detail.labour.id,
        settlement_date: form.settlement_date,
        paid_amount: net > 0 ? amount : 0,
        received_amount: net < 0 ? amount : 0,
        payment_mode: form.payment_mode,
        transaction_ref: form.payment_mode !== 'CASH' ? form.transaction_ref : '',
        remarks: form.remarks,
        labour_left: form.labour_left,
        expected_net: net
      });
      setDone(res.data.data);
      loadDetail(detail.labour.id);
      loadList();
    } catch (err) {
      setSettleError(err.response?.data?.error || 'Settlement nahi hua');
    } finally {
      setSettling(false);
    }
  };

  const receipt = async (action) => {
    try {
      await handleSettlementReceipt(done.id, done.receipt_no, action);
    } catch {
      setSettleError('Receipt download nahi hui');
    }
  };

  // ---------- List ----------
  const q = search.trim().toLowerCase();
  const visible = list.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || String(r.labour_code).toLowerCase().includes(q) || String(r.mobile || '').includes(q)) &&
    (!onlyPending || r.net !== 0));

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 900, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2, gap: 1, flexWrap: 'wrap' }}>
          <IconButton onClick={() => navigate('/dashboard')}><ArrowBack /></IconButton>
          <AccountBalanceWallet sx={{ color: '#1a237e' }} />
          <Typography variant="h5" fontWeight="bold" sx={{ flex: 1 }}>Labour Balance</Typography>
          <Button size="small" startIcon={<History />} onClick={() => navigate('/settlements/history')}>
            Settlement History
          </Button>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={6}>
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: '#e8f5e9' }}>
              <Typography variant="caption">Labour ko dena hai</Typography>
              <Typography variant="h6" fontWeight="bold" color="success.main">{money(totals.to_pay)}</Typography>
            </Paper>
          </Grid>
          <Grid item xs={6}>
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: '#ffebee' }}>
              <Typography variant="caption">Labour se lena hai</Typography>
              <Typography variant="h6" fontWeight="bold" color="error.main">{money(totals.to_receive)}</Typography>
            </Paper>
          </Grid>
        </Grid>

        <Grid container spacing={1.5} sx={{ mb: 1 }}>
          <Grid item xs={12} sm={7}>
            <TextField fullWidth size="small" placeholder="Naam, code ya mobile" value={search} autoFocus={!isMobile}
              onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }} />
          </Grid>
          <Grid item xs={12} sm={5}>
            <TextField fullWidth size="small" select label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <MenuItem value="">Sabhi sites</MenuItem>
              {sites.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.site_name}</MenuItem>)}
            </TextField>
          </Grid>
        </Grid>
        <FormControlLabel sx={{ mb: 1 }}
          control={<Switch checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />}
          label="Sirf jinka hisaab baaki hai" />

        {loading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}
        {!loading && visible.length === 0 && (
          <Typography align="center" color="text.secondary" sx={{ py: 4 }}>Koi labour nahi mila</Typography>
        )}

        <Stack spacing={1}>
          {!loading && visible.map((r) => (
            <Paper key={r.id} variant="outlined" onClick={() => openDetail(r.id)}
              sx={{
                p: 1.5, cursor: 'pointer', '&:hover': { bgcolor: '#fafafa' },
                borderLeft: `5px solid ${r.net > 0 ? '#4caf50' : r.net < 0 ? '#f44336' : '#bdbdbd'}`
              }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight="bold" noWrap>
                    {r.name} {!r.is_active && <Chip size="small" label="Inactive" sx={{ ml: 0.5 }} />}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {r.labour_code}{r.site_name ? ` · ${r.site_name}` : ''}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Kamaai {money(r.wages)} · Khoraki {money(r.khoraki_total)} · Advance {money(r.advance_total)}
                  </Typography>
                  {r.draft_days > 0 && (
                    <Typography variant="caption" color="warning.main" display="block">
                      {r.draft_days} din attendance draft
                    </Typography>
                  )}
                </Box>
                <NetText net={r.net} size="h6" />
              </Box>
            </Paper>
          ))}
        </Stack>
      </Paper>

      {/* ---------- Labour detail ---------- */}
      <Dialog open={!!openId} onClose={closeDetail} fullScreen={isMobile} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h6" fontWeight="bold" noWrap>{detail?.labour.name || 'Hisaab'}</Typography>
            {detail && (
              <Typography variant="caption" color="text.secondary">
                {detail.labour.labour_code}{detail.labour.site_name ? ` · ${detail.labour.site_name}` : ''}
                {detail.labour.mobile ? ` · ${detail.labour.mobile}` : ''}
              </Typography>
            )}
          </Box>
          <IconButton onClick={closeDetail}><Close /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {detailLoading && !detail && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}
          {detailError && <Alert severity="error">{detailError}</Alert>}
          {detail && (
            <>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, bgcolor: detail.net > 0 ? '#e8f5e9' : detail.net < 0 ? '#ffebee' : '#f5f5f5' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">Abhi ka balance</Typography>
                  <NetText net={detail.net} />
                </Box>
              </Paper>

              <Typography variant="caption" color="text.secondary">
                {detail.last_settlement
                  ? `Pichhla settlement: ${niceDate(detail.last_settlement.settlement_date)} (${detail.last_settlement.receipt_no})`
                  : 'Abhi tak koi settlement nahi hua'}
              </Typography>
              <Box sx={{ mt: 1 }}>
                {detail.opening_balance !== 0 && (
                  <Row label={detail.opening_balance > 0 ? 'Pichhla baaki (dena tha)' : 'Pichhla dues (lena tha)'}
                    value={detail.opening_balance} sign={detail.opening_balance > 0 ? '+ ' : '− '} />
                )}
                <Row label={`Kamaai (${detail.days_worked} din, ${fmt(detail.total_hajri)} hajri)`} value={detail.wages} sign="+ " />
                <Row label={`Khoraki diya (${detail.khoraki.length} baar)`} value={detail.khoraki_total} sign="− " />
                <Row label={`Advance diya (${detail.advances.length} baar)`} value={detail.advance_total} sign="− " />
                <Divider sx={{ my: 0.5 }} />
                <Row label={detail.net >= 0 ? 'Labour ko dena hai' : 'Labour se lena hai'} value={detail.net} bold
                  color={detail.net > 0 ? 'success.main' : detail.net < 0 ? 'error.main' : undefined} />
              </Box>

              {detail.draft_days.length > 0 && (
                <Alert severity="warning" icon={<Warning />} sx={{ mt: 1.5 }}>
                  {detail.draft_days.length} din ki attendance abhi draft hai. Kamaai badal sakti hai, aur settlement se pehle finalize karni hogi.
                </Alert>
              )}

              <Box sx={{ mt: 2 }}>
                <Accordion disableGutters variant="outlined">
                  <AccordionSummary expandIcon={<ExpandMore />}>
                    <Typography variant="body2">Attendance ({detail.attendance.length} din)</Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ p: 1, maxHeight: 260, overflow: 'auto' }}>
                    {detail.attendance.length === 0 && <Typography variant="caption">Koi attendance nahi</Typography>}
                    {detail.attendance.map((a) => (
                      <Box key={a.date} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4, borderBottom: '1px solid #eee' }}>
                        <Typography variant="caption">
                          {niceDate(a.date)} · {a.status === 'absent' ? 'Absent' : `${fmt(a.regular_hours)}h${Number(a.overtime_hours) ? ` + ${fmt(a.overtime_hours)}h OT` : ''}`}
                          {!a.is_finalized && <span style={{ color: '#ed6c02' }}> · draft</span>}
                        </Typography>
                        <Typography variant="caption" fontWeight="bold">{money(a.our_payment)}</Typography>
                      </Box>
                    ))}
                  </AccordionDetails>
                </Accordion>
                <Accordion disableGutters variant="outlined">
                  <AccordionSummary expandIcon={<ExpandMore />}>
                    <Typography variant="body2">Khoraki ({money(detail.khoraki_total)})</Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ p: 1 }}>
                    {detail.khoraki.length === 0 && <Typography variant="caption">Koi khoraki nahi</Typography>}
                    {detail.khoraki.map((k) => (
                      <Box key={k.id} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4, borderBottom: '1px solid #eee' }}>
                        <Typography variant="caption">{niceDate(k.date)}</Typography>
                        <Typography variant="caption" fontWeight="bold">{money(k.amount)}</Typography>
                      </Box>
                    ))}
                  </AccordionDetails>
                </Accordion>
                <Accordion disableGutters variant="outlined">
                  <AccordionSummary expandIcon={<ExpandMore />}>
                    <Typography variant="body2">Advance ({money(detail.advance_total)})</Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ p: 1 }}>
                    {detail.advances.length === 0 && <Typography variant="caption">Koi advance nahi</Typography>}
                    {detail.advances.map((a) => (
                      <Box key={a.id} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4, borderBottom: '1px solid #eee' }}>
                        <Typography variant="caption">{niceDate(a.date)} · {a.purpose || '-'} · {a.receipt_no}</Typography>
                        <Typography variant="caption" fontWeight="bold">{money(a.amount)}</Typography>
                      </Box>
                    ))}
                  </AccordionDetails>
                </Accordion>
              </Box>
            </>
          )}
        </DialogContent>
        {detail && (
          <DialogActions sx={{ p: 1.5, gap: 1 }}>
            <Button fullWidth variant="outlined" startIcon={<Payment />} disabled={!detail.labour.is_active}
              onClick={() => navigate(`/payments/advance?labour_id=${detail.labour.id}`)}>
              Advance do
            </Button>
            <Button fullWidth variant="contained" color="success" startIcon={<Handshake />} onClick={startSettle}>
              Settle karo
            </Button>
          </DialogActions>
        )}
      </Dialog>

      {/* ---------- Settle ---------- */}
      <Dialog open={settleOpen} onClose={() => !settling && setSettleOpen(false)} fullScreen={isMobile} fullWidth maxWidth="sm">
        <DialogTitle>Settlement: {detail?.labour.name}</DialogTitle>
        <DialogContent dividers>
          {settleError && <Alert severity="error" sx={{ mb: 2 }}>{settleError}</Alert>}

          {done ? (
            <Box sx={{ textAlign: 'center', py: 2 }}>
              <Typography variant="h6" color="success.main" fontWeight="bold">✅ Settlement ho gaya</Typography>
              <Typography sx={{ mt: 1 }}>Receipt No: <b>{done.receipt_no}</b></Typography>
              {done.paid > 0 && <Typography>Labour ko diya: <b>{money(done.paid)}</b></Typography>}
              {done.received > 0 && <Typography>Labour se mila: <b>{money(done.received)}</b></Typography>}
              <Typography sx={{ mt: 1 }} color={done.closing_balance === 0 ? 'text.secondary' : done.closing_balance > 0 ? 'success.main' : 'error.main'}>
                {done.closing_balance === 0 ? 'Hisaab barabar' : done.closing_balance > 0
                  ? `Labour ka ${money(done.closing_balance)} baaki (agle hisaab mein judega)`
                  : `Labour par ${money(done.closing_balance)} dues (agle hisaab mein katega)`}
              </Typography>
              <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 2 }}>
                <Button variant="contained" startIcon={<PictureAsPdf />} onClick={() => receipt('download')}>Receipt</Button>
                {shareable && (
                  <Button variant="outlined" color="success" startIcon={<Share />} onClick={() => receipt('share')}>Share</Button>
                )}
              </Stack>
            </Box>
          ) : preview && (
            <>
              <TextField fullWidth type="date" label="Settlement ki date (is din tak ka hisaab)" sx={{ mb: 2 }}
                value={form.settlement_date} onChange={(e) => changeSettleDate(e.target.value)}
                InputLabelProps={{ shrink: true }}
                inputProps={{ max: localToday(), min: preview.last_settlement?.settlement_date }} />

              <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
                {preview.opening_balance !== 0 && (
                  <Row label={preview.opening_balance > 0 ? 'Pichhla baaki' : 'Pichhla dues'}
                    value={preview.opening_balance} sign={preview.opening_balance > 0 ? '+ ' : '− '} />
                )}
                <Row label={`Kamaai (${fmt(preview.total_hajri)} hajri)`} value={preview.wages} sign="+ " />
                <Row label="Khoraki" value={preview.khoraki_total} sign="− " />
                <Row label="Advance" value={preview.advance_total} sign="− " />
                <Divider sx={{ my: 0.5 }} />
                <Row label={net >= 0 ? 'NET: Labour ko dena hai' : 'NET: Labour se lena hai'} value={net} bold
                  color={net > 0 ? 'success.main' : net < 0 ? 'error.main' : undefined} />
              </Paper>

              {preview.draft_days.length > 0 && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {preview.draft_days.length} din ki attendance draft hai ({preview.draft_days.slice(0, 5).join(', ')}
                  {preview.draft_days.length > 5 ? '...' : ''}). Pehle Attendance page par finalize karein.
                </Alert>
              )}

              {net !== 0 && (
                <>
                  <TextField fullWidth type="number" sx={{ mb: 1 }}
                    label={net > 0 ? 'Labour ko abhi kitna de rahe hain?' : 'Labour ne kitna wapas diya?'}
                    value={form.amount} error={!!amountError}
                    helperText={amountError || (net > 0 ? 'Kam doge to baaki aage carry hoga' : 'Khaali chhodo to dues aage katega')}
                    onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                    InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }} />
                  <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
                    <Chip clickable label={net > 0 ? `Poora ${money(net)}` : `Poora mila ${money(net)}`}
                      onClick={() => setForm((f) => ({ ...f, amount: String(Math.abs(net)) }))} />
                    <Chip clickable label={net > 0 ? 'Abhi kuchh nahi' : 'Kuchh nahi mila'}
                      onClick={() => setForm((f) => ({ ...f, amount: '' }))} />
                  </Stack>
                </>
              )}

              {amount > 0 && (
                <Grid container spacing={1.5} sx={{ mb: 2 }}>
                  <Grid item xs={form.payment_mode === 'CASH' ? 12 : 5}>
                    <TextField fullWidth select size="small" label="Mode" value={form.payment_mode}
                      onChange={(e) => setForm((f) => ({ ...f, payment_mode: e.target.value }))}>
                      <MenuItem value="CASH">Cash</MenuItem>
                      <MenuItem value="UPI">UPI</MenuItem>
                      <MenuItem value="BANK_TRANSFER">Bank Transfer</MenuItem>
                    </TextField>
                  </Grid>
                  {form.payment_mode !== 'CASH' && (
                    <Grid item xs={7}>
                      <TextField fullWidth size="small" label="Transaction / UTR no." value={form.transaction_ref}
                        onChange={(e) => setForm((f) => ({ ...f, transaction_ref: e.target.value }))} />
                    </Grid>
                  )}
                </Grid>
              )}

              <TextField fullWidth size="small" label="Remarks (optional)" sx={{ mb: 1 }} value={form.remarks}
                onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
              <FormControlLabel
                control={<Checkbox checked={form.labour_left} onChange={(e) => setForm((f) => ({ ...f, labour_left: e.target.checked }))} />}
                label="Labour kaam chhod raha hai (inactive kar do)" />

              <Paper variant="outlined" sx={{ p: 1.5, mt: 1, bgcolor: '#fafafa' }}>
                <Typography variant="body2" fontWeight="bold"
                  color={closing === 0 ? 'text.secondary' : closing > 0 ? 'success.main' : 'error.main'}>
                  Settlement ke baad: {closing === 0 ? 'Hisaab barabar ✅' : closing > 0
                    ? `Labour ka ${money(closing)} baaki rahega`
                    : `Labour par ${money(closing)} dues rahega`}
                </Typography>
                {form.labour_left && closing !== 0 && (
                  <Typography variant="caption" color="warning.main">
                    Labour ja raha hai lekin hisaab barabar nahi hai. Ye balance list mein dikhta rahega.
                  </Typography>
                )}
              </Paper>
            </>
          )}
        </DialogContent>
        <DialogActions>
          {done ? (
            <Button onClick={() => setSettleOpen(false)}>Band karo</Button>
          ) : (
            <>
              <Button onClick={() => setSettleOpen(false)} disabled={settling}>Cancel</Button>
              <Button variant="contained" color="success" onClick={handleSettle}
                disabled={settling || !!amountError || !preview || preview.draft_days.length > 0 || (nothingNew && !amount)}
                startIcon={settling ? <CircularProgress size={18} color="inherit" /> : <Handshake />}>
                Settle karo
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default LabourBalance;
