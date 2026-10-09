// Fixed frontend examples for requirement 89, in chronological order.
// Start at zero and apply each movement once so every displayed balance agrees.
const TRANSACTIONS = [
  { id: 'wallet-tx-001', createdAt: '2026-09-01T09:00:00+03:00', type: 'CREDIT', amount: 2500, description: 'Refund for cancelled extra-hours request', reference: 'REF-2026-001' },
  { id: 'wallet-tx-002', createdAt: '2026-09-08T11:30:00+03:00', type: 'DEBIT', amount: 900, description: 'Extra-hours payment', reference: 'PAY-2026-001' },
  { id: 'wallet-tx-003', createdAt: '2026-09-15T13:15:00+03:00', type: 'CREDIT', amount: 450, description: 'Refund for revised extra-hours request', reference: 'REF-2026-002' },
  { id: 'wallet-tx-004', createdAt: '2026-09-22T10:00:00+03:00', type: 'DEBIT', amount: 750, description: 'Additional course-hours payment', reference: 'PAY-2026-002' },
  { id: 'wallet-tx-005', createdAt: '2026-10-01T14:45:00+03:00', type: 'CREDIT', amount: 300, description: 'Refund for cancelled course-hours payment', reference: 'REF-2026-003' },
  { id: 'wallet-tx-006', createdAt: '2026-10-08T12:00:00+03:00', type: 'DEBIT', amount: 400, description: 'Extra-hours payment', reference: 'PAY-2026-003' },
]

export function createInitialWallet() {
  let balance = 0
  const transactions = TRANSACTIONS.map((transaction) => {
    balance += transaction.type === 'CREDIT' ? transaction.amount : -transaction.amount
    return { ...transaction, balanceAfter: balance }
  })
  return { balance, currency: 'EGP', transactions: transactions.reverse() }
}
