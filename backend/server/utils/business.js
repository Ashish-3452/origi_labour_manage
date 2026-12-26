// Business details printed on receipts and bills. Set them in .env /
// Hostinger environment variables; nothing here is hardcoded per customer.
const business = () => ({
  name: process.env.BUSINESS_NAME || 'Labour Contractor',
  phone: process.env.BUSINESS_PHONE || '',
  address: process.env.BUSINESS_ADDRESS || '',
  gstin: process.env.BUSINESS_GSTIN || ''
});

module.exports = { business };
