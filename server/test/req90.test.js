import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { assertChoosable, CHECKOUT_TIMEOUT_MINUTES, choosableFilter, openCheckout } from '../controllers/extraHoursPaymentService.js';

// Run with: node --import ./test/noDatabase.js --test test/req90.test.js
// #90 the request remains Awaiting Payment Choice until one option (pay now or next
// installment) is confirmed.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const NOW = new Date('2026-11-13T12:00:00Z');
const minutesAgo = (minutes) => new Date(NOW.getTime() - minutes * 60 * 1000);
const charge = (overrides = {}) => ({ _id: oid(70), settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [], ...overrides });
const attempt = (overrides = {}) => ({ method: 'GATEWAY', status: 'OPEN', gatewaySessionId: 'pm_1', startedAt: minutesAgo(5), ...overrides });

test('#90 - with no charge yet, or one still awaiting the choice, any option can be confirmed', () => {
  assert.doesNotThrow(() => assertChoosable(null, NOW));
  assert.doesNotThrow(() => assertChoosable(charge(), NOW));
});

test('#90 - a failed or gateway-cancelled payment confirmed nothing, so every option opens again', () => {
  for (const settlementStatus of ['FAILED', 'CANCELLED']) {
    const failed = charge({ settlementStatus, settlementOption: 'PAY_NOW', attempts: [attempt({ status: settlementStatus === 'FAILED' ? 'FAILED' : 'CANCELLED' })] });
    assert.doesNotThrow(() => assertChoosable(failed, NOW));
  }
});

test('#90 - paid, deferred and refunded charges already have a confirmed choice', () => {
  for (const [settlementStatus, settlementOption] of [['PAID', 'PAY_NOW'], ['DEFERRED_TO_NEXT_INSTALLMENT', 'NEXT_INSTALLMENT'], ['REFUNDED', 'PAY_NOW']]) {
    assert.throws(() => assertChoosable(charge({ settlementStatus, settlementOption }), NOW),
      { status: 409, code: 'CHOICE_ALREADY_MADE', settlementStatus });
  }
});

test('#90 - a deferred charge cancelled by the university cannot be settled again', () => {
  assert.throws(() => assertChoosable(charge({ settlementStatus: 'CANCELLED', settlementOption: 'NEXT_INSTALLMENT' }), NOW),
    { status: 409, code: 'CHARGE_CANCELLED' });
});

test('#90 - an open gateway checkout blocks other options until it expires', () => {
  assert.equal(CHECKOUT_TIMEOUT_MINUTES, 30);
  const open = charge({ settlementStatus: 'FAILED', settlementOption: 'PAY_NOW', attempts: [attempt({ status: 'FAILED', startedAt: minutesAgo(40) }), attempt()] });
  assert.throws(() => assertChoosable(open, NOW), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'PAYMENT_IN_PROGRESS');
    assert.deepEqual(error.expiresAt, new Date('2026-11-13T12:25:00Z'));
    return true;
  });
  assert.equal(openCheckout(open, NOW).gatewaySessionId, 'pm_1');

  const expired = charge({ attempts: [attempt({ startedAt: minutesAgo(31) })] });
  assert.equal(openCheckout(expired, NOW), null);
  assert.doesNotThrow(() => assertChoosable(expired, NOW));
});

test('#90 - the database filter enforces the same rule for the confirming update', () => {
  assert.deepEqual(choosableFilter(oid(70), NOW), {
    _id: oid(70),
    $or: [
      { settlementStatus: 'AWAITING_PAYMENT_CHOICE' },
      { settlementStatus: 'FAILED' },
      { settlementStatus: 'CANCELLED', settlementOption: { $ne: 'NEXT_INSTALLMENT' } },
    ],
    attempts: { $not: { $elemMatch: { status: 'OPEN', startedAt: { $gt: minutesAgo(30) } } } },
  });
});
