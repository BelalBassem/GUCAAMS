const FINAL_SETTLEMENTS = new Set(['PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'REFUNDED']);

const SETTLEMENT_BLOCKS = {
  CANCELLATION_PENDING: 'Payments are paused while the cancellation request is under review.',
  REQUEST_CANCELLED: 'This extra-hours request was cancelled and can no longer be settled.',
  PAYMENT_REVIEW_REQUIRED: 'A card payment was received while settlement was paused. Contact university finance before making another payment.',
};

export function settlementBlockOf(request, charge) {
  let code;
  if (charge?.attempts?.some((attempt) => attempt.requiresFinancialReview === true)) code = 'PAYMENT_REVIEW_REQUIRED';
  else if (request.cancellation?.status === 'APPROVED') code = 'REQUEST_CANCELLED';
  else if (request.cancellation?.status === 'PENDING') code = 'CANCELLATION_PENDING';
  return code ? { code, message: SETTLEMENT_BLOCKS[code] } : null;
}

// Charge records are authoritative. The paid flag supports settlements that
// predate those records; approval alone never implies a payment choice.
export function settlementOf(request, charge = null) {
  if (request.status !== 'APPROVED') return { settlementOption: null, settlementStatus: null };
  if (request.cancellation?.status === 'APPROVED') {
    const settled = charge && (FINAL_SETTLEMENTS.has(charge.settlementStatus)
      || (charge.settlementStatus === 'CANCELLED' && charge.settlementOption === 'NEXT_INSTALLMENT'));
    if (!settled && !(request.isPaid === true && !charge)) {
      return { settlementOption: charge?.settlementOption ?? null, settlementStatus: 'CANCELLED' };
    }
  }
  if (charge) return { settlementOption: charge.settlementOption ?? null, settlementStatus: charge.settlementStatus };
  return request.isPaid === true
    ? { settlementOption: 'PAY_NOW', settlementStatus: 'PAID' }
    : { settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE' };
}
