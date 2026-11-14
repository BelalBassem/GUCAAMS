import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import { createReceiptPdf, receiptFileName } from '../config/receiptPdf.js';
import { toReceiptView } from '../controllers/extraHoursPaymentService.js';
import { downloadMyReceipt } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req94_pdf.test.js
// #94 download the payment receipt or deferred-payment confirmation as a PDF.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Test Student', studentId: '61-8100', email: 'student@student.guc.edu.eg' };
const AT = new Date('2026-11-13T20:06:00Z');

// The visible text of a pdfkit PDF: inflate each content stream and decode its hex strings.
function pdfText(buffer) {
  const raw = buffer.toString('latin1');
  const parts = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content;
    try { content = inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { continue; }
    for (const hex of content.matchAll(/<([0-9a-fA-F]+)>/g)) parts.push(Buffer.from(hex[1], 'hex').toString('latin1'));
    parts.push(' ');
  }
  return parts.join('').replace(/\s+/g, ' ');
}
function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
function response() {
  return {
    statusCode: 200, headers: {}, body: undefined, sent: undefined,
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; }, send(data) { this.sent = data; return this; },
  };
}
async function call(receiptId) {
  const res = response();
  let nextError;
  await downloadMyReceipt({ user: STUDENT, params: { receiptId } }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const request = {
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 3, totalCost: 2600,
  courses: [
    { courseId: oid(30), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 },
    { courseId: oid(32), code: 'MATH 401', name: 'Numerical Analysis', creditHours: 4, hours: 1, repeated: true, pricePerHour: 1000, subtotal: 1000 },
  ],
};
const paid = {
  _id: oid(70), request: oid(50), student: oid(1), totalHours: 3, totalAmount: 2600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: AT }, settledAt: AT,
  attempts: [{ method: 'GATEWAY', status: 'SUCCEEDED', reference: 'TXN-2026-0000BBBB', gatewayTransactionId: '573456443', startedAt: AT }],
};
const deferred = {
  _id: oid(71), request: oid(50), student: oid(1), totalHours: 3, totalAmount: 2600,
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Spring 2027' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: AT }, settledAt: AT, attempts: [],
};
function setup(t, charge) {
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(request));
}

test('#94 pdf - the download route is for signed-in advising students', () => {
  const layer = router.stack.find((row) => row.route.path === '/receipts/:receiptId/pdf');
  assert.deepEqual(Object.keys(layer.route.methods), ['get']);
  assert.equal(layer.route.stack.length, 3);
});

test('#94 pdf - a payment receipt downloads as a PDF with the courses, total, method and references', async (t) => {
  setup(t, paid);
  const res = await call('RCPT-2026-0000AAAA');

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.headers['Content-Disposition'], 'attachment; filename="receipt-RCPT-2026-0000AAAA.pdf"');
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
  assert.equal(res.sent.subarray(0, 5).toString(), '%PDF-');

  const text = pdfText(res.sent);
  for (const expected of ['Payment receipt', 'RCPT-2026-0000AAAA', 'Test Student (61-8100)', 'Winter 2026', 'CSEN 702', 'Microprocessors',
    'MATH 401', 'Yes', 'EGP 800.00', 'EGP 1,600.00', 'EGP 2,600.00', 'Online payment (Paymob)', 'TXN-2026-0000BBBB', '573456443',
    'Paid in full: EGP 2600 by online payment.']) {
    assert.ok(text.includes(expected), `missing "${expected}"`);
  }
  assert.ok(!text.includes('Amount due'));
});

test('#94 pdf - a deferral confirmation shows the installment and amount due and never says paid', async (t) => {
  setup(t, deferred);
  const res = await call('RCPT-2026-0000EEEE');
  assert.equal(res.headers['Content-Disposition'], 'attachment; filename="deferral-confirmation-RCPT-2026-0000EEEE.pdf"');
  const text = pdfText(res.sent);
  for (const expected of ['Deferred-payment confirmation', 'DEF-2026-0000DDDD', 'Spring 2027', 'Amount due', 'EGP 2,600.00',
    'Deferred to next installment', 'Not paid yet: EGP 2600 will be added to your Spring 2027 installment.']) {
    assert.ok(text.includes(expected), `missing "${expected}"`);
  }
  for (const absent of ['Paid in full', 'Amount paid', 'Payment method', 'TXN-']) assert.ok(!text.includes(absent), `must not contain "${absent}"`);
});

test('#94 pdf - errors are JSON, not a partial PDF', async (t) => {
  setup(t, null);
  const missing = await call('RCPT-2026-0000FFFF');
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.code, 'RECEIPT_NOT_FOUND');
  assert.equal(missing.sent, undefined);
  assert.equal((await call('nope')).body.code, 'INVALID_ID');
});

test('#94 pdf - a refunded receipt shows its current status', async () => {
  const text = pdfText(await createReceiptPdf(toReceiptView(request, { ...paid, settlementStatus: 'REFUNDED' }, STUDENT)));
  assert.ok(text.includes('Refunded'));
  assert.equal(receiptFileName({ kind: 'PAYMENT', receiptNumber: 'RCPT-2026-0000AAAA' }), 'receipt-RCPT-2026-0000AAAA');
});
