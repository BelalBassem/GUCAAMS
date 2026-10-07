import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Mariam (read
// from server/controllers/walletController.js). Every function calls the
// server, and every endpoint answers for the signed-in user only.
//
//   transaction:
//     { id, createdAt (ISO), description,
//       reference,      the related request or payment, or null
//       type ('CREDIT' | 'DEBIT'),
//       amount,         always positive; the type says which way it went
//       balanceAfter }  the balance once this transaction was applied

const CREDIT = 'CREDIT'
const SERVER_PAGE = 100

// GET /wallet/balance
// The signed-in user's wallet balance (req 89). A user with no wallet yet has 0.
// Server:   { balance, currency }
// Returns:  { balance, currency }
export async function getWalletBalance() {
  const { data } = await apiClient.get('/wallet/balance')
  return { balance: data.balance, currency: data.currency }
}

// GET /wallet/transactions?page=&limit=
// The signed-in user's whole transaction history, newest first (req 89).
// The server does not store the balance after each transaction, so it is
// worked out here: the newest transaction leaves the current balance, and each
// older one leaves that balance with the newer transactions undone. That needs
// every transaction, so all the server's pages are read and the page shows
// them a page at a time.
// Server:   { transactions: [{ _id, amount, type ('credit' | 'debit'), description, referenceId, createdAt }],
//             pagination: { total, page, pages } }
// Returns:  [transaction]
export async function getWalletTransactions() {
  const readPage = async (page) => (await apiClient.get('/wallet/transactions', { params: { page, limit: SERVER_PAGE } })).data
  const [{ balance }, first] = await Promise.all([getWalletBalance(), readPage(1)])
  const raw = [...first.transactions]
  for (let page = 2; page <= first.pagination.pages; page += 1) raw.push(...(await readPage(page)).transactions)

  let balanceAfter = balance
  return raw.map((transaction) => {
    const type = String(transaction.type).toUpperCase()
    const next = {
      id: transaction._id,
      createdAt: transaction.createdAt,
      description: transaction.description,
      reference: transaction.referenceId ?? null,
      type,
      amount: transaction.amount,
      balanceAfter,
    }
    balanceAfter += type === CREDIT ? -transaction.amount : transaction.amount
    return next
  })
}
