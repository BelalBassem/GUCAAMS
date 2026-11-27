import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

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

test('demo financial records filter and export locally and open read-only details', async ({ page }) => {
  const live = []
  const unknown = await signIn(page, coordinator, 'COORDINATOR', (method, path) => {
    if (method !== 'GET' || path !== '/financial-records') return null
    live.push(path)
    return { body: { records: [], total: 0 } }
  })
  await page.goto('/financial-records?page=2')
  await expect(page.getByText('No financial records yet')).toBeVisible()
  await page.getByRole('button', { name: 'Show demo data' }).click()
  await expect(page).toHaveURL(/financial-records\?data=demo$/)
  const liveReads = live.length
  await page.getByRole('searchbox').fill('demo-s1')
  await page.getByLabel('Status', { exact: true }).selectOption('REFUNDED')
  await page.getByLabel('Date from').fill('2026-11-26')
  await page.getByLabel('Date to').fill('2026-11-26')
  await expect(page.getByRole('table').getByRole('link')).toHaveCount(1)

  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe('demo-financial-records.csv')
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('DEMO-REQ-9')
  expect(csv).not.toContain('DEMO-REQ-5')
  expect(csv.trim().split(/\r?\n/)).toHaveLength(2)

  const reportUrl = page.url()
  await page.getByRole('table').getByRole('link', { name: /Open the record of Demo Student Cedar/ }).press('Enter')
  await expect(page.getByText('Demo data · Read-only')).toBeVisible()
  await page.reload()
  await expect(page.getByText('DEMO-RECEIPT-9')).toBeVisible()
  await expect(page.getByRole('button', { name: /refund to wallet|cancel deferred charge/i })).toHaveCount(0)
  await page.getByRole('main').getByRole('link', { name: 'Financial records', exact: true }).click()
  await expect(page).toHaveURL(reportUrl)
  await page.getByLabel('Date from').fill('2026-11-27')
  await expect(page.getByText('Correct the record dates')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(/financial-records\?data=demo$/)
  expect(live).toHaveLength(liveReads)
  await page.getByRole('button', { name: 'Show live data' }).click()
  await expect(page.getByText('No financial records yet')).toBeVisible()
  await expect.poll(() => live.length).toBeGreaterThan(liveReads)
  expect(unknown).toEqual([])
})

test('demo activity uses local entries for filters and export', async ({ page }) => {
  const unknown = await signIn(page, coordinator, 'COORDINATOR', () => null)
  await page.goto('/activity-history?data=demo')
  await page.getByRole('searchbox').fill('avery@example.invalid')
  await page.getByLabel('Action type').selectOption('REOPENED')
  await page.getByLabel('Activity date from').fill('2026-10-21')
  await page.getByLabel('Activity date to').fill('2026-10-21')
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2)

  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe('demo-schedule-activity.csv')
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('DEMO-S2')
  expect(csv.trim().split(/\r?\n/)).toHaveLength(2)
  await page.getByRole('searchbox').fill('unknown student')
  await expect(page.getByText('No matching activity')).toBeVisible()
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(/activity-history\?data=demo$/)
  expect(unknown).toEqual([])
})

for (const [path, filter, value, studentId, expected] of [
  ['slot-change-requests', 'Course', 'demo-course-2', 'demo-s2', 'DEMO202'],
  ['mandatory-removal-requests', 'Status', 'REJECTED', 'demo-s3', 'Rejected'],
  ['extra-hours-requests', 'Settlement status', 'FAILED', 'demo-s3', 'Failed'],
  ['graduation-plans', 'Plan status', 'DRAFT', 'demo-s3', 'Draft'],
]) {
  test(`${path} filters demo rows without opening live requests`, async ({ page }) => {
    const unknown = await signIn(page, coordinator, 'COORDINATOR', () => null)
    await page.goto(`/${path}?data=demo`)
    await expect(page.getByRole('button', { name: 'Show live data' })).toBeVisible()
    await page.getByRole('searchbox').fill(studentId)
    await page.getByLabel(filter, { exact: true }).selectOption(value)
    const table = page.getByRole('table')
    const matches = table.getByRole('row').filter({ hasText: new RegExp(`${studentId}.*${expected}`, 'i') })
    await expect(matches.first()).toBeVisible()
    await expect(table.getByRole('link')).toHaveCount(0)
    await matches.first().click()
    await expect(page).toHaveURL(new RegExp(`/${path}\\?data=demo`))
    await page.getByRole('searchbox').fill('demo-unknown')
    await expect(page.getByText(/No matching (requests|graduation plans)/)).toBeVisible()
    expect(unknown).toEqual([])
  })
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
