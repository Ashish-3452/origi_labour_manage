const PDFDocument = require('pdfkit');
const { amountInWords } = require('./amountInWords');
const { business } = require('./business');

// Built-in PDF fonts have no ₹ glyph, so receipts use "Rs."
const rs = (n) => `Rs. ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ddmmyyyy = (d) => {
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day}-${m}-${y}`;
};

const MODE_LABEL = { CASH: 'Cash', UPI: 'UPI', BANK_TRANSFER: 'Bank Transfer' };

/**
 * Streams an A5 advance receipt for one payment row (from Payment.getAdvance)
 * into `stream` (an HTTP response).
 */
const writeAdvanceReceipt = (adv, stream) => {
  const doc = new PDFDocument({ size: 'A5', margin: 30, info: { Title: `Advance Receipt ${adv.receipt_no}` } });
  doc.pipe(stream);

  const biz = business();
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // Header
  doc.font('Helvetica-Bold').fontSize(15).text(biz.name.toUpperCase(), { align: 'center' });
  doc.font('Helvetica').fontSize(8.5);
  if (biz.address) doc.text(biz.address, { align: 'center' });
  const contact = [biz.phone && `Mob: ${biz.phone}`, biz.gstin && `GSTIN: ${biz.gstin}`].filter(Boolean).join('   |   ');
  if (contact) doc.text(contact, { align: 'center' });

  doc.moveDown(0.6);
  const titleY = doc.y;
  doc.rect(left, titleY, width, 22).fill('#1a237e');
  doc.fillColor('white').font('Helvetica-Bold').fontSize(11)
    .text('ADVANCE PAYMENT RECEIPT', left, titleY + 6, { width, align: 'center' });
  doc.fillColor('black');

  // Receipt no + date
  const metaY = titleY + 32;
  doc.font('Helvetica-Bold').fontSize(9.5).text(`Receipt No: ${adv.receipt_no}`, left, metaY);
  doc.text(`Date: ${ddmmyyyy(adv.payment_date)}`, left, metaY, { width, align: 'right' });

  // Detail rows
  const rows = [
    ['Labour Name', adv.name],
    ['Labour Code', adv.labour_code],
    ['Mobile', adv.mobile || '-'],
    ['Aadhar No', adv.aadhar_last4 ? `XXXX XXXX ${adv.aadhar_last4}` : '-'],
    ['Site', [adv.site_name, adv.site_location].filter(Boolean).join(', ') || '-'],
    ['Purpose', adv.purpose || adv.remarks || '-'],
    ['Payment Mode', MODE_LABEL[adv.payment_mode] + (adv.transaction_ref ? ` (Ref: ${adv.transaction_ref})` : '')]
  ];
  let y = metaY + 22;
  const labelW = 95;
  doc.fontSize(9.5);
  rows.forEach(([label, value], i) => {
    const h = Math.max(18, doc.font('Helvetica').heightOfString(String(value), { width: width - labelW - 10 }) + 8);
    if (i % 2 === 0) doc.rect(left, y, width, h).fill('#f3f4f8').fillColor('black');
    doc.font('Helvetica-Bold').text(label, left + 6, y + 5, { width: labelW });
    doc.font('Helvetica').text(String(value), left + labelW + 6, y + 5, { width: width - labelW - 10 });
    y += h;
  });

  // Amount box
  y += 10;
  doc.lineWidth(1.2).rect(left, y, width, 52).stroke('#1a237e');
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#555').text('ADVANCE AMOUNT', left + 8, y + 7);
  doc.fillColor('black').fontSize(18).text(rs(adv.amount), left + 8, y + 19);
  doc.font('Helvetica-Oblique').fontSize(8.5).text(amountInWords(adv.amount), left + 8, y + 39, { width: width - 16 });
  y += 64;

  // Declaration
  doc.font('Helvetica').fontSize(8.5).text(
    'I have received the above amount as advance. It will be deducted from my wages at settlement.\n' +
    'Maine upar likhi rakam advance ke roop mein prapt ki hai. Ye hisaab ke samay meri mazdoori se kaati jayegi.',
    left, y, { width }
  );

  // Signatures: labour (sign or thumb) on the left, giver on the right
  const sigY = doc.page.height - doc.page.margins.bottom - 95;
  const boxW = 70;
  doc.lineWidth(0.8).rect(left, sigY, boxW, 55).stroke('#888');
  doc.fontSize(7).fillColor('#666').text('Thumb / Angootha', left, sigY + 58, { width: boxW, align: 'center' });
  doc.fillColor('black');
  doc.moveTo(left + boxW + 12, sigY + 50).lineTo(left + width / 2 - 5, sigY + 50).stroke('#333');
  doc.fontSize(8.5).text('Labour Signature', left + boxW + 12, sigY + 54, { width: width / 2 - boxW - 17, align: 'center' });

  const rx = left + width / 2 + 15;
  doc.moveTo(rx, sigY + 50).lineTo(left + width, sigY + 50).stroke('#333');
  doc.text(`Given By${adv.given_by_name ? `: ${adv.given_by_name}` : ''}`, rx, sigY + 54, { width: left + width - rx, align: 'center' });
  doc.fontSize(7.5).fillColor('#666').text(`For ${biz.name}`, rx, sigY + 66, { width: left + width - rx, align: 'center' });

  // Footer
  doc.fontSize(7).fillColor('#888').text(
    `Computer generated receipt. Printed on ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    left, doc.page.height - doc.page.margins.bottom - 12, { width, align: 'center' }
  );

  // Cancelled stamp
  if (adv.status === 'CANCELLED') {
    doc.save();
    doc.rotate(-30, { origin: [doc.page.width / 2, doc.page.height / 2] });
    doc.font('Helvetica-Bold').fontSize(54).fillColor('#d32f2f').opacity(0.25)
      .text('CANCELLED', 0, doc.page.height / 2 - 30, { width: doc.page.width, align: 'center' });
    doc.restore();
    doc.opacity(1).font('Helvetica-Bold').fontSize(8.5).fillColor('#d32f2f')
      .text(`CANCELLED: ${adv.cancel_reason || ''}`, left, sigY - 18, { width, align: 'center' });
  }

  doc.end();
};

module.exports = { writeAdvanceReceipt, rs, ddmmyyyy, MODE_LABEL };
