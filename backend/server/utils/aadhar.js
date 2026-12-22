const crypto = require('crypto');

// Verhoeff checksum tables (UIDAI uses Verhoeff for the last Aadhar digit)
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];

const verhoeffValid = (num) => {
  let c = 0;
  const digits = num.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = D[c][P[i % 8][digits[i]]];
  return c === 0;
};

// Strip spaces/dashes so "1234 5678 9012" is accepted
const normalize = (value) => String(value || '').replace(/[\s-]/g, '');

// Returns an error message, or null if valid
const validate = (value) => {
  const num = normalize(value);
  if (!/^\d{12}$/.test(num)) return 'Aadhar 12 digit ka hona chahiye';
  if (/^[01]/.test(num)) return 'Aadhar 0 ya 1 se shuru nahi hota';
  if (!verhoeffValid(num)) return 'Aadhar number galat hai (checksum match nahi hua)';
  return null;
};

const getKey = () => {
  const secret = process.env.AADHAR_ENC_KEY;
  if (!secret) {
    throw new Error('Server config error: AADHAR_ENC_KEY .env mein set nahi hai');
  }
  return crypto.createHash('sha256').update(secret).digest();
};

// AES-256-GCM. Output: iv:tag:ciphertext (hex)
const encrypt = (value) => {
  const num = normalize(value);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([cipher.update(num, 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), enc.toString('hex')].join(':');
};

const decrypt = (stored) => {
  const [ivHex, tagHex, dataHex] = String(stored).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
};

// Deterministic hash, used only for duplicate checks
const hash = (value) =>
  crypto.createHmac('sha256', getKey()).update(normalize(value)).digest('hex');

const mask = (last4) => (last4 ? `XXXX XXXX ${last4}` : null);

// Everything the labour table stores for one Aadhar number
const toDbFields = (value) => {
  const num = normalize(value);
  return {
    aadhar_enc: encrypt(num),
    aadhar_hash: hash(num),
    aadhar_last4: num.slice(-4)
  };
};

module.exports = { normalize, validate, encrypt, decrypt, hash, mask, toDbFields };
