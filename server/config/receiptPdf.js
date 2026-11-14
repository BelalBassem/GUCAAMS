import PDFDocument from 'pdfkit';

// #94: the payment receipt or deferred-payment confirmation as a PDF (Mariam). Built from
// toReceiptView's output, so the PDF and the JSON always say the same thing.

const STATUS_LABELS = Object.freeze({
  PAID: 'Paid',
  DEFERRED_TO_NEXT_INSTALLMENT: 'Deferred to next installment',
  REFUNDED: 'Refunded',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
  AWAITING_PAYMENT_CHOICE: 'Awaiting payment choice',
});
const METHOD_LABELS = Object.freeze({ WALLET: 'Wallet', GATEWAY: 'Online payment (Paymob)' });

const money = (amount) => `EGP ${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (date) => (date ? new Date(date).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }) : '-');

export const receiptFileName = (receipt) => `${receipt.kind === 'DEFERRAL' ? 'deferral-confirmation' : 'receipt'}-${receipt.receiptNumber}`
  .replace(/[^a-zA-Z0-9_-]/g, '-');

// Buffer first, so generation errors can still return JSON rather than a partial PDF.
export function createReceiptPdf(receipt) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${receipt.title} ${receipt.receiptNumber}` } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const left = 48;
      const width = doc.page.width - 96;
      const field = (label, value) => {
        doc.font('Helvetica-Bold').fontSize(10).text(`${label}: `, { continued: true });
        doc.font('Helvetica').text(value ?? '-');
      };

      doc.font('Helvetica-Bold').fontSize(18).text('German University in Cairo', left, 48, { width });
      doc.font('Helvetica-Bold').fontSize(14).text(receipt.title, { width });
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(9).fillColor('#555555').text('Extra credit hours - test payment with dummy amounts', { width }).fillColor('black');
      doc.moveDown();

      field('Receipt number', receipt.receiptNumber);
      field('Issued', when(receipt.issuedAt));
      field('Student', `${receipt.student.fullName ?? '-'} (${receipt.student.studentId ?? '-'})`);
      field('Email', receipt.student.email);
      field('Term', receipt.termName);
      field('Extra-hours request', receipt.requestId);
      doc.moveDown();

      // Course table
      const columns = [
        ['Code', 70], ['Course', width - 70 - 50 - 60 - 80 - 80], ['Hours', 50], ['Repeated', 60], ['Price/hour', 80], ['Subtotal', 80],
      ];
      const row = (cells, bold = false) => {
        const y = doc.y;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
        const height = Math.max(...cells.map((text, index) => doc.heightOfString(String(text), { width: columns[index][1] - 8 }))) + 8;
        let x = left;
        cells.forEach((text, index) => {
          doc.rect(x, y, columns[index][1], height).stroke();
          doc.text(String(text), x + 4, y + 4, { width: columns[index][1] - 8 });
          x += columns[index][1];
        });
        doc.x = left;
        doc.y = y + height;
      };
      row(columns.map(([title]) => title), true);
      for (const course of receipt.courses) {
        row([course.code, course.name, course.hours, course.repeated ? 'Yes' : 'No', money(course.pricePerHour), money(course.subtotal)]);
      }
      row(['', 'Total', receipt.totalHours, '', '', money(receipt.totalAmount)], true);
      doc.moveDown();

      if (receipt.kind === 'DEFERRAL') {
        field('Settlement', 'Added to next university installment');
        field('Deferred-charge reference', receipt.deferredChargeReference);
        field('Installment', receipt.installment);
        field('Amount due', money(receipt.amountDue));
        field('Confirmed', when(receipt.confirmedAt));
      } else {
        field('Settlement', 'Paid now');
        field('Payment method', METHOD_LABELS[receipt.paymentMethod] ?? receipt.paymentMethod);
        field('Transaction reference', receipt.transactionReference);
        if (receipt.gatewayTransactionId) field('Gateway transaction', receipt.gatewayTransactionId);
        field('Amount paid', money(receipt.totalAmount));
        field('Paid', when(receipt.confirmedAt));
      }
      field('Current status', STATUS_LABELS[receipt.status] ?? receipt.status);
      doc.moveDown();
      doc.font('Helvetica-Bold').fontSize(11).text(receipt.statement, { width });
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
