import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, MenuItem, Button, Alert,
  CircularProgress, Chip, Stack, InputAdornment, IconButton
} from '@mui/material';
import { ArrowBack, Restaurant, Save, Search, Clear } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { siteAPI, khorakiAPI } from '../services/api';

const QUICK_AMOUNTS = [500, 1000, 1500, 2000];

const currentUser = () => {
  try { return JSON.parse(localStorage.getItem('user')) || {}; } catch { return {}; }
};

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const daysBetween = (from, to) =>
  Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000);

const niceDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// Amount as the form keeps it: '' = no khoraki for this date
const toForm = (v) => (v === null || v === undefined || Number(v) === 0 ? '' : String(Number(v)));

const KhorakiManagement = () => {
  const navigate = useNavigate();
  const user = useMemo(currentUser, []);
  const isSupervisor = user.role === 'SUPERVISOR';
  const lockedSite = isSupervisor && user.assigned_site_id ? String(user.assigned_site_id) : '';

  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState(lockedSite);
  const [date, setDate] = useState('');
  const [today, setToday] = useState('');
  const [rows, setRows] = useState([]);
  const [amounts, setAmounts] = useState({});
  const [saved, setSaved] = useState({});
  const [canEdit, setCanEdit] = useState(true);
  const [defaultAmount, setDefaultAmount] = useState(1000);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    siteAPI.getAll().then((res) => setSites(res.data.data)).catch(() => setError('Sites load nahi hui'));
    const d = new Date();
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    setDate(local);
    setToday(local);
  }, []);

  const loadSheet = useCallback(async () => {
    if (!siteId || !date) return;
    setLoading(true);
    setError('');
    try {
      const res = await khorakiAPI.getSheet(siteId, date);
      const map = {};
      res.data.data.forEach((r) => { map[r.labour_id] = toForm(r.amount); });
      setRows(res.data.data);
      setAmounts(map);
      setSaved(map);
      setCanEdit(res.data.can_edit);
      if (res.data.today) setToday(res.data.today);
      if (res.data.default_amount) setDefaultAmount(res.data.default_amount);
    } catch (err) {
      setRows([]);
      setError(err.response?.data?.error || 'Labour list load nahi hui');
    } finally {
      setLoading(false);
    }
  }, [siteId, date]);

  useEffect(() => { loadSheet(); }, [loadSheet]);

  const isLocked = (r) => !canEdit || !!r.settlement_id;
  const isDirty = (id) => Number(amounts[id] || 0) !== Number(saved[id] || 0);
  const dirtyRows = rows.filter((r) => !isLocked(r) && isDirty(r.labour_id));

  const setAmount = (id, value) => {
    setAmounts((prev) => ({ ...prev, [id]: value }));
    setSuccess('');
  };

  const fillAll = () => {
    setAmounts((prev) => {
      const next = { ...prev };
      rows.forEach((r) => {
        if (!isLocked(r) && !next[r.labour_id]) next[r.labour_id] = String(defaultAmount);
      });
      return next;
    });
    setSuccess('');
  };

  const handleSave = async () => {
    if (!dirtyRows.length) return;
    const bad = dirtyRows.find((r) => {
      const v = Number(amounts[r.labour_id] || 0);
      return !Number.isFinite(v) || v < 0;
    });
    if (bad) {
      setError(`${bad.name} ka amount sahi nahi hai`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await khorakiAPI.saveBatch({
        site_id: siteId,
        date,
        entries: dirtyRows.map((r) => ({ labour_id: r.labour_id, amount: Number(amounts[r.labour_id] || 0) }))
      });
      setSuccess(res.data.message);
      await loadSheet();
    } catch (err) {
      setError(err.response?.data?.error || 'Save nahi hua');
    } finally {
      setSaving(false);
    }
  };

  const q = search.trim().toLowerCase();
  const visible = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || String(r.labour_code).toLowerCase().includes(q));
  const given = rows.filter((r) => Number(amounts[r.labour_id] || 0) > 0);
  const total = given.reduce((s, r) => s + Number(amounts[r.labour_id] || 0), 0);

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, pb: 12, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 900, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2, gap: 1 }}>
          <IconButton onClick={() => navigate('/dashboard')}><ArrowBack /></IconButton>
          <Restaurant sx={{ color: '#1a237e' }} />
          <Typography variant="h5" fontWeight="bold">Khoraki</Typography>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={7}>
            <TextField fullWidth select label="Site" value={siteId} disabled={!!lockedSite}
              onChange={(e) => setSiteId(e.target.value)}>
              {sites.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.site_name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={5}>
            <TextField fullWidth type="date" label="Khoraki ki date" value={date}
              onChange={(e) => setDate(e.target.value)}
              InputLabelProps={{ shrink: true }} inputProps={{ max: today }} />
          </Grid>
        </Grid>

        {!canEdit && rows.length > 0 && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Is date ki khoraki aap sirf dekh sakte hain. Supervisor sirf aaj aur kal ki khoraki bhar sakta hai.
          </Alert>
        )}

        {loading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}

        {!loading && siteId && rows.length === 0 && (
          <Typography align="center" color="text.secondary" sx={{ py: 4 }}>Is site par koi active labour nahi hai</Typography>
        )}

        {!loading && rows.length > 0 && (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
              <Chip label={`Labour: ${rows.length}`} />
              <Chip color="primary" label={`Khoraki di: ${given.length}`} />
              <Chip color="success" label={`Total: ${money(total)}`} />
            </Stack>

            <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
              <TextField size="small" placeholder="Naam ya code se dhoondhein" value={search}
                onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1, minWidth: 200 }}
                InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }} />
              {canEdit && (
                <Button variant="outlined" onClick={fillAll}>
                  Baaki sab ko {money(defaultAmount)}
                </Button>
              )}
            </Box>

            <Stack spacing={1}>
              {visible.map((r) => {
                const locked = isLocked(r);
                const dirty = !locked && isDirty(r.labour_id);
                const value = amounts[r.labour_id] ?? '';
                const gap = r.last_date ? daysBetween(r.last_date, date) : null;

                return (
                  <Paper key={r.labour_id} variant="outlined"
                    sx={{ p: 1.5, borderLeft: `5px solid ${Number(value) > 0 ? '#4caf50' : '#bdbdbd'}` }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
                      <Box sx={{ minWidth: 160 }}>
                        <Typography fontWeight="bold">{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {r.labour_code}{r.category_name ? ` · ${r.category_name}` : ''}
                        </Typography>
                        <Typography variant="caption" display="block"
                          color={gap === null || gap >= 7 ? 'warning.main' : 'text.secondary'}>
                          {r.last_date
                            ? `Pichhli: ${money(r.last_amount)} · ${niceDate(r.last_date)} (${gap} din pehle)`
                            : 'Pehle kabhi khoraki nahi di'}
                        </Typography>
                        {r.settlement_id && (
                          <Typography variant="caption" color="success.main" display="block">🔒 Hisaab mein ja chuki</Typography>
                        )}
                        {dirty && <Typography variant="caption" color="primary" display="block">Badla hai: Save karna baaki</Typography>}
                      </Box>
                      <TextField size="small" type="number" label="Amount" value={value} disabled={locked}
                        onChange={(e) => setAmount(r.labour_id, e.target.value)}
                        sx={{ width: 150 }}
                        inputProps={{ min: 0, inputMode: 'numeric' }}
                        InputProps={{
                          startAdornment: <InputAdornment position="start">₹</InputAdornment>,
                          endAdornment: value && !locked ? (
                            <IconButton size="small" onClick={() => setAmount(r.labour_id, '')} aria-label="hatao">
                              <Clear fontSize="small" />
                            </IconButton>
                          ) : null
                        }} />
                    </Box>
                    {!locked && (
                      <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 0.5 }}>
                        {QUICK_AMOUNTS.map((a) => (
                          <Chip key={a} size="small" label={money(a)} clickable
                            color={Number(value) === a ? 'primary' : 'default'}
                            onClick={() => setAmount(r.labour_id, String(a))} />
                        ))}
                      </Stack>
                    )}
                  </Paper>
                );
              })}
            </Stack>
          </>
        )}
      </Paper>

      {rows.length > 0 && canEdit && (
        <Paper elevation={8} sx={{
          position: 'fixed', bottom: 0, left: 0, right: 0, p: 1.5, zIndex: 10,
          display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 2
        }}>
          <Typography variant="body2" color="text.secondary">
            {dirtyRows.length ? `${dirtyRows.length} badlav save karne hain` : 'Sab save hai'}
          </Typography>
          <Button variant="contained" size="large" startIcon={saving ? <CircularProgress size={18} color="inherit" /> : <Save />}
            disabled={!dirtyRows.length || saving} onClick={handleSave}>
            Save
          </Button>
        </Paper>
      )}
    </Box>
  );
};

export default KhorakiManagement;
