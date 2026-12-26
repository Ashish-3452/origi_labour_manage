import axios from 'axios';

const API_BASE_URL = 'https://labourbhai.online/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Auth APIs
export const authAPI = {
  login: (mobile, password) => api.post('/auth/login', { mobile, password }),
  register: (userData) => api.post('/auth/register', userData),
  getProfile: () => api.get('/auth/me'),
};

// Site APIs
export const siteAPI = {
  getAll: () => api.get('/labour/sites/all'),
  create: (data) => api.post('/labour/sites/create', data),
  update: (id, data) => api.put(`/labour/sites/update/${id}`, data),
  delete: (id) => api.delete(`/labour/sites/delete/${id}`),
};

// Labour Category APIs
export const categoryAPI = {
  getAll: () => api.get('/labour/categories/all'),
};

// Labour APIs
export const labourAPI = {
  register: (data) => api.post('/labour/register', data),
  getAll: (filters) => api.get('/labour/list', { params: filters }),
  getById: (id) => api.get(`/labour/${id}`),
    getInactive: () => api.get('/labour/inactive'),
  getActiveCount: () => api.get('/labour/active-count'),
  toggleStatus: (id, status) => api.put(`/labour/toggle-status/${id}`, { is_active: status }),
  update: (id, data) => api.put(`/labour/update/${id}`, data),
};

// Site Rate APIs
export const siteRateAPI = {
  getByLabour: (labourId) => api.get(`/labour/site-rates/${labourId}`),
  save: (data) => api.post('/labour/site-rate', data),
};

// Payment APIs
export const paymentAPI = {
  giveAdvance: (data) => api.post('/payments/advance', data),
  getAllHistory: (params) => api.get('/payments/all-history', { params }),
  getLabourHistory: (labourId) => api.get(`/payments/history/${labourId}`),
  getReceiptPdf: (id) => api.get(`/payments/advance/${id}/receipt`, { responseType: 'blob' }),
  cancelAdvance: (id, reason) => api.post(`/payments/advance/${id}/cancel`, { reason }),
};

// Khoraki APIs
export const khorakiAPI = {
  getSheet: (site_id, date) => api.get('/khoraki/sheet', { params: { site_id, date } }),
  saveBatch: (data) => api.post('/khoraki/batch-save', data),
};

// Settlement / labour balance APIs (admin only)
export const settlementAPI = {
  getBalances: (params) => api.get('/settlements/balances', { params }),
  getBalance: (labourId, params) => api.get(`/settlements/balance/${labourId}`, { params }),
  settle: (data) => api.post('/settlements', data),
  list: (params) => api.get('/settlements', { params }),
  getReceiptPdf: (id) => api.get(`/settlements/${id}/receipt`, { responseType: 'blob' }),
  cancel: (id, reason) => api.post(`/settlements/${id}/cancel`, { reason }),
};

// Fetches an advance receipt PDF. action: 'download' | 'share' | 'open'
export const handleAdvanceReceipt = (id, receiptNo, action = 'download') =>
  handleReceiptPdf(() => paymentAPI.getReceiptPdf(id), 'Advance', receiptNo, action);

export const handleSettlementReceipt = (id, receiptNo, action = 'download') =>
  handleReceiptPdf(() => settlementAPI.getReceiptPdf(id), 'Settlement', receiptNo, action);

// Downloads, opens or shares (WhatsApp etc.) a receipt PDF
const handleReceiptPdf = async (fetchPdf, kind, receiptNo, action) => {
  const res = await fetchPdf();
  const fileName = `${kind}_${String(receiptNo).replace(/\//g, '-')}.pdf`;
  const blob = new Blob([res.data], { type: 'application/pdf' });

  if (action === 'share') {
    const file = new File([blob], fileName, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `${kind} Receipt ${receiptNo}` });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return; // user closed the share sheet
        // e.g. NotAllowedError when the tap was too long ago: download instead
      }
    }
    // Sharing not possible: fall back to download
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (action === 'open') a.target = '_blank';
  else a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

export const canShareFiles = () => {
  try {
    return !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] }));
  } catch {
    return false;
  }
};

// Food Advance APIs
export const foodAdvanceAPI = {
  create: (data) => api.post('/food-advance/create', data),
  getAll: (filters) => api.get('/food-advance/list', { params: filters }),
  getTotal: (site_id, from_date, to_date) => 
    api.get('/food-advance/total', { params: { site_id, from_date, to_date } }),
  update: (id, data) => api.put(`/food-advance/update/${id}`, data),
  delete: (id) => api.delete(`/food-advance/delete/${id}`),
};

// Bill Management APIs
export const billAPI = {
  create: (data) => api.post('/bills/create', data),
  getAll: (filters) => api.get('/bills/list', { params: filters }),
  getById: (id) => api.get(`/bills/${id}`),
  calculateDeduction: (site_id, period_start, period_end) =>
    api.get('/bills/calculate-deduction', { params: { site_id, period_start, period_end } }),
  addPayment: (id, data) => api.post(`/bills/${id}/payment`, data),
  delete: (id) => api.delete(`/bills/${id}`),
  getSiteSummary: (month) => api.get('/bills/summary/site-wise', { params: { month } }),
getAgingReport: () => api.get('/bills/summary/aging'),
};

export default api;