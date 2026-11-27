import { test, expect } from '@playwright/test'

const id = (n) => n.toString(16).padStart(24, '0')
const studentId = id(3), draftId = id(7), termId = id(5), requestId = id(8)
const course = { courseId: id(20), offeringId: id(21), code: 'CSEN 602', name: 'Networks', creditHours: 4, recommendedSemester: 6,
  lectureHours: 2, tutorialHours: 2, labHours: 0, repeated: false, pricePerHour: 800, maxHours: 3, alreadyApprovedHours: 0 }

async function fixture(page, { coordinator = false, pending = false, probation = false, noUnselectedCourses = false, studentSession = false } = {}) {
  let user = { id: id(coordinator ? 2 : 1), fullName: coordinator ? 'Coordinator' : 'Belal Advisor', email: 'staff@guc.edu.eg', role: coordinator ? 'coordinator' : 'advisor' }
  const student = { id: studentId, fullName: 'Salma Hassan', studentId: '64-12345', email: 'salma@student.guc.edu.eg', studentType: 'ADVISING', major: 'Computer Science and Engineering', currentSemester: 6,
    assignedAdvisor: { id: id(1), fullName: 'Belal Advisor' }, academicStanding: 'Good Standing', accountStatus: 'ACTIVE' }
  if (studentSession) user = { ...student, role: 'advising_student' }
  const state = { requests: [], creations: [], decisions: [], queueCalls: [], unknown: [], cancellations: [], cancellationDecisions: [], reversals: [] }
  const request = () => ({ id: requestId, draftId, student: { ...student }, advisor: { id: id(1), fullName: 'Belal Advisor' }, academicTerm: { id: termId, name: 'Winter 2026' },
    courses: [{ ...course, hours: 2, subtotal: 1600 }], totalHours: 2, totalCost: 1600, status: 'PENDING', isPaid: false, note: '', decision: null, canApprove: true,
    eligibility: { eligible: true, probation: false, standardAllowance: 30, maximumIncrease: 3, approvedHours: 0, remainingRequestableHours: 3 },
    submittedAt: '2026-11-12T09:00:00Z' })
  if (pending) state.requests.push(request())
  const builder = () => ({ schedule: { _id: draftId, student: studentId, advisor: id(1), academicTerm: termId, semesterNumber: 6, courses: [], selectedMeetings: [], status: 'DRAFT', revision: 0 },
    preferences: null, creditHours: { selected: 28, standard: 30, allowed: 30, extra: 0, unpaidExtra: state.requests.filter((row) => row.status === 'APPROVED').reduce((sum, row) => sum + row.totalHours, 0), remaining: 2 }, validation: { valid: false, issues: [] } })
  await page.addInitScript((user) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'intercepted-test', user: { ...user, role: user.role.toUpperCase() } })), user)
  await page.route('**/api/**', async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api', ''), method = req.method()
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/users/me') return json(user)
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/advisors') return json({ advisors: [{ id: id(1), fullName: 'Belal Advisor', email: 'belal.advisor@guc.edu.eg', role: 'advisor', isActive: true }, { id: id(6), fullName: 'Lobna Osman', email: 'lobna.osman@guc.edu.eg', role: 'advisor', isActive: true }] })
    if (path === `/users/students/${studentId}`) return json(student)
    if (path === `/advising-students/${studentId}`) return json({ student })
    if (path === '/advising-schedules' || path === `/advising-schedules/${draftId}`) return json(builder())
    if (path === `/advising-schedules/${draftId}/course-options`) return json({ mandatory: [], nonMandatory: [course], elective: [], electiveRequirement: null })
    if (path === `/advising-schedules/${draftId}/mandatory-removal-requests`) return json({ requests: [] })
    if (path === `/terms/${termId}`) return json({ term: { _id: termId, name: 'Winter 2026', isActive: true, isArchived: false } })
    if (path === `/advising-schedules/${draftId}/extra-hours/options`) return json({ courses: noUnselectedCourses ? [] : [course], standardAllowance: 30, maximumIncrease: probation ? 0 : 3,
      remainingRequestableHours: probation ? 0 : 3, canRequest: !probation && !state.requests.some((row) => row.status === 'PENDING'),
      reason: probation ? 'Students on probation cannot receive extra hours.' : state.requests.some((row) => row.status === 'PENDING') ? 'An extra-hours request is already pending for this student and term.' : null,
      academicTerm: { id: termId, name: 'Winter 2026' } })
    if (path === `/advising-schedules/${draftId}/extra-hours-requests`) {
      if (method === 'GET') return json({ requests: state.requests })
      const body = req.postDataJSON(); state.creations.push(body)
      state.requests = [{ ...request(), note: body.note, courses: body.courses.map((line) => ({ ...course, ...line, subtotal: line.hours * 800 })), totalHours: body.courses.reduce((sum, row) => sum + row.hours, 0) }]
      return json({ request: state.requests[0] }, 201)
    }
    if (path === '/extra-hours-requests/me') return json({ requests: state.requests })
    if (path === '/extra-hours/me/history') return json({ history: [] })
    if (path === '/extra-hours/me') return json({
      walletBalance: 5000,
      charges: state.requests.filter((row) => row.status === 'APPROVED').map((row) => ({
        id: row.id, requestId: row.id, totalHours: row.totalHours, totalAmount: row.totalCost, courses: row.courses,
        termName: row.academicTerm.name, settlementStatus: row.settlementStatus, cancellation: row.cancellation,
        settlementBlock: row.cancellation?.status === 'PENDING' ? {
          code: 'CANCELLATION_PENDING', message: 'Payments are paused while the cancellation request is under review.',
        } : null,
      })),
    })
    if (path === '/extra-hours-requests') {
      state.queueCalls.push(Object.fromEntries(url.searchParams))
      const status = url.searchParams.get('status')
      const cancellationStatus = url.searchParams.get('cancellationStatus')
      return json({ requests: state.requests.filter((row) =>
        (!status || row.status === status) && (!cancellationStatus || row.cancellation?.status === cancellationStatus)),
      total: 26, page: Number(url.searchParams.get('page')) || 1, limit: 25 })
    }
    if (path === `/extra-hours-requests/${requestId}/cancel-request`) {
      const body = req.postDataJSON()
      state.cancellations.push(body)
      state.requests[0].cancellation = { status: 'PENDING', reason: body.reason, requestedAt: '2026-11-12T10:00:00Z' }
      return json({ request: state.requests[0] }, 201)
    }
    if (path === `/extra-hours-requests/${requestId}/cancel-request/approve`
      || path === `/extra-hours-requests/${requestId}/cancel-request/reject`) {
      const body = req.postDataJSON()
      const approve = path.endsWith('/approve')
      state.cancellationDecisions.push({ approve, ...body })
      const current = state.requests[0]
      current.cancellation = { ...current.cancellation, status: approve ? 'APPROVED' : 'REJECTED',
        responseNote: body.note, decidedBy: user, decidedAt: '2026-11-12T10:30:00Z' }
      current.cancellationHistory = [current.cancellation]
      current.financialReversalAction = approve && current.settlementStatus === 'PAID' ? 'refund' : null
      return json({ request: current })
    }
    if (path === `/extra-hours-requests/${requestId}/refund` || path === `/extra-hours-requests/${requestId}/cancel-deferred-charge`) {
      const action = path.split('/').at(-1)
      state.reversals.push({ action, ...req.postDataJSON() })
      const settlementStatus = action === 'refund' ? 'REFUNDED' : 'CANCELLED'
      Object.assign(state.requests[0], { settlementStatus, financialReversalAction: null })
      return json({ settlementStatus })
    }
    if (path === `/extra-hours-requests/${requestId}`) return json({ request: state.requests[0] })
    if (path === `/extra-hours-requests/${requestId}/approve` || path === `/extra-hours-requests/${requestId}/reject`) {
      const body = req.postDataJSON(); state.decisions.push(body)
      state.requests[0] = { ...state.requests[0], status: path.endsWith('/approve') ? 'APPROVED' : 'REJECTED', decision: { note: body.note, decidedAt: '2026-11-12T10:00:00Z', decidedBy: user } }
      return json({ request: state.requests[0] })
    }
    state.unknown.push(`${method} ${path}`); return json({ error: `Unexpected test endpoint ${path}` }, 404)
  })
  return state
}

test('Advisor requests partial course hours from builder; persistent history survives reload and approval is not payment', async ({ page }) => {
  const state = await fixture(page)
  await page.goto(`/students/${studentId}/builder`)
  await page.getByRole('button', { name: 'Request extra hours', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Standard allowance: 30')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('spinbutton', { name: 'Extra hours for CSEN 602' }).fill('2')
  await expect(dialog).toContainText('1,600.00')
  await dialog.getByRole('button', { name: 'Send request' }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.creations).toEqual([{ courses: [{ courseId: course.courseId, hours: 2 }], note: '' }])
  await page.getByRole('link', { name: 'Extra Hours', exact: true }).click()
  await expect(page.getByText('The hours can’t be used until the Coordinator approves and the student pays or defers.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('The hours can’t be used until the Coordinator approves and the student pays or defers.')).toBeVisible()
  await page.getByRole('button', { name: 'Request extra hours', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('already pending')
  await expect(page.getByRole('button', { name: 'Send request' })).toBeDisabled()
  expect(state.unknown).toEqual([])
})

test('Coordinator queue uses server pagination; required note approves without payment and links the exact draft', async ({ page }) => {
  const state = await fixture(page, { coordinator: true, pending: true })
  await page.goto('/extra-hours-requests?status=PENDING&page=2')
  await page.getByRole('link', { name: "Open Salma Hassan's extra-hours request" }).click()
  await expect(page.getByRole('region', { name: 'Eligibility checks' })).toContainText('30 hours')
  await expect(page.getByRole('link', { name: 'Open matching schedule' })).toHaveAttribute('href', new RegExp(`draftId=${draftId}`))
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Approve request' }).click()
  await expect(dialog.getByText('Add a note so the requester knows why.')).toBeVisible()
  expect(state.decisions).toEqual([])
  await dialog.getByRole('textbox', { name: 'Response note' }).fill('Approved two extra hours for Networks.')
  await dialog.getByRole('button', { name: 'Approve request' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('Approved. The hours can’t be used until the student pays or defers.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Approved two extra hours for Networks.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  expect(state.queueCalls[0]).toMatchObject({ status: 'PENDING', page: '2', limit: expect.stringMatching(/^\d+$/) })
  expect(state.decisions).toEqual([{ note: 'Approved two extra hours for Networks.' }]); expect(state.requests[0].isPaid).toBe(false)
  expect(state.unknown).toEqual([])
})

test('#84 approved deferral shows the actual settlement, installment and confirmation in detail and draft history', async ({ page }) => {
  const state = await fixture(page, { coordinator: true, pending: true })
  state.requests[0] = { ...state.requests[0], status: 'APPROVED', eligibility: null,
    settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', hoursActivated: true,
    deferredChargeReference: 'DEFER-TEST-123', installment: 'Spring 2027 installment', receiptId: 'CONF-123', settledAt: '2026-11-12T10:00:00Z',
    decision: { note: 'Approved for graduation.', decidedAt: '2026-11-12T09:30:00Z', decidedBy: { fullName: 'Coordinator' } } }
  for (const path of [`/extra-hours-requests/${requestId}`, `/students/${studentId}/extra-hours`]) {
    await page.goto(path)
    await expect(page.getByText('DEFER-TEST-123', { exact: true })).toBeVisible()
    await expect(page.getByText('Spring 2027 installment', { exact: true })).toBeVisible()
    await expect(page.getByText('CONF-123', { exact: true })).toBeVisible()
    await expect(page.getByText('Added to the next installment. The hours are active for the named courses.', { exact: true })).toBeVisible()
    await expect(page.getByText('Approved. The hours can’t be used until the student pays or defers.', { exact: true })).toHaveCount(0)
  }
  expect(state.unknown).toEqual([])
})

test('mobile request form explains probation and prevents submission', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const state = await fixture(page, { probation: true })
  await page.goto(`/students/${studentId}/extra-hours`)
  await page.getByRole('button', { name: 'Request extra hours', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Students on probation cannot receive extra hours.')
  await expect(page.getByRole('button', { name: 'Send request' })).toBeDisabled()
  await expect(page.getByRole('checkbox')).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Request extra hours', exact: true })).toBeFocused()
  expect(state.creations).toEqual([])
})

test('both form entry points show the empty state and disable submission when no unselected courses remain', async ({ page }) => {
  const state = await fixture(page, { noUnselectedCourses: true })
  for (const tab of ['builder', 'extra-hours']) {
    await page.goto(`/students/${studentId}/${tab}`)
    await page.getByRole('button', { name: 'Request extra hours', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('No unselected eligible courses available.', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Send request' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  }
  expect(state.creations).toEqual([])
  expect(state.unknown).toEqual([])
})

test('Coordinator searches the queue by student ID and filters by Advisor, decision and settlement', async ({ page }) => {
  const state = await fixture(page, { coordinator: true, pending: true })
  state.requests.push({ ...state.requests[0], id: id(9), student: { ...state.requests[0].student, fullName: 'Omar Tarek', studentId: '61-4321' }, status: 'APPROVED', isPaid: false,
    settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE', decision: { note: 'Fine.', decidedAt: '2026-11-12T10:00:00Z', decidedBy: { fullName: 'Coordinator' } } })
  await page.goto('/extra-hours-requests')
  const table = page.getByRole('table', { name: /extra-hours requests/i })
  await expect(table.locator('tbody tr')).toHaveCount(2)
  const approved = table.getByRole('link', { name: "Open Omar Tarek's extra-hours request" })
  await expect(approved).toContainText('Awaiting Payment Choice')
  await expect(table.getByRole('link', { name: "Open Salma Hassan's extra-hours request" })).toContainText('After approval')

  await page.getByPlaceholder('Search by student ID').fill('61-43')
  await expect.poll(() => state.queueCalls.at(-1)).toMatchObject({ search: '61-43', page: '1', limit: expect.stringMatching(/^\d+$/) })
  await page.getByPlaceholder('Search by student ID').fill('')
  await expect(page).not.toHaveURL(/search=/)

  await page.getByRole('combobox', { name: 'Decision' }).selectOption('APPROVED')
  await expect(page).toHaveURL(/status=APPROVED/)
  await page.getByRole('combobox', { name: 'Settlement status' }).selectOption('AWAITING_PAYMENT_CHOICE')
  await expect(page).toHaveURL(/settlementStatus=AWAITING_PAYMENT_CHOICE/)
  await page.getByRole('combobox', { name: 'Settlement option' }).selectOption('PAY_NOW')
  await expect(page).toHaveURL(/settlementOption=PAY_NOW/)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByLabel('Requesting Advisor').selectOption({ label: 'Lobna Osman' })
  await expect.poll(() => state.queueCalls.at(-1)).toMatchObject({ status: 'APPROVED', settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: 'PAY_NOW', advisorId: id(6) })

  await page.getByRole('button', { name: 'Clear all' }).first().click()
  await expect(page).toHaveURL(/\/extra-hours-requests$/)
  expect(state.unknown).toEqual([])
})

test('student sees request decisions without approved charges, and requesting cancellation pauses payment', async ({ page }) => {
  const state = await fixture(page, { studentSession: true, pending: true })
  const approved = state.requests[0]
  state.requests.push({ ...approved, id: id(10), status: 'REJECTED',
    decision: { note: 'The course was not eligible.', decidedAt: '2026-11-12T09:30:00Z' } })
  await page.goto('/extra-hours')
  const history = page.getByRole('region', { name: 'Request history' })
  await expect(page.getByText('No approved extra hours')).toBeVisible()
  await expect(history.getByText('Pending', { exact: true })).toBeVisible()
  await expect(history.getByText('The course was not eligible.')).toBeVisible()

  approved.status = 'APPROVED'
  approved.settlementStatus = 'FAILED'
  await page.reload()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Continue to card payment' })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await history.getByRole('button', { name: 'Request cancellation' }).click()
  const dialog = page.getByRole('dialog')
  const submit = dialog.getByRole('button', { name: 'Submit cancellation request' })
  await expect(submit).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Cancellation reason' }).fill('I no longer need this course.')
  await submit.click()
  await expect(history.getByText('Reason: I no longer need this course.')).toBeVisible()
  await expect(page.getByText('Payments are paused while the cancellation request is under review.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add to next installment' })).toHaveCount(0)
  expect(state.cancellations).toEqual([{ reason: 'I no longer need this course.' }])

  approved.cancellation = { ...approved.cancellation, status: 'REJECTED', responseNote: 'Please keep the course.',
    decidedAt: '2026-11-12T10:30:00Z' }
  approved.cancellationHistory = [approved.cancellation]
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(history.getByText(/Please keep the course/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  expect(state.unknown).toEqual([])
})

test('Coordinator filters cancellations and approves a paid request with a required note', async ({ page }) => {
  const state = await fixture(page, { coordinator: true, pending: true })
  Object.assign(state.requests[0], {
    status: 'APPROVED', settlementStatus: 'PAID', isPaid: true, eligibility: null,
    cancellation: { status: 'PENDING', reason: 'I no longer need this course.', requestedAt: '2026-11-12T10:00:00Z' },
  })
  await page.goto('/extra-hours-requests')
  const row = page.getByRole('link', { name: "Open Salma Hassan's extra-hours request" })
  await expect(row).toContainText('Cancellation needs review')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByRole('combobox', { name: 'Cancellation status' }).selectOption('PENDING')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => state.queueCalls.at(-1)).toMatchObject({ cancellationStatus: 'PENDING' })
  await row.click()
  await expect(page.getByText('Cancellation needs review', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Approve cancellation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Approve cancellation' }).click()
  await expect(dialog.getByText('Add a note so the requester knows why.')).toBeVisible()
  expect(state.cancellationDecisions).toEqual([])
  await dialog.getByRole('textbox', { name: 'Response note' }).fill('Cancellation approved by the Coordinator.')
  await dialog.getByRole('button', { name: 'Approve cancellation' }).click()
  await expect(page.getByText('Cancellation approved. Financial action required.', { exact: true })).toBeVisible()
  await expect(page.getByText('The extra hours were revoked. The charge still needs a financial reversal.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Cancellation history' })).toContainText('Cancellation approved by the Coordinator.')
  expect(state.cancellationDecisions).toEqual([{ approve: true, note: 'Cancellation approved by the Coordinator.' }])
  expect(state.unknown).toEqual([])
})

for (const { action, label, alternate, settlementStatus, settlementOption, confirmation } of [
  { action: 'refund', label: 'Refund to wallet', alternate: 'Cancel deferred charge', settlementStatus: 'PAID',
    settlementOption: 'PAY_NOW', confirmation: 'The payment was refunded to the student’s wallet.' },
  { action: 'cancel-deferred-charge', label: 'Cancel deferred charge', alternate: 'Refund to wallet',
    settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', settlementOption: 'NEXT_INSTALLMENT',
    confirmation: 'The deferred charge was removed from the next installment.' },
]) {
  test(`Advisor can ${label.toLowerCase()} from the student’s Extra Hours tab after approval`, async ({ page }) => {
    const state = await fixture(page, { pending: true })
    const cancellation = { status: 'PENDING', reason: 'I no longer need this course.', requestedAt: '2026-11-12T10:00:00Z' }
    Object.assign(state.requests[0], { status: 'APPROVED', settlementStatus, settlementOption, cancellation })
    await page.goto(`/students/${studentId}/extra-hours`)
    await expect(page.getByText('The Coordinator is reviewing the cancellation request.')).toBeVisible()
    const button = page.getByRole('button', { name: label, exact: true })
    await expect(button).toHaveCount(0)

    Object.assign(state.requests[0], { cancellation: { ...cancellation, status: 'APPROVED' }, financialReversalAction: action })
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(page.getByText('Financial action required', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(`^${alternate}`) })).toBeDisabled()
    await button.click()
    const dialog = page.getByRole('dialog')
    const submit = dialog.getByRole('button', { name: label, exact: true })
    await submit.click()
    await expect(dialog.getByText('Add a note so the requester knows why.')).toBeVisible()
    expect(state.reversals).toEqual([])
    await dialog.getByRole('textbox', { name: 'Note' }).fill('  Student cancellation approved.  ')
    await submit.click()
    await expect(page.getByText(confirmation, { exact: true })).toBeVisible()
    await expect(button).toHaveCount(0)
    expect(state.reversals).toEqual([{ action, note: 'Student cancellation approved.' }])
    expect(state.unknown).toEqual([])
  })
}
