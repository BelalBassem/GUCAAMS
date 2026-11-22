import { test, expect } from '@playwright/test'

// My slot-change requests (reqs 40-42) against backend-shaped responses of
// server/controllers/slotChangeRequestController.js and config/slotChangeSchedule.js.
// Playwright answers the real /api paths; no database is involved.

const id = (number) => number.toString(16).padStart(24, '0')
const userId = id(3)
const advisorId = id(4)
const DAY = 24 * 60 * 60 * 1000
const TIMES = { 1: ['08:15', '09:45'], 2: ['10:00', '11:30'], 3: ['11:45', '13:15'], 4: ['13:45', '15:15'], 5: ['15:45', '17:15'] }

// One meeting as serializeSelectedMeeting() sends it.
const meeting = (offering, componentType, day, slot, groupNumber, tutorialNumber, roomLocation) => ({
  slotId: `${offering}:${componentType}:${day}:${slot}`,
  sourceTemplateId: id(100 + slot),
  sourceKind: componentType === 'LECTURE' ? 'LECTURE' : 'TUTORIAL',
  offeringId: offering,
  componentType,
  day,
  slot,
  weekPattern: 'EVERY_WEEK',
  startTime: TIMES[slot][0],
  endTime: TIMES[slot][1],
  room: id(50 + slot),
  roomLocation,
  instructor: { userId: id(9), name: 'Dr. Hisham Fouad', email: 'hisham.fouad@guc.edu.eg', instructorType: 'Lecturer' },
  groupNumber,
  tutorialNumber: componentType === 'LECTURE' ? null : tutorialNumber,
  blockNumber: null,
})

const DB = { courseId: id(20), offering: id(30), code: 'CSEN 501', name: 'Databases I' }
const NET = { courseId: id(21), offering: id(31), code: 'CSEN 503', name: 'Computer Networks' }
const COURSES = [
  {
    courseId: DB.courseId, code: DB.code, name: DB.name,
    components: [
      { type: 'LECTURE', group: null, slots: [meeting(DB.offering, 'LECTURE', 'sunday', 1, 2, null, 'H2')] },
      { type: 'TUTORIAL', group: null, slots: [meeting(DB.offering, 'TUTORIAL', 'monday', 2, 2, 4, 'C7.204')] },
      { type: 'LAB', group: null, slots: [meeting(DB.offering, 'LAB', 'tuesday', 3, 2, 4, 'C6.101')] },
    ],
  },
  {
    courseId: NET.courseId, code: NET.code, name: NET.name,
    // Two lectures a week: the student must say which one (#40, currentSlotId).
    components: [{ type: 'LECTURE', group: null, slots: [meeting(NET.offering, 'LECTURE', 'wednesday', 1, 2, null, 'H3'), meeting(NET.offering, 'LECTURE', 'thursday', 5, 2, null, 'H3')] }],
  },
]

const advisor = { id: advisorId, fullName: 'Samer Amin', email: 'samer.amin@guc.edu.eg' }
const student = { id: userId, fullName: 'Youssef Adel', email: 'youssef.adel@student.guc.edu.eg', studentId: '61-1234' }

// A stored request as toSlotChangeResponse() sends it.
const stored = (number, course, componentType, status, extra = {}) => ({
  _id: id(number),
  status,
  student,
  advisor,
  course: { id: course.courseId, code: course.code, name: course.name },
  componentType,
  currentSlots: COURSES.find((entry) => entry.courseId === course.courseId).components.find((entry) => entry.type === componentType).slots,
  note: '',
  submittedAt: new Date(Date.now() - number * DAY).toISOString(),
  withdrawnAt: null,
  response: null,
  ...extra,
})

async function fixture(page, settings = {}) {
  const now = Date.now()
  const state = {
    lockedCode: settings.lockedCode ?? null,
    requests: settings.requests ?? [],
    posts: [],
    withdrawals: [],
  }
  const lockedReasons = {
    NOT_IN_REVIEW: 'You can ask for a change only while your schedule is ready for your review.',
    ADVISING_DEADLINE_PASSED: 'The advising deadline has passed.',
  }
  const user = { id: userId, fullName: student.fullName, email: student.email, role: 'ADVISING_STUDENT', studentId: student.studentId, currentSemester: 7 }

  await page.addInitScript(({ user }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user })), { user })
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace('/api', '')
    const method = req.method()
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json({ ...user, role: 'advising_student', workflowStatus: 'SCHEDULE_ASSIGNED' })
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/rooms') return json({ rooms: [] })

    if (path === '/slot-change-requests/me/options') {
      const locked = state.lockedCode
      return json({
        canRequest: !locked,
        lockedCode: locked,
        lockedReason: locked ? lockedReasons[locked] : null,
        advisingDeadline: new Date(now + 4 * DAY).toISOString(),
        courses: locked ? [] : COURSES,
      })
    }
    if (path === '/slot-change-requests/me') return json({ requests: state.requests })
    if (path === '/slot-change-requests' && method === 'POST') {
      const body = req.postDataJSON()
      state.posts.push(body)
      if (state.lockedCode) return json({ code: state.lockedCode, error: lockedReasons[state.lockedCode] }, 409)
      const course = [DB, NET].find((entry) => entry.courseId === body.courseId)
      if (state.requests.some((row) => row.status === 'PENDING' && row.course.id === body.courseId && row.componentType === body.componentType)) {
        return json({ code: 'REQUEST_ALREADY_PENDING', error: `You already have a pending request for the ${course.code} ${body.componentType.toLowerCase()}.` }, 409)
      }
      const slots = COURSES.find((entry) => entry.courseId === body.courseId).components.find((entry) => entry.type === body.componentType).slots
      if (!body.currentSlotId && slots.length !== 1) return json({ code: 'CURRENT_SLOT_REQUIRED', error: 'Choose the exact meeting you want to change.' }, 400)
      const chosen = body.currentSlotId ? slots.filter((slot) => slot.slotId === body.currentSlotId) : slots
      const row = stored(60 + state.posts.length, course, body.componentType, 'PENDING', { note: body.note, submittedAt: new Date().toISOString(), currentSlots: chosen })
      state.requests.unshift(row)
      return json({ request: row }, 201)
    }
    const withdraw = /^\/slot-change-requests\/([a-f\d]{24})\/withdraw$/.exec(path)
    if (withdraw && method === 'POST') {
      state.withdrawals.push(withdraw[1])
      const row = state.requests.find((entry) => entry._id === withdraw[1])
      if (!row) return json({ code: 'NOT_FOUND', error: 'Slot-change request not found' }, 404)
      if (row.status !== 'PENDING') return json({ code: 'NOT_PENDING', error: 'Only a pending request can be withdrawn.' }, 409)
      Object.assign(row, { status: 'WITHDRAWN', withdrawnAt: new Date().toISOString() })
      return json({ request: row })
    }
    return json({ error: `Unhandled ${method} ${path}` }, 500)
  })
  return state
}

const requestsTable = (page) => page.getByRole('table', { name: /your slot-change requests/i })

test('a student asks to change one tutorial with a note, then withdraws the pending request', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/requests')

  await expect(page.getByRole('heading', { name: 'Slot-change requests' })).toBeVisible()
  await expect(page.getByText(/You can ask for changes until/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Slot-change Requests' })).toBeVisible()

  // Validation on submit: nothing chosen yet.
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Choose the course whose slot you want changed.')).toBeVisible()
  expect(state.posts).toHaveLength(0)

  await page.getByLabel('Course').selectOption({ label: 'CSEN 501 · Databases I' })
  await page.getByLabel('Lecture, tutorial or lab').selectOption({ label: 'Tutorial' })
  await expect(page.getByText('Current tutorial of CSEN 501')).toBeVisible()
  await expect(page.getByText('Monday 10:00–11:30 · Tutorial 4 · C7.204').first()).toBeVisible()
  await page.getByLabel('Preference note').fill('Tutorial 2 on Sunday would suit me better.')
  await page.getByRole('button', { name: 'Send request' }).click()

  await expect(page.getByText('Slot-change request sent')).toBeVisible()
  expect(state.posts).toEqual([{ courseId: DB.courseId, componentType: 'TUTORIAL', note: 'Tutorial 2 on Sunday would suit me better.' }])
  const row = requestsTable(page).getByRole('row').filter({ hasText: 'CSEN 501' })
  await expect(row).toContainText('Pending')
  await expect(row).toContainText('Tutorial 2 on Sunday would suit me better.')
  await expect(row).toContainText('Waiting for your Advisor or the Coordinator')

  // The same component can't be requested twice while one is Pending.
  await page.getByLabel('Course').selectOption({ label: 'CSEN 501 · Databases I' })
  await page.getByLabel('Lecture, tutorial or lab').selectOption({ label: 'Tutorial' })
  await expect(page.getByText('You already asked to change this tutorial.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Send request/ })).toBeDisabled()

  await row.getByRole('button', { name: 'Withdraw' }).click()
  await expect(page.getByRole('dialog')).toContainText('Withdraw your CSEN 501 tutorial request?')
  await page.getByRole('dialog').getByRole('button', { name: 'Withdraw request' }).click()
  await expect(page.getByText('Request withdrawn')).toBeVisible()
  await expect(row).toContainText('Withdrawn')
  await expect(row.getByRole('button', { name: 'Withdraw' })).toHaveCount(0)
  expect(state.withdrawals).toHaveLength(1)
})

test('a lecture that meets twice a week asks which meeting, and sends only that one', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/requests')

  await page.getByLabel('Course').selectOption({ label: 'CSEN 503 · Computer Networks' })
  // The only component is chosen for the student; the meeting is not.
  await expect(page.getByLabel('Lecture, tutorial or lab')).toHaveValue('LECTURE')
  const which = page.getByLabel('Which lecture meeting?')
  await expect(which).toBeVisible()
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Choose which lecture meeting you want moved.')).toBeVisible()
  expect(state.posts).toHaveLength(0)

  const thursday = `${NET.offering}:LECTURE:thursday:5`
  await which.selectOption(thursday)
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Slot-change request sent')).toBeVisible()
  expect(state.posts).toEqual([{ courseId: NET.courseId, componentType: 'LECTURE', note: '', currentSlotId: thursday }])
  const row = requestsTable(page).getByRole('row').filter({ hasText: 'CSEN 503' })
  await expect(row).toContainText('Thursday 15:45–17:15')
  await expect(row).not.toContainText('Wednesday')
})

test('answered requests show the decision and replacement slot, and only Pending can be withdrawn', async ({ page }) => {
  const decidedBy = { fullName: 'Marwa Ezzat', role: 'coordinator' }
  await fixture(page, {
    requests: [
      stored(1, DB, 'LAB', 'APPROVED', {
        response: { note: 'Moved you to lab 3.', decidedAt: new Date().toISOString(), decidedBy, replacementGroup: null, replacementSlots: [meeting(DB.offering, 'LAB', 'thursday', 2, 2, 3, 'C6.102')] },
      }),
      stored(2, NET, 'LECTURE', 'REJECTED', { response: { note: 'No seats left in other groups.', decidedAt: new Date().toISOString(), decidedBy, replacementGroup: null } }),
      stored(3, DB, 'LECTURE', 'PENDING'),
    ],
  })
  await page.goto('/requests')

  const table = requestsTable(page)
  const approved = table.getByRole('row').filter({ hasText: 'Approved' })
  await expect(approved).toContainText('New slot')
  await expect(approved).toContainText('Thursday 10:00–11:30 · Lab 3 · C6.102')
  await expect(approved).toContainText('Moved you to lab 3.')
  await expect(approved).toContainText('Marwa Ezzat')
  const rejected = table.getByRole('row').filter({ hasText: 'Rejected' })
  await expect(rejected).toContainText('No seats left in other groups.')
  await expect(rejected).not.toContainText('New slot')

  await expect(approved.getByRole('button', { name: 'Withdraw' })).toHaveCount(0)
  await expect(rejected.getByRole('button', { name: 'Withdraw' })).toHaveCount(0)
  await expect(table.getByRole('row').filter({ hasText: 'Pending' }).getByRole('button', { name: 'Withdraw' })).toBeVisible()
})

test('outside Ready for Student Review the form is locked with the reason, and history stays visible', async ({ page }) => {
  await fixture(page, { lockedCode: 'NOT_IN_REVIEW', requests: [stored(3, DB, 'LECTURE', 'PENDING')] })
  await page.goto('/requests')

  await expect(page.getByText('You can ask for a change only while your schedule is ready for your review.')).toBeVisible()
  await expect(page.getByText(/once your Advisor shares your completed schedule/)).toBeVisible()
  await expect(page.getByLabel('Course')).toHaveCount(0)
  await expect(requestsTable(page).getByRole('row').filter({ hasText: 'CSEN 501' })).toContainText('Pending')
})

// ---- Staff: list, search and filters (43-46), detail and comparison (46-47)

const coordinatorUser = { id: id(40), fullName: 'Marwa Ezzat', email: 'marwa.ezzat@guc.edu.eg', role: 'COORDINATOR' }
const advisorUser = { id: advisorId, fullName: advisor.fullName, email: advisor.email, role: 'ADVISOR' }

// Rows as listSlotChangeRequests() summarizes them.
const queueRow = (number, course, componentType, status, who = student, by = advisor) => ({
  id: id(number), status, student: { id: who.id, fullName: who.fullName, studentId: who.studentId, email: who.email }, advisor: by,
  course: { id: course.courseId, code: course.code, name: course.name }, componentType,
  academicTerm: { id: id(5), name: 'Winter 2026' }, submittedAt: new Date(Date.now() - number * 3600 * 1000).toISOString(), decidedAt: null,
})
const otherStudent = { id: id(12), fullName: 'Menna Osama', email: 'menna.osama@student.guc.edu.eg', studentId: '61-4321' }

// The detail of request id(70): Youssef's CSEN 501 tutorial, with three alternatives.
const withCourse = (row, course) => ({ ...row, courseId: course.courseId, courseCode: course.code, courseName: course.name })
const detail = () => {
  const schedule = COURSES.flatMap((course) => course.components.flatMap((component) => component.slots.map((slot) => withCourse(slot, course === COURSES[0] ? DB : NET))))
  const alt = (day, slot, tutorialNumber, remaining, clashes = []) => ({
    ...withCourse(meeting(DB.offering, 'TUTORIAL', day, slot, 2, tutorialNumber, `C7.20${tutorialNumber}`), DB), capacity: 10, remainingCapacity: remaining, clashes,
  })
  return {
    request: { ...stored(70, DB, 'TUTORIAL', 'PENDING', { note: 'Any Thursday tutorial.' }), draftId: id(80), academicTerm: { id: id(5), name: 'Winter 2026' } },
    comparison: {
      draftStatus: 'READY_FOR_STUDENT_REVIEW',
      offeringId: DB.offering,
      offeringPublished: true,
      current: schedule.filter((row) => row.offeringId === DB.offering && row.componentType === 'TUTORIAL'),
      schedule,
      alternatives: [
        alt('sunday', 1, 1, 4, [{ slotId: schedule[0].slotId, courseCode: 'CSEN 501', courseName: 'Databases I', componentType: 'LECTURE', day: 'sunday', slot: 1, weekPattern: 'EVERY_WEEK' }]),
        alt('thursday', 2, 3, 6),
        alt('thursday', 4, 5, 0),
      ],
    },
  }
}

// settings.refuseNext: the code of a 409 the next decision gets. SCHEDULE_CHANGED also
// moves the revision on; NOT_PENDING also records someone else's rejection.
async function staffFixture(page, user, settings = {}) {
  const state = {
    listParams: [],
    rows: [queueRow(70, DB, 'TUTORIAL', 'PENDING'), queueRow(71, NET, 'LECTURE', 'WITHDRAWN', otherStudent, { id: id(41), fullName: 'Hesham Soliman', email: 'hesham.soliman@guc.edu.eg' })],
    detail: detail(),
    revision: 3,
    refuseNext: settings.refuseNext ?? null,
    decisions: [],
  }
  const decidedBy = { fullName: user.fullName, role: user.role.toLowerCase() }
  const decide = (status, body) => {
    const { request, comparison } = state.detail
    if (state.refuseNext) {
      const code = state.refuseNext
      state.refuseNext = null
      if (code === 'SCHEDULE_CHANGED') state.revision += 1
      if (code === 'NOT_PENDING') Object.assign(request, { status: 'REJECTED', response: { note: 'Handled already.', decidedAt: new Date().toISOString(), decidedBy: { fullName: 'Hesham Soliman', role: 'advisor' }, replacementGroup: null } })
      return [{ code, error: `Refused: ${code}` }, 409]
    }
    if (request.status !== 'PENDING') return [{ code: 'NOT_PENDING', error: 'Only a pending request can be decided.' }, 409]
    if (status === 'APPROVED' && body.expectedRevision !== state.revision) return [{ code: 'SCHEDULE_CHANGED', error: 'The schedule changed; reload before approving.' }, 409]
    const replacement = status === 'APPROVED' ? comparison.alternatives.find((row) => row.slotId === body.replacementSlotId) : null
    const { capacity: _capacity, remainingCapacity: _remaining, clashes: _clashes, courseId: _courseId, courseCode: _code, courseName: _name, ...slot } = replacement ?? {}
    Object.assign(request, { status, response: { note: body.note, decidedAt: new Date().toISOString(), decidedBy, replacementGroup: null, ...(replacement ? { replacementSlots: [slot] } : {}) } })
    if (replacement) comparison.schedule = comparison.schedule.map((row) => (row.slotId === request.currentSlots[0].slotId ? replacement : row))
    return [{ request }, 200]
  }
  await page.addInitScript(({ user }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user })), { user })
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api', '')
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json({ ...user, role: user.role.toLowerCase() })
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/rooms') return json({ rooms: [] })
    if (path === '/advisors') return json({ advisors: [{ id: advisorId, fullName: advisor.fullName, email: advisor.email, role: 'advisor', isActive: true }, { id: id(41), fullName: 'Hesham Soliman', email: 'hesham.soliman@guc.edu.eg', role: 'advisor', isActive: true }] })
    if (path === '/slot-change-requests') {
      const params = Object.fromEntries(url.searchParams)
      state.listParams.push(params)
      const search = (params.search ?? '').toLowerCase()
      const rows = state.rows
        .filter((row) => user.role === 'COORDINATOR' || row.advisor?.id === advisorId)
        .filter((row) => !params.status || row.status === params.status)
        .filter((row) => !params.courseId || row.course.id === params.courseId)
        .filter((row) => !search || [row.student.studentId, row.student.fullName, row.course.code].some((text) => text.toLowerCase().includes(search)))
      return json({ requests: rows, page: Number(params.page ?? 1), limit: Number(params.limit ?? 25), total: rows.length, filterOptions: { courses: [{ id: DB.courseId, code: DB.code, name: DB.name }, { id: NET.courseId, code: NET.code, name: NET.name }] } })
    }
    if (path === `/slot-change-requests/${id(70)}`) return json({ ...state.detail, comparison: { ...state.detail.comparison, revision: state.revision } })
    const decision = new RegExp(`^/slot-change-requests/${id(70)}/(approve|reject)$`).exec(path)
    if (decision && req.method() === 'POST') {
      const body = req.postDataJSON()
      state.decisions.push({ action: decision[1], body })
      const [answer, status] = decide(decision[1] === 'approve' ? 'APPROVED' : 'REJECTED', body)
      return json(answer, status)
    }
    if (/^\/slot-change-requests\/[a-f\d]{24}$/.test(path)) return json({ code: 'NOT_FOUND', error: 'Slot-change request not found' }, 404)
    return json({ error: `Unhandled ${req.method()} ${path}` }, 500)
  })
  return state
}

test('a Coordinator searches and filters the queue, then compares alternatives for one request', async ({ page }) => {
  const state = await staffFixture(page, coordinatorUser)
  await page.goto('/slot-change-requests')

  const table = page.getByRole('table', { name: /slot-change requests/i })
  await expect(table.locator('tbody tr')).toHaveCount(2)
  await expect(table.getByRole('columnheader', { name: 'Advisor' })).toBeVisible()
  await expect(table).toContainText('Hesham Soliman')

  await page.getByRole('combobox', { name: 'Status' }).selectOption('PENDING')
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect.poll(() => state.listParams.at(-1)).toMatchObject({ status: 'PENDING', page: '1', limit: expect.stringMatching(/^\d+$/) })
  await page.getByRole('combobox', { name: 'Status' }).selectOption('')
  await expect(page).not.toHaveURL(/status=/)

  await page.getByPlaceholder('Search student ID, name or course code').fill('61-4321')
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(table).toContainText('Menna Osama')
  await expect.poll(() => state.listParams.at(-1)).toMatchObject({ search: '61-4321' })
  await page.getByPlaceholder('Search student ID, name or course code').fill('')
  await expect(page).not.toHaveURL(/search=/)

  await page.getByRole('combobox', { name: 'Course' }).selectOption({ label: 'CSEN 501' })
  await expect.poll(() => state.listParams.at(-1)).toMatchObject({ courseId: DB.courseId })
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByLabel('Advisor').selectOption({ label: 'Hesham Soliman' })
  await expect.poll(() => state.listParams.at(-1)).toMatchObject({ advisorId: id(41), courseId: DB.courseId })
  await page.getByLabel('Advisor').selectOption('')
  await expect(page).not.toHaveURL(/advisorId=/)
  await page.getByRole('button', { name: 'Done' }).click()

  await table.getByRole('link', { name: /Youssef Adel/ }).click()
  await expect(page).toHaveURL(new RegExp(`/slot-change-requests/${id(70)}`))
  await expect(page.getByRole('heading', { name: 'CSEN 501 tutorial change' })).toBeVisible()
  await expect(page.getByText('“Any Thursday tutorial.”')).toBeVisible()
  await expect(page.getByText('3 other CSEN 501 tutorial meetings; 1 with a free seat and no clash.')).toBeVisible()

  const options = page.getByRole('radiogroup', { name: /alternative tutorial meetings/i })
  const clashing = options.getByRole('radio').filter({ hasText: 'Sunday' })
  await expect(clashing).toContainText('Clashes with CSEN 501 lecture')
  await expect(clashing).toContainText('4 of 10 seats left')
  await expect(options.getByRole('radio').filter({ hasText: 'Thursday 15:45' }).or(options.getByRole('radio').filter({ hasText: 'Tutorial 5' }))).toContainText('Full')
  // The first free alternative without a clash is preselected for the preview.
  await expect(options.getByRole('radio').filter({ hasText: 'Tutorial 3' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(/^With Tutorial 3, Thursday 10:00–11:30/)).toBeVisible()
  await clashing.click()
  await expect(clashing).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(/^With Tutorial 1, Sunday 08:15–09:45/)).toBeVisible()

  await expect(page.getByRole('link', { name: 'Open Schedule Builder' })).toHaveAttribute('href', `/students/${userId}/builder`)
  await page.getByRole('main').getByRole('link', { name: /Slot-change requests/ }).first().click()
  await expect(page).toHaveURL(/\/slot-change-requests\?courseId=/)
})

test('an Advisor sees only their students without an Advisor filter, and a foreign request is unavailable', async ({ page }) => {
  await staffFixture(page, advisorUser)
  await page.goto('/slot-change-requests')
  const table = page.getByRole('table', { name: /slot-change requests/i })
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(table).not.toContainText('Menna Osama')
  await expect(table.getByRole('columnheader', { name: 'Advisor' })).toHaveCount(0)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByLabel('Advisor')).toHaveCount(0)

  await page.goto(`/slot-change-requests/${id(71)}`)
  await expect(page.getByText("This request isn't available")).toBeVisible()
})

// ---- Staff decisions (48)

const TUTORIAL_3 = `${DB.offering}:TUTORIAL:thursday:2`
const approveButton = (page) => page.getByRole('main').getByRole('button', { name: /^Approve/ })

test('a Coordinator approves one alternative with a note; clashing and full ones are refused first', async ({ page }) => {
  const state = await staffFixture(page, coordinatorUser)
  await page.goto(`/slot-change-requests/${id(70)}`)

  const options = page.getByRole('radiogroup', { name: /alternative tutorial meetings/i })
  await expect(options.getByRole('radio').filter({ hasText: 'Tutorial 3' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(/^Approving moves only/)).toBeVisible()

  // A clashing or full meeting can't be approved, and the page says why.
  await options.getByRole('radio').filter({ hasText: 'Tutorial 1' }).click()
  await expect(page.getByText('Approve unavailable: Tutorial 1 clashes with CSEN 501 lecture.')).toBeVisible()
  await expect(approveButton(page)).toBeDisabled()
  await options.getByRole('radio').filter({ hasText: 'Tutorial 5' }).click()
  await expect(page.getByText('Approve unavailable: Tutorial 5 is full.')).toBeVisible()

  await options.getByRole('radio').filter({ hasText: 'Tutorial 3' }).click()
  await approveButton(page).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Approve slot change')
  await expect(dialog).toContainText('Monday 10:00–11:30 · Tutorial 4 · C7.204')
  await expect(dialog).toContainText('Thursday 10:00–11:30 · Tutorial 3 · C7.203')
  await dialog.getByLabel(/Response note/).fill('Tutorial 3 has seats and no clash.')
  await dialog.getByRole('button', { name: 'Approve change' }).click()

  await expect(page.getByText('Slot change approved')).toBeVisible()
  expect(state.decisions).toEqual([{ action: 'approve', body: { replacementSlotId: TUTORIAL_3, expectedRevision: 3, note: 'Tutorial 3 has seats and no clash.' } }])
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(/New slot: Thursday 10:00–11:30 · Tutorial 3 · C7.203/)).toBeVisible()
  await expect(page.getByText('“Tutorial 3 has seats and no clash.”')).toBeVisible()
  await expect(page.getByRole('heading', { name: "Student's schedule now" })).toBeVisible()
  await expect(approveButton(page)).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('button', { name: 'Reject' })).toHaveCount(0)

  // Persisted: a reload shows the same decision.
  await page.reload()
  await expect(page.getByText(/New slot: Thursday 10:00–11:30 · Tutorial 3/)).toBeVisible()
})

test('a stale schedule refuses the approval, refreshes, and the retry sends the new revision', async ({ page }) => {
  const state = await staffFixture(page, advisorUser, { refuseNext: 'SCHEDULE_CHANGED' })
  await page.goto(`/slot-change-requests/${id(70)}`)

  await approveButton(page).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Approve change' }).click()
  await expect(dialog.getByRole('alert')).toContainText("The student's schedule changed after this page loaded.")
  await dialog.getByRole('button', { name: 'Approve change' }).click()

  await expect(page.getByText('Slot change approved')).toBeVisible()
  expect(state.decisions.map((entry) => entry.body.expectedRevision)).toEqual([3, 4])
  expect(state.decisions[1].body).toEqual({ replacementSlotId: TUTORIAL_3, expectedRevision: 4, note: '' })
})

test('an Advisor rejects without a note; an already decided request shows what was recorded', async ({ page }) => {
  const state = await staffFixture(page, advisorUser)
  await page.goto(`/slot-change-requests/${id(70)}`)

  await page.getByRole('main').getByRole('button', { name: 'Reject' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText("The student's schedule stays as it is.")
  await dialog.getByRole('button', { name: 'Reject request' }).click()
  await expect(page.getByText('Slot change rejected')).toBeVisible()
  expect(state.decisions).toEqual([{ action: 'reject', body: { note: '' } }])
  await expect(page.getByRole('main').getByText('Rejected').first()).toBeVisible()
  await expect(approveButton(page)).toHaveCount(0)
})

test('deciding a request someone else already decided closes the dialog and refreshes it', async ({ page }) => {
  await staffFixture(page, coordinatorUser, { refuseNext: 'NOT_PENDING' })
  await page.goto(`/slot-change-requests/${id(70)}`)

  await approveButton(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve change' }).click()
  await expect(page.getByText('This request was already decided')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(/Rejected by Hesham Soliman/)).toBeVisible()
  await expect(page.getByText('“Handled already.”')).toBeVisible()
})
