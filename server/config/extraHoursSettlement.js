// Charge records are authoritative. The paid flag supports settlements that
// predate those records; approval alone never implies a payment choice.
export function settlementOf(request, charge = null) {
  if (request.status !== 'APPROVED') return { settlementOption: null, settlementStatus: null };
  if (charge) return { settlementOption: charge.settlementOption ?? null, settlementStatus: charge.settlementStatus };
  return request.isPaid === true
    ? { settlementOption: 'PAY_NOW', settlementStatus: 'PAID' }
    : { settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE' };
}
