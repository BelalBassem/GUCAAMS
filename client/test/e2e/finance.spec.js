import { test, expect } from '@playwright/test'

// Wallet (req 89) and refund / cancel of extra-hours charges (req 102) against
// backend-shaped responses of server/controllers/walletController.js and
// financialRecordController.js. Playwright answers the real /api paths; no database.

const id = (number) => number.toString(16).padStart(24, '0')
const student = { id: id(3), fullName: 'Salma Hassan', email: 'salma@student.guc.edu.eg', studentId: '64-12345' }
const coordinator = { id: id(2), fullName: 'Nada Samir', email: 'nada.samir@guc.edu.eg' }

async function signIn(page, user, role, routes) {
  const unknown = []
  await page.addInitScript(({ user, role }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user: { ...user, role } })), { user, role })
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace('/api', '')
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json({ ...user, role: role.toLowerCase() })
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    const answer = await routes(req.method(), path, req)
    if (answer) return json(answer.body, answer.status ?? 200)
    unknown.push(`${req.method()} ${path}`)
    return json({ error: `Unexpected test API: ${req.method()} ${path}` }, 501)
  })
  return unknown
}

test('wallet shows the server balance and works out each resulting balance', async ({ page }) => {
  const unknown = await signIn(page, student, 'ADVISING_STUDENT', (method, path) => {
    if (path === '/wallet/balance') return { body: { balance: 1650, currency: 'EGP' } }
    if (path === '/wallet/transactions')
      return {
        body: {
          transactions: [
            { _id: id(71), amount: 900, type: 'debit', description: 'Extra-hours payment', referenceId: id(61), createdAt: '2026-11-20T10:00:00Z' },
            { _id: id(70), amount: 2550, type: 'credit', description: 'Refund for cancelled extra-hours request', referenceId: null, createdAt: '2026-11-10T10:00:00Z' },
          ],
          pagination: { total: 2, page: 1, pages: 1 },
        },
      }
    return null
  })
  await page.goto('/wallet')
  await expect(page.getByText('Sample data')).toHaveCount(0)
  await expect(page.getByText('EGP 1,650.00').first()).toBeVisible()
  const rows = page.getByRole('table', { name: /Wallet transaction history/ }).getByRole('row')
  // Newest first: the debit leaves the current balance, the older credit left 2,550.
  await expect(rows.filter({ hasText: 'Extra-hours payment' })).toContainText('EGP 1,650.00')
  await expect(rows.filter({ hasText: 'Refund for cancelled' })).toContainText('EGP 2,550.00')
  expect(unknown).toEqual([])
})

const record = (number, extra) => ({
  id: id(number),
  requestId: id(number),
  chargeId: id(number + 100),
  student: { id: student.id, fullName: student.fullName, studentId: student.studentId, email: student.email },
  termName: 'Spring 2027',
  courses: [{ courseId: id(20), code: 'CSEN 602', name: 'Operating Systems', creditHours: 6, hours: 3, repeated: false, pricePerHour: 800, subtotal: 2400 }],
  totalHours: 3,
  totalAmount: 2400,
  approval: { note: 'Approved for graduation.', decidedAt: '2026-11-01T09:00:00Z' },
  settlementOption: 'PAY_NOW',
  settlementStatus: 'PAID',
  paymentMethod: 'WALLET',
  transactionReference: 'PAY-1',
  deferredChargeReference: null,
  installment: null,
  receiptId: null,
  recordDate: '2026-11-02T09:00:00Z',
  settledAt: '2026-11-02T09:00:00Z',
  createdAt: '2026-11-01T09:00:00Z',
  cancellation: { status: 'APPROVED', reason: 'Dropped the course.', requestedAt: '2026-11-05T09:00:00Z', responseNote: 'Fine.', decidedAt: '2026-11-06T09:00:00Z' },
  receipt: null,
  attempts: [],
  reversals: [],
  ...extra,
})

async function financeFixture(page) {
  const state = {
    records: {
      [id(80)]: record(80),
      [id(81)]: record(81, { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, deferredChargeReference: 'DEF-1', cancellation: { status: 'PENDING', reason: 'Changed plan.' } }),
      [id(82)]: record(82, { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, deferredChargeReference: 'DEF-2' }),
    },
    posts: [],
  }
  state.unknown = await signIn(page, coordinator, 'COORDINATOR', (method, path, req) => {
    const match = path.match(/^\/financial-records\/([a-f\d]{24})(?:\/(refund|cancel))?$/)
    if (!match) return null
    const current = state.records[match[1]]
    if (!current) return { status: 404, body: { code: 'RECORD_NOT_FOUND', error: 'Financial record not found' } }
    if (method === 'GET' && !match[2]) return { body: { record: current } }
    if (method !== 'POST') return null
    const body = req.postDataJSON()
    state.posts.push({ action: match[2], id: match[1], body })
    if (!body.note?.trim()) return { status: 400, body: { code: 'INVALID_REQUEST', error: '"note" is required' } }
    if (current.cancellation?.status !== 'APPROVED') return { status: 409, body: { code: 'CANCELLATION_NOT_APPROVED', error: 'The cancellation is not approved.' } }
    const kind = match[2] === 'refund' ? 'REFUND' : 'CANCELLATION'
    state.records[match[1]] = {
      ...current,
      settlementStatus: match[2] === 'refund' ? 'REFUNDED' : 'CANCELLED',
      reversals: [...current.reversals, { id: id(90), kind, amount: current.totalAmount, note: body.note, by: { fullName: coordinator.fullName, email: coordinator.email, role: 'coordinator' }, at: '2026-11-27T09:00:00Z' }],
    }
    return { body: { record: state.records[match[1]] } }
  })
  return state
}

test('a paid charge with an approved cancellation is refunded to the wallet once, with a required note', async ({ page }) => {
  const state = await financeFixture(page)
  await page.goto(`/financial-records/${id(80)}`)
  await expect(page.getByText('Cancellation approved.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Cancel deferred charge/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Refund to wallet' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Refund EGP 2,400.00 to Salma Hassan')
  await dialog.getByRole('button', { name: 'Refund to wallet' }).click()
  await expect(dialog.getByText('Write a note explaining the reversal.')).toBeVisible()
  expect(state.posts).toEqual([])
  await dialog.getByLabel(/Note/).fill('  Student dropped the course.  ')
  await dialog.getByRole('button', { name: 'Refund to wallet' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.posts).toEqual([{ action: 'refund', id: id(80), body: { note: 'Student dropped the course.' } }])
  await expect(page.getByRole('table', { name: 'Reversal history' })).toContainText('Refund to wallet')
  await expect(page.getByRole('button', { name: /^Refund to wallet/ })).toBeDisabled()
  expect(state.unknown).toEqual([])
})

test('a deferred charge is cancelled only after the cancellation is approved', async ({ page }) => {
  const state = await financeFixture(page)
  await page.goto(`/financial-records/${id(81)}`)
  await expect(page.getByText('Cancellation requested.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Cancel deferred charge/ })).toBeDisabled()
  await page.goto(`/financial-records/${id(82)}`)
  await page.getByRole('button', { name: 'Cancel deferred charge' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/Note/).fill('Removed from the next installment.')
  await dialog.getByRole('button', { name: 'Cancel deferred charge' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.posts.map((post) => post.action)).toEqual(['cancel'])
  await expect(page.getByRole('table', { name: 'Reversal history' })).toContainText('Deferred charge cancelled')
  expect(state.unknown).toEqual([])
})
