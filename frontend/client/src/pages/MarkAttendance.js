import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Paper, Typography, Grid, TextField, MenuItem, Button, Alert,
  CircularProgress, Chip, ToggleButton, ToggleButtonGroup, Stack, InputAdornment
} from '@mui/material';
import { ArrowBack, CheckCircle, Search, Lock } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import api, { siteAPI } from '../services/api';

const ABSENT_REASONS = ['Bimar', 'Chhutti', 'Ghar gaya', 'Bina bataye', 'Kaam nahi tha', 'Other'];

const currentUser = () => {
  try { return JSON.parse(localStorage.getItem('user')) || {}; } catch { return {}; }
};

// One labour's entry as the screen keeps it
const fromServer = (row) => {
  if (!row.attendance_id) return { status: null, regular_hours: 8, overtime_hours: 0, remarks: '' };
  return {
    status: row.status === 'absent' ? 'absent' : 'present',
    regular_hours: Number(row.regular_hours),
    overtime_hours: Number(row.overtime_hours),
    remarks: row.remarks || ''
  };
};

const hajriOf = (e) => (e.status === 'present'
  ? (Number(e.regular_hours || 0) + Number(e.overtime_hours || 0)) / 8
  : 0);

const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const niceDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' });

const MarkAttendance = () => {
  const navigate = useNavigate();
  const user = useMemo(currentUser, []);
  const isSupervisor = user.role === 'SUPERVISOR';
  const lockedSite = isSupervisor && user.assigned_site_id ? String(user.assigned_site_id) : '';

  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState(lockedSite);
  const [date, setDate] = useState('');
  const [today, setToday] = useState('');
  const [rows, setRows] = useState([]);
  const [entries, setEntries] = useState({});
  const [saved, setSaved] = useState({});
  const [canEdit, setCanEdit] = useState(true);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [pending, setPending] = useState([]);

  const loadPending = useCallback(() => {
    api.get('/attendance/pending').then((res) => setPending(res.data.data)).catch(() => {});
  }, []);

  useEffect(() => { loadPending(); }, [loadPending]);

  useEffect(() => {
    siteAPI.getAll().then((res) => setSites(res.data.data)).catch(() => setError('Sites load nahi hui'));
    // Local date (not UTC) so late-night entries land on the right day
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
      const res = await api.get('/attendance/sheet', { params: { site_id: siteId, date } });
      const data = res.data.data;
      const map = {};
      data.forEach((r) => { map[r.labour_id] = fromServer(r); });
      setRows(data);
      setEntries(map);
      setSaved(map);
      setCanEdit(res.data.can_edit);
      if (res.data.today) setToday(res.data.today);
    } catch (err) {
      setRows([]);
      setError(err.response?.data?.error || 'Attendance load nahi hui');
    } finally {
      setLoading(false);
    }
  }, [siteId, date]);

  useEffect(() => { loadSheet(); }, [loadSheet]);

  // Rows marked at another site that day can't be changed from here
  const isOtherSite = (r) => r.attendance_site_id && String(r.attendance_site_id) !== String(siteId);
  // Supervisors can't change a finalized entry; admins can
  // Days already counted in a settlement can't change for anyone
  const isLocked = (r) => !canEdit || isOtherSite(r) || !!r.settlement_id || (isSupervisor && !!r.is_finalized);

  const update = (id, patch) => {
    setEntries((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    setSuccess('');
  };

  const markAllPresent = () => {
    setEntries((prev) => {
      const next = { ...prev };
      rows.forEach((r) => {
        if (!isLocked(r) && !next[r.labour_id].status) {
          next[r.labour_id] = { ...next[r.labour_id], status: 'present', regular_hours: 8, overtime_hours: 0 };
        }
      });
      return next;
    });
    setSuccess('');
  };

  const ownRows = rows.filter((r) => !isOtherSite(r));
  const editable = rows.filter((r) => !isLocked(r));
  const sameEntry = (a = {}, b = {}) => a.status === b.status
    && (a.status !== 'present' || (Number(a.regular_hours) === Number(b.regular_hours)
      && Number(a.overtime_hours) === Number(b.overtime_hours)))
    && (a.status !== 'absent' || (a.remarks || '') === (b.remarks || ''));
  const isDirty = (id) => !sameEntry(entries[id], saved[id]);
  // Morning drafts also need a save to become final
  const isDraft = (r) => r.attendance_id && !r.is_finalized;
  const dirtyCount = editable.filter((r) => isDirty(r.labour_id)).length;
  const toFinalizeCount = editable.filter((r) => isDirty(r.labour_id) || isDraft(r) || !r.attendance_id).length;
  const allFinal = ownRows.length > 0 && ownRows.every((r) => r.is_finalized) && dirtyCount === 0;

  const summary = ownRows.reduce((s, r) => {
    const e = entries[r.labour_id] || {};
    if (e.status === 'present') s.present += 1;
    else if (e.status === 'absent') s.absent += 1;
    else s.unmarked += 1;
    s.hajri += hajriOf(e);
    s.ot += e.status === 'present' ? Number(e.overtime_hours || 0) : 0;
    return s;
  }, { present: 0, absent: 0, unmarked: 0, hajri: 0, ot: 0 });

  const validate = () => {
    for (const r of editable) {
      const e = entries[r.labour_id];
      if (e.status !== 'present') continue;
      const reg = Number(e.regular_hours);
      const ot = Number(e.overtime_hours);
      if (e.regular_hours === '' || !(reg >= 0 && reg <= 8)) return `${r.name}: regular ghante 0 se 8 ke beech (zyada ho to OT mein)`;
      if (e.overtime_hours === '' || !(ot >= 0 && ot <= 16)) return `${r.name}: OT ghante 0 se 16 ke beech`;
    }
    return null;
  };

  const handleSave = async (finalize) => {
    const msg = validate();
    if (msg) { setError(msg); return; }
    if (finalize) {
      const unmarked = editable.filter((r) => !entries[r.labour_id].status);
      if (unmarked.length) {
        setError(`Finalize se pehle in ${unmarked.length} labour ko Present ya Absent karein: ${unmarked.map((r) => r.name).join(', ')}`);
        return;
      }
      if (!window.confirm(`${niceDate(date)} ki attendance finalize karein? Iske baad ${isSupervisor ? 'aap badal nahi payenge' : 'sirf Admin badal sakta hai'}.`)) return;
    }

    // Draft sends only changed rows, so it never un-finalizes untouched entries
    const payload = editable
      .filter((r) => entries[r.labour_id].status && (finalize || isDirty(r.labour_id)))
      .map((r) => {
        const e = entries[r.labour_id];
        return {
          labour_id: r.labour_id,
          absent: e.status === 'absent',
          regular_hours: Number(e.regular_hours),
          overtime_hours: Number(e.overtime_hours),
          remarks: e.status === 'absent' ? e.remarks : null
        };
      });
    if (!payload.length && !finalize) { setError('Kisi bhi labour ki attendance nahi bhari'); return; }
    if (!payload.length && finalize) { setError('Finalize karne ke liye kuch baaki nahi hai'); return; }

    setSaving(true);
    setError('');
    try {
      const res = await api.post('/attendance/batch', { site_id: siteId, date, entries: payload, finalize });
      const d = res.data.data;
      let text = `${finalize ? '🔒' : '📝'} ${res.data.message} · Present ${d.present} · Absent ${d.absent} · Hajri ${fmt(d.total_hajri)}`;
      if (d.profit !== undefined) text += ` · Company bill ₹${fmt(d.company_bill)} · Profit ₹${fmt(d.profit)}`;
      await loadSheet();
      loadPending();
      setSuccess(text);
    } catch (err) {
      setError(err.response?.data?.error || 'Save nahi hua');
    } finally {
      setSaving(false);
    }
  };

  const visible = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    return !q || r.name.toLowerCase().includes(q) || String(r.labour_code).toLowerCase().includes(q);
  });

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, pb: 12, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 900, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>

        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
          <Button startIcon={<ArrowBack />} onClick={() => navigate('/dashboard')} sx={{ mr: 1 }}>Back</Button>
          <Typography variant="h5" fontWeight="bold">📋 Attendance</Typography>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}

        {pending.length > 0 && (
          <Alert severity="error" sx={{ mb: 2 }}>
            <Typography fontWeight="bold" sx={{ mb: 0.5 }}>⚠️ Ye attendance abhi finalize nahi hui:</Typography>
            {pending.map((p) => (
              <Box key={`${p.date}-${p.site_id}`} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                <Typography variant="body2">
                  <b>{niceDate(p.date)}</b> · {p.site_name} · {p.pending_count} labour
                </Typography>
                {p.can_edit ? (
                  <Button size="small" variant="contained" color="error"
                    onClick={() => { setSiteId(String(p.site_id)); setDate(p.date); setSuccess(''); }}>
                    Abhi finalize karein
                  </Button>
                ) : (
                  <Typography variant="caption">(Admin se finalize karwayein)</Typography>
                )}
              </Box>
            ))}
          </Alert>
        )}

        <Grid container spacing={{ xs: 1, sm: 2 }} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth select label="Site" value={siteId}
              disabled={!!lockedSite}
              onChange={(e) => setSiteId(e.target.value)}>
              <MenuItem value="">Site chuniye</MenuItem>
              {sites.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.site_name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth type="date" label="Date" value={date}
              onChange={(e) => setDate(e.target.value)}
              inputProps={{ max: today }}
              InputLabelProps={{ shrink: true }} />
          </Grid>
        </Grid>

        {!siteId && <Typography color="text.secondary">Pehle site chuniye.</Typography>}
        {siteId && loading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}

        {siteId && !loading && (
          <>
            {!canEdit && (
              <Alert severity="info" sx={{ mb: 2 }}>
                Ye attendance sirf dekh sakte hain. Supervisor aaj aur kal ki attendance laga sakta hai, usse purani Admin badlega.
              </Alert>
            )}

            <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
              <Chip label={`Total ${ownRows.length}`} />
              {allFinal
                ? <Chip icon={<Lock />} color="success" label="Finalized" />
                : ownRows.some((r) => r.attendance_id) && <Chip color="warning" label="Draft: finalize baaki" />}
              <Chip color="success" label={`Present ${summary.present}`} />
              <Chip color="error" label={`Absent ${summary.absent}`} />
              {summary.unmarked > 0 && <Chip color="warning" label={`Baaki ${summary.unmarked}`} />}
              <Chip color="primary" variant="outlined" label={`Hajri ${fmt(summary.hajri)}`} />
              {summary.ot > 0 && <Chip color="secondary" variant="outlined" label={`OT ${fmt(summary.ot)} ghante`} />}
            </Stack>

            <Grid container spacing={1} sx={{ mb: 2 }}>
              <Grid item xs={12} sm={7}>
                <TextField fullWidth size="small" placeholder="Naam ya code se dhoondhein"
                  value={search} onChange={(e) => setSearch(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }} />
              </Grid>
              <Grid item xs={12} sm={5}>
                <Button fullWidth variant="outlined" color="success" startIcon={<CheckCircle />}
                  disabled={!canEdit || summary.unmarked === 0} onClick={markAllPresent}>
                  Baaki sab Present (8 ghante)
                </Button>
              </Grid>
            </Grid>

            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              Raat bhar ki duty (jaise subah 8 se agli subah 8): duty jis date ko shuru hui us date par 8 regular + baaki ghante OT mein daalein.
            </Typography>

            {rows.length === 0 && (
              <Typography color="text.secondary">Is site par koi active labour nahi hai.</Typography>
            )}

            <Stack spacing={1}>
              {visible.map((r) => {
                const e = entries[r.labour_id] || {};
                const other = isOtherSite(r);
                const locked = isLocked(r);
                const dirty = !other && isDirty(r.labour_id);
                const borderColor = e.status === 'present' ? '#4caf50' : e.status === 'absent' ? '#f44336' : '#ff9800';

                return (
                  <Paper key={r.labour_id} variant="outlined"
                    sx={{ p: 1.5, borderLeft: `5px solid ${borderColor}`, opacity: other ? 0.6 : 1 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                      <Box>
                        <Typography fontWeight="bold">{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {r.labour_code}{r.category_name ? ` · ${r.category_name}` : ''}
                        </Typography>
                        {other && <Typography variant="caption" color="error" display="block">Is din doosri site par lagi hai</Typography>}
                        {!other && !!r.is_finalized && !dirty && (
                          <Typography variant="caption" color="success.main" display="block">
                            🔒 Finalized{r.settlement_id ? ' · Hisaab ho chuka' : ''}
                          </Typography>
                        )}
                        {!other && r.attendance_id && !r.is_finalized && !dirty && (
                          <Typography variant="caption" color="warning.main" display="block">Draft: finalize baaki</Typography>
                        )}
                        {dirty && <Typography variant="caption" color="primary" display="block">Badla hai: Save karna baaki</Typography>}
                      </Box>
                      <ToggleButtonGroup exclusive size="small" value={e.status} disabled={locked}
                        onChange={(_, v) => v && update(r.labour_id, { status: v })}>
                        <ToggleButton value="present" color="success" sx={{ px: 2 }}>Present</ToggleButton>
                        <ToggleButton value="absent" color="error" sx={{ px: 2 }}>Absent</ToggleButton>
                      </ToggleButtonGroup>
                    </Box>

                    {e.status === 'present' && (
                      <Grid container spacing={1} sx={{ mt: 0.5 }} alignItems="center">
                        <Grid item xs={4}>
                          <TextField fullWidth size="small" type="number" label="Regular ghante"
                            value={e.regular_hours} disabled={locked}
                            onChange={(ev) => update(r.labour_id, { regular_hours: ev.target.value })}
                            inputProps={{ min: 0, max: 8, step: 0.5, inputMode: 'decimal' }} />
                        </Grid>
                        <Grid item xs={4}>
                          <TextField fullWidth size="small" type="number" label="OT ghante"
                            value={e.overtime_hours} disabled={locked}
                            onChange={(ev) => update(r.labour_id, { overtime_hours: ev.target.value })}
                            inputProps={{ min: 0, max: 16, step: 0.5, inputMode: 'decimal' }} />
                        </Grid>
                        <Grid item xs={4} sx={{ textAlign: 'center' }}>
                          <Typography variant="caption" color="text.secondary" display="block">Hajri</Typography>
                          <Typography fontWeight="bold">{fmt(hajriOf(e))}</Typography>
                        </Grid>
                      </Grid>
                    )}

                    {e.status === 'absent' && (
                      <TextField fullWidth select size="small" label="Absent ka kaaran" sx={{ mt: 1 }}
                        value={e.remarks || ''} disabled={locked}
                        onChange={(ev) => update(r.labour_id, { remarks: ev.target.value })}>
                        <MenuItem value="">Nahi pata</MenuItem>
                        {ABSENT_REASONS.map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}
                      </TextField>
                    )}
                  </Paper>
                );
              })}
            </Stack>
          </>
        )}
      </Paper>

      {/* Sticky save bar */}
      {siteId && canEdit && editable.length > 0 && (
        <Paper elevation={8} sx={{
          position: 'fixed', bottom: 0, left: 0, right: 0, p: 1.5, zIndex: 10,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2
        }}>
          <Typography variant="body2" sx={{ display: { xs: 'none', sm: 'block' } }}>
            Hajri <b>{fmt(summary.hajri)}</b> · Present <b>{summary.present}</b> · Absent <b>{summary.absent}</b>
          </Typography>
          <Button variant="outlined" size="large" onClick={() => handleSave(false)}
            disabled={saving || dirtyCount === 0} sx={{ minWidth: { xs: 0, sm: 150 } }}>
            {saving ? <CircularProgress size={24} color="inherit" /> : `Save Draft${dirtyCount ? ` (${dirtyCount})` : ''}`}
          </Button>
          <Button variant="contained" size="large" color="success" startIcon={<Lock />}
            onClick={() => handleSave(true)}
            disabled={saving || toFinalizeCount === 0} sx={{ minWidth: { xs: 0, sm: 150 } }}>
            {toFinalizeCount ? 'Finalize' : 'Finalized ✓'}
          </Button>
        </Paper>
      )}
    </Box>
  );
};

export default MarkAttendance;
