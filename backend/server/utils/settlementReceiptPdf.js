const PDFDocument = require('pdfkit');
const { amountInWords } = require('./amountInWords');
const { business } = require('./business');
const { rs, ddmmyyyy, MODE_LABEL } = require('./advanceReceiptPdf');

const num = (n) => Number(n || 0);
const hajriText = (h) => num(h).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/**
 * Streams an A5 settlement (hisaab) receipt for one row from Settlement.get()
 * into `stream`.
 */
const writeSettlementReceipt = (st, stream) => {
  const doc = new PDFDocument({ size: 'A5', margin: 28, info: { Title: `Settlement ${st.receipt_no}` } });
  doc.pipe(stream);

  const biz = business();
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // Header
  doc.font('Helvetica-Bold').fontSize(14).text(biz.name.toUpperCase(), { align: 'center' });
  doc.font('Helvetica').fontSize(8);
  if (biz.address) doc.text(biz.address, { align: 'center' });
  const contact = [biz.phone && `Mob: ${biz.phone}`, biz.gstin && `GSTIN: ${biz.gstin}`].filter(Boolean).join('   |   ');
  if (contact) doc.text(contact, { align: 'center' });

  doc.moveDown(0.5);
  const titleY = doc.y;
  doc.rect(left, titleY, width, 20).fill('#1b5e20');
  doc.fillColor('white').font('Helvetica-Bold').fontSize(10.5)
    .text('SETTLEMENT RECEIPT  (HISAAB PARCHI)', left, titleY + 5.5, { width, align: 'center' });
  doc.fillColor('black');

  const metaY = titleY + 28;
  doc.font('Helvetica-Bold').fontSize(9).text(`Receipt No: ${st.receipt_no}`, left, metaY);
  doc.text(`Date: ${ddmmyyyy(st.settlement_date)}`, left, metaY, { width, align: 'right' });

  // Labour details
  const period = st.period_from
    ? `${ddmmyyyy(st.period_from)}  to  ${ddmmyyyy(st.period_to)}`
    : `Up to ${ddmmyyyy(st.period_to)}`;
  const details = [
    ['Labour', `${st.name}  (${st.labour_code})`],
    ['Mobile / Aadhar', `${st.mobile || '-'}   /   ${st.aadhar_last4 ? `XXXX XXXX ${st.aadhar_last4}` : '-'}`],
    ['Site', [st.site_name, st.site_location].filter(Boolean).join(', ') || '-'],
    ['Period', period]
  ];
  let y = metaY + 18;
  const labelW = 88;
  doc.fontSize(8.8);
  details.forEach(([label, value], i) => {
    const h = 16;
    if (i % 2 === 0) doc.rect(left, y, width, h).fill('#f3f6f3').fillColor('black');
    doc.font('Helvetica-Bold').text(label, left + 5, y + 4, { width: labelW });
    doc.font('Helvetica').text(String(value), left + labelW + 5, y + 4, { width: width - labelW - 10, height: 12, ellipsis: true });
    y += h;
  });

  // Account table
  y += 8;
  const amtX = left + width - 110;
  const line = (label, amount, opts = {}) => {
    const h = 17;
    if (opts.fill) doc.rect(left, y, width, h).fill(opts.fill).fillColor('black');
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.size || 9)
      .fillColor(opts.color || 'black')
      .text(label, left + 5, y + 4.5, { width: amtX - left - 10 })
      .text(amount, amtX, y + 4.5, { width: 105, align: 'right' });
    doc.fillColor('black');
    y += h;
  };
  const signed = (n, plusWord = '+', minusWord = '-') =>
    `${num(n) < 0 ? minusWord : plusWord} ${rs(Math.abs(num(n)))}`;

  doc.lineWidth(0.8).moveTo(left, y).lineTo(left + width, y).stroke('#999');
  const opening = num(st.opening_balance);
  if (opening !== 0) {
    line(opening > 0 ? 'Pichhla baaki (labour ka hume dena tha)' : 'Pichhla dues (labour se lena tha)', signed(opening));
  }
  line(`Mazdoori: ${num(st.days_worked)} din, ${hajriText(st.total_hajri)} hajri`, `+ ${rs(st.wages)}`);
  line('Khoraki diya', `- ${rs(st.khoraki_total)}`);
  line('Advance diya', `- ${rs(st.advance_total)}`);
  doc.moveTo(left, y).lineTo(left + width, y).stroke('#999');

  const net = num(st.net_amount);
  line(net >= 0 ? 'NET: Labour ko dena hai' : 'NET: Labour se lena hai (dues)', rs(Math.abs(net)),
    { bold: true, fill: '#e8f5e9', size: 9.5 });

  const paid = num(st.paid_to_labour);
  const received = num(st.received_from_labour);
  const mode = `${MODE_LABEL[st.payment_mode] || st.payment_mode}${st.transaction_ref ? `, Ref: ${st.transaction_ref}` : ''}`;
  if (paid > 0) line(`Labour ko diya (${mode})`, rs(paid), { bold: true });
  if (received > 0) line(`Labour se wapas mila (${mode})`, rs(received), { bold: true });

  const closing = num(st.closing_balance);
  if (closing === 0) {
    line('Closing balance: Hisaab barabar (clear)', rs(0), { bold: true, color: '#1b5e20' });
  } else if (closing > 0) {
    line('Closing: Labour ka baaki (aage diya jayega)', rs(closing), { bold: true, color: '#e65100' });
  } else {
    line('Closing: Labour par dues (aage katega)', rs(-closing), { bold: true, color: '#c62828' });
  }
  doc.moveTo(left, y).lineTo(left + width, y).stroke('#999');

  // Amount that changed hands, in words
  const handed = paid || received;
  y += 8;
  if (handed > 0) {
    doc.lineWidth(1.1).rect(left, y, width, 40).stroke('#1b5e20');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#555')
      .text(paid ? 'AMOUNT PAID TO LABOUR' : 'AMOUNT RECEIVED FROM LABOUR', left + 7, y + 5);
    doc.fillColor('black').fontSize(13).text(rs(handed), left + 7, y + 15);
    doc.font('Helvetica-Oblique').fontSize(7.8).text(amountInWords(handed), left + 130, y + 18, { width: width - 137 });
    y += 48;
  }

  if (st.remarks) {
    doc.font('Helvetica').fontSize(8).text(`Remarks: ${st.remarks}`, left, y, { width });
    y = doc.y + 4;
  }
  if (st.labour_left) {
    doc.font('Helvetica-Bold').fontSize(8).text('Labour ne kaam chhod diya (final settlement).', left, y, { width });
    y = doc.y + 4;
  }

  // Declaration
  doc.font('Helvetica').fontSize(7.8).text(
    'I have understood the above account and agree with it.\n' +
    'Maine upar likha poora hisaab samajh liya hai aur main isse sahmat hoon.',
    left, y, { width }
  );

  // Signatures
  const sigY = doc.page.height - doc.page.margins.bottom - 82;
  const boxW = 62;
  doc.lineWidth(0.8).rect(left, sigY, boxW, 48).stroke('#888');
  doc.fontSize(6.8).fillColor('#666').text('Thumb / Angootha', left, sigY + 51, { width: boxW, align: 'center' });
  doc.fillColor('black');
  doc.moveTo(left + boxW + 10, sigY + 44).lineTo(left + width / 2 - 5, sigY + 44).stroke('#333');
  doc.fontSize(8).text('Labour Signature', left + boxW + 10, sigY + 48, { width: width / 2 - boxW - 15, align: 'center' });

  const rx = left + width / 2 + 12;
  doc.moveTo(rx, sigY + 44).lineTo(left + width, sigY + 44).stroke('#333');
  doc.text(`Settled By${st.created_by_name ? `: ${st.created_by_name}` : ''}`, rx, sigY + 48, { width: left + width - rx, align: 'center' });
  doc.fontSize(7).fillColor('#666').text(`For ${biz.name}`, rx, sigY + 59, { width: left + width - rx, align: 'center' });

  doc.fontSize(6.8).fillColor('#888').text(
    `Computer generated receipt. Printed on ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    left, doc.page.height - doc.page.margins.bottom - 10, { width, align: 'center' }
  );

  if (st.status === 'CANCELLED') {
    doc.save();
    doc.rotate(-30, { origin: [doc.page.width / 2, doc.page.height / 2] });
    doc.font('Helvetica-Bold').fontSize(54).fillColor('#d32f2f').opacity(0.25)
      .text('CANCELLED', 0, doc.page.height / 2 - 30, { width: doc.page.width, align: 'center' });
    doc.restore();
    doc.opacity(1).font('Helvetica-Bold').fontSize(8).fillColor('#d32f2f')
      .text(`CANCELLED: ${st.cancel_reason || ''}`, left, sigY - 14, { width, align: 'center' });
  }

  doc.end();
};

module.exports = { writeSettlementReceipt };
