import React, { useState, useEffect } from 'react';
import {
  Box, TextField, Button, Typography,
  Grid, MenuItem, Alert, CircularProgress, Paper, Divider, InputAdornment
} from '@mui/material';
import { PersonAdd, ArrowBack } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { labourAPI, categoryAPI, siteAPI } from '../services/api';

const EMPTY_FORM = {
  name: '',
  mobile: '',
  aadhar_no: '',
  address: '',
  category_id: '',
  site_id: '',
  emergency_contact: '',
  company_rate_8hr: '',
  our_rate_8hr: '',
  company_ot_rate_hr: '',
  our_ot_rate_hr: '',
};

const RATE_FIELDS = [
  { name: 'company_rate_8hr', label: 'Company Rate (8 ghante)', otFor: 'company_ot_rate_hr' },
  { name: 'our_rate_8hr', label: 'Hamara Rate (8 ghante)', otFor: 'our_ot_rate_hr' },
  { name: 'company_ot_rate_hr', label: 'Company OT Rate (1 ghanta)' },
  { name: 'our_ot_rate_hr', label: 'Hamara OT Rate (1 ghanta)' },
];

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const LabourRegistration = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [categories, setCategories] = useState([]);
  const [sites, setSites] = useState([]);
  const [formData, setFormData] = useState(EMPTY_FORM);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [catRes, siteRes] = await Promise.all([
        categoryAPI.getAll(),
        siteAPI.getAll()
      ]);
      setCategories(catRes.data.data);
      setSites(siteRes.data.data);
    } catch (err) {
      setError('Failed to load categories or sites');
    }
  };

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setError('');
  };

  // Fills the hourly OT rate as (8-hour rate ÷ 8)
  const fillOt = (rateField, otField) => {
    const rate = Number(formData[rateField]);
    if (rate > 0) setFormData({ ...formData, [otField]: Math.round((rate / 8) * 100) / 100 });
  };

  const companyRate = Number(formData.company_rate_8hr) || 0;
  const ourRate = Number(formData.our_rate_8hr) || 0;
  const profitPerHajri = companyRate - ourRate;
  const profitPerOtHour = (Number(formData.company_ot_rate_hr) || 0) - (Number(formData.our_ot_rate_hr) || 0);

  const validate = () => {
    if (!formData.name.trim() || !formData.category_id || !formData.site_id) {
      return 'Naam, Category aur Site bharna zaroori hai';
    }
    if (formData.mobile && !/^[6-9]\d{9}$/.test(formData.mobile)) {
      return 'Mobile 10 digit ka sahi number hona chahiye';
    }
    const aadhar = formData.aadhar_no.replace(/[\s-]/g, '');
    if (aadhar && !/^[2-9]\d{11}$/.test(aadhar)) {
      return 'Aadhar 12 digit ka hona chahiye';
    }
    if (RATE_FIELDS.some((f) => formData[f.name] === '' || Number(formData[f.name]) < 0)) {
      return 'Saare 4 rate bharna zaroori hai';
    }
    if (companyRate <= 0 || ourRate <= 0) {
      return 'Company rate aur hamara rate 0 se zyada hona chahiye';
    }
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const msg = validate();
    if (msg) {
      setError(msg);
      return;
    }

    setLoading(true);
    setError('');
    setSuccess('');

    try {
      const response = await labourAPI.register(formData);

      if (response.data.success) {
        setSuccess(`Labour registered! Code: ${response.data.data.labour_code}`);
        setFormData(EMPTY_FORM);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box sx={{ p: { xs: 1, sm: 2, md: 3 }, bgcolor: '#f5f5f5', minHeight: '100vh' }}>
      <Paper sx={{ maxWidth: 800, mx: 'auto', p: { xs: 1.5, sm: 2, md: 3 }, borderRadius: 3 }}>

        {/* Header */}
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 3 }}>
          <Button startIcon={<ArrowBack />} onClick={() => navigate('/dashboard')} sx={{ mr: 2 }}>
            Back
          </Button>
          <PersonAdd sx={{ fontSize: 30, color: '#1976d2', mr: 1 }} />
          <Typography variant="h5" fontWeight="bold">
            Labour Registration
          </Typography>
        </Box>

        {/* Alerts */}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}

        {/* Form */}
        <form onSubmit={handleSubmit} noValidate>
          <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1 }}>Personal Details</Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth label="Full Name *" name="name"
                value={formData.name} onChange={handleChange}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth label="Mobile Number" name="mobile"
                value={formData.mobile} onChange={handleChange}
                inputProps={{ maxLength: 10, inputMode: 'numeric' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth label="Aadhar Number" name="aadhar_no"
                value={formData.aadhar_no} onChange={handleChange}
                inputProps={{ maxLength: 14, inputMode: 'numeric' }}
                helperText="Encrypted save hota hai, list mein sirf aakhri 4 digit dikhenge"
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth label="Emergency Contact" name="emergency_contact"
                value={formData.emergency_contact} onChange={handleChange}
                inputProps={{ maxLength: 10, inputMode: 'numeric' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth select label="Category / Skill *" name="category_id"
                value={formData.category_id} onChange={handleChange}
              >
                <MenuItem value="">Select Category</MenuItem>
                {categories.map((cat) => (
                  <MenuItem key={cat.id} value={cat.id}>{cat.category_name}</MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth select label="Site *" name="site_id"
                value={formData.site_id} onChange={handleChange}
              >
                <MenuItem value="">Select Site</MenuItem>
                {sites.map((site) => (
                  <MenuItem key={site.id} value={site.id}>{site.site_name}</MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth label="Address" name="address"
                value={formData.address} onChange={handleChange}
                multiline rows={2}
              />
            </Grid>
          </Grid>

          <Divider sx={{ my: 3 }} />

          <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1 }}>Rates (is labour ke liye) *</Typography>
          <Grid container spacing={2}>
            {RATE_FIELDS.map((f) => (
              <Grid item xs={12} sm={6} key={f.name}>
                <TextField
                  fullWidth type="number" label={f.label} name={f.name}
                  value={formData[f.name]} onChange={handleChange}
                  inputProps={{ min: 0, step: '0.01', inputMode: 'decimal' }}
                  InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
                  helperText={
                    f.otFor && Number(formData[f.name]) > 0 ? (
                      <Button size="small" sx={{ p: 0, minWidth: 0, textTransform: 'none' }}
                        onClick={() => fillOt(f.name, f.otFor)}>
                        OT rate bharo: {money(Number(formData[f.name]) / 8)}/ghanta (rate ÷ 8)
                      </Button>
                    ) : ' '
                  }
                />
              </Grid>
            ))}
          </Grid>

          {companyRate > 0 && ourRate > 0 && (
            <Alert severity={profitPerHajri > 0 ? 'info' : 'warning'} sx={{ mt: 1 }}>
              Profit: <b>{money(profitPerHajri)}</b> per hajri
              {profitPerOtHour !== 0 && <> · <b>{money(profitPerOtHour)}</b> per OT ghanta</>}
              {profitPerHajri <= 0 && ' (Hamara rate company rate se kam hona chahiye)'}
            </Alert>
          )}

          <Button
            type="submit" variant="contained" size="large"
            disabled={loading} fullWidth
            sx={{ mt: 3, py: 1.5, borderRadius: 2, fontSize: '1rem' }}
          >
            {loading ? <CircularProgress size={24} color="inherit" /> : 'Register Labour'}
          </Button>
        </form>
      </Paper>
    </Box>
  );
};

export default LabourRegistration;
