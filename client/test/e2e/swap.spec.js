import { test, expect } from '@playwright/test'

// Schedule Swap (reqs 34-39) against backend-shaped responses of
// server/controllers/swapRequestService.js and scheduleController.js.
// Playwright answers the real /api paths; no database is involved.

const id = (number) => number.toString(16).padStart(24, '0')
const userId = id(3)
const termId = id(5)
const DAY = 24 * 60 * 60 * 1000

const meeting = (code, type, day, slot, groupNumber, tutorialNumber, room) => ({
  id: `${code}:${type}:${day}:${slot}:${groupNumber}:${tutorialNumber}`,
  sourceTemplateId: id(100 + groupNumber * 10 + tutorialNumber),
  courseId: code === 'CSEN 501' ? id(20) : id(21),
  courseCode: code,
  courseName: code === 'CSEN 501' ? 'Databases I' : 'Computer Networks',
  creditHours: 6,
  courseType: 'core',
  type,
  day,
  slot,
  weekPattern: 'EVERY_WEEK',
  startTime: slot === 1 ? '08:15' : slot === 2 ? '10:00' : '11:45',
  endTime: slot === 1 ? '09:45' : slot === 2 ? '11:30' : '13:15',
  room: { _id: id(50 + slot), roomLocation: room },
  instructors: [],
  groupNumber,
  tutorialNumber: type === 'LECTURE' ? null : tutorialNumber,
})

// The timetable shape of timetableFromSessions(): one entry per course.
const timetable = (sessions) =>
  [...new Set(sessions.map((s) => s.courseCode))].map((code) => {
    const rows = sessions.filter((s) => s.courseCode === code)
    return { courseId: rows[0].courseId, courseCode: code, courseName: rows[0].courseName, creditHours: 6, courseType: 'core', slots: rows.map((s) => ({ meetings: [s] })) }
  })

const pairSessions = (groupNumber, tutorialNumber) => [
  meeting('CSEN 501', 'LECTURE', 'sunday', 1, groupNumber, tutorialNumber, `H${groupNumber}`),
  meeting('CSEN 501', 'TUTORIAL', tutorialNumber === 1 ? 'monday' : 'tuesday', 2, groupNumber, tutorialNumber, `C7.20${tutorialNumber}`),
  meeting('CSEN 503', 'LECTURE', groupNumber === 1 ? 'wednesday' : 'thursday', 1, groupNumber, tutorialNumber, `H${groupNumber}`),
]

async function fixture(page, settings = {}) {
  const now = Date.now()
  const state = {
    own: { groupNumber: 1, tutorialNumber: 1 },
    mine: settings.mine ?? [],
    open: settings.open ?? [{ requestId: id(70), requesterGroup: { groupNumber: 2, tutorialNumber: 3 }, desiredGroups: [{ groupNumber: 1, tutorialNumber: 1 }, { groupNumber: 1, tutorialNumber: 2 }] }],
    goneOnComplete: settings.goneOnComplete ?? false,
    posts: [],
    patches: [],
    completes: [],
  }
  const closed = settings.closed ?? false
  const term = {
    _id: termId,
    name: 'Winter 2026',
    isActive: true,
    isArchived: false,
    scheduleSwapStart: new Date(now - 10 * DAY).toISOString(),
    scheduleSwapEnd: new Date(now + (closed ? -1 : 5) * DAY).toISOString(),
  }
  const eligiblePairs = () => [{ groupNumber: 1, tutorialNumber: 2 }, { groupNumber: 2, tutorialNumber: 3 }].filter((pair) => pair.groupNumber !== state.own.groupNumber || pair.tutorialNumber !== state.own.tutorialNumber)
  const windowRefusal = { code: 'SWAP_WINDOW_CLOSED', error: 'The swap request deadline has passed.' }
  const requesterEntry = (row) => ({ requestId: row._id, status: row.status, role: 'REQUESTER', term: { _id: termId, name: 'Winter 2026' }, originalAssignment: row.originalAssignment, preferences: row.preferences, newAssignment: null, submittedAt: row.submittedAt, lastEditedAt: row.lastEditedAt, closedAt: row.closedAt, closeReason: row.closeReason ?? null, closeMessage: row.closeMessage ?? null })
  const user = { id: userId, fullName: 'Mariam Adel', email: 'mariam.adel@student.guc.edu.eg', role: 'NORMAL_STUDENT', studentId: '64-12345', currentSemester: 5 }

  await page.addInitScript(({ user }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user })), { user })
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace('/api', '')
    const method = req.method()
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json({ ...user, role: 'normal_student', workflowStatus: 'SCHEDULE_ASSIGNED' })
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/rooms') return json({ rooms: [] })
    if (path === '/terms') return json({ terms: [term] })
    if (path === `/schedule/view/${userId}`)
      return json({
        student: { id: userId, fullName: user.fullName, studentId: user.studentId, studyGroupNumber: state.own.groupNumber, groupNumber: state.own.groupNumber, tutorialNumber: state.own.tutorialNumber },
        term: { id: termId, name: 'Winter 2026' },
        status: 'SCHEDULE_ASSIGNED',
        processed: false,
        exportable: true,
        timetable: timetable(pairSessions(state.own.groupNumber, state.own.tutorialNumber)),
      })
    if (path === '/schedule/my-courses')
      return json({ totalCreditHours: 12, term: 'Winter 2026', courses: [{ courseId: id(20), code: 'CSEN 501', name: 'Databases I', creditHours: 6, type: 'core' }, { courseId: id(21), code: 'CSEN 503', name: 'Computer Networks', creditHours: 6, type: 'core' }] })
    if (path === '/schedule/swap-eligible-groups')
      return json({ currentAssignment: state.own, eligibleGroups: eligiblePairs().map((pair) => ({ id: id(200 + pair.groupNumber * 10 + pair.tutorialNumber), ...pair, studyGroupNumber: pair.groupNumber, schedule: timetable(pairSessions(pair.groupNumber, pair.tutorialNumber)) })) })

    if (path === '/swap-requests/me') return json({ requests: state.mine.map((row) => (row.role === 'COMPLETER' ? row : requesterEntry(row))) })
    if (path === '/swap-requests' && method === 'POST') {
      if (closed) return json(windowRefusal, 403)
      const body = req.postDataJSON()
      state.posts.push(body)
      const row = { _id: id(60), status: 'OPEN', originalAssignment: state.own, preferences: body.preferences, submittedAt: new Date().toISOString(), lastEditedAt: null, closedAt: null }
      state.mine.unshift(row)
      return json({ request: { ...row, term: { _id: termId, name: 'Winter 2026' } } }, 201)
    }
    const edit = /^\/swap-requests\/([a-f\d]{24})$/.exec(path)
    if (edit && method === 'PATCH') {
      const body = req.postDataJSON()
      state.patches.push(body)
      const row = state.mine.find((entry) => entry._id === edit[1])
      Object.assign(row, { preferences: body.preferences, lastEditedAt: new Date().toISOString() })
      return json({ request: row, unchanged: false })
    }
    const withdraw = /^\/swap-requests\/([a-f\d]{24})\/withdraw$/.exec(path)
    if (withdraw) {
      const row = state.mine.find((entry) => entry._id === withdraw[1])
      Object.assign(row, { status: 'WITHDRAWN', closedAt: new Date().toISOString() })
      return json({ request: requesterEntry(row) })
    }
    if (path === '/swap-requests/eligible') {
      if (closed) return json(windowRefusal, 403)
      return json({
        term: { _id: termId, name: 'Winter 2026' },
        currentAssignment: state.own,
        slots: [],
        requests: state.open.map((row) => ({ ...row, requesterSchedule: timetable(pairSessions(row.requesterGroup.groupNumber, row.requesterGroup.tutorialNumber)) })),
      })
    }
    const complete = /^\/swap-requests\/([a-f\d]{24})\/complete$/.exec(path)
    if (complete) {
      state.completes.push(req.postData())
      const row = state.open.find((entry) => entry.requestId === complete[1])
      state.open = state.open.filter((entry) => entry !== row)
      if (state.goneOnComplete) return json({ code: 'SWAP_REQUEST_NOT_FOUND', error: 'Swap request not found' }, 404)
      const previous = state.own
      state.own = row.requesterGroup
      state.mine.unshift({ requestId: row.requestId, status: 'COMPLETED', role: 'COMPLETER', term: { _id: termId, name: 'Winter 2026' }, previousAssignment: previous, newAssignment: state.own, completedAt: new Date().toISOString() })
      return json({ requestId: row.requestId, status: 'COMPLETED', previousAssignment: previous, newAssignment: state.own, schedule: [], slots: [], expiredRequestId: null })
    }
    return json({ error: `Unhandled ${method} ${path}` }, 500)
  })
  return state
}

test('a student sends, edits and withdraws a whole-schedule swap request', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/swap')
  await expect(page.getByText(/Swap requests are open until/)).toBeVisible()
  const send = page.getByRole('button', { name: /Send request/ })
  await expect(send).toBeDisabled()

  await page.getByRole('button', { name: 'G1 · T2' }).click()
  await page.getByRole('button', { name: 'G2 · T3' }).click()
  await send.click()
  await expect(page.getByText('Swap request sent')).toBeVisible()
  expect(state.posts).toEqual([{ preferences: [{ groupNumber: 1, tutorialNumber: 2 }, { groupNumber: 2, tutorialNumber: 3 }] }])

  await expect(page.getByRole('heading', { name: 'Your open swap request' })).toBeVisible()
  await expect(page.getByText('In your request')).toHaveCount(2)
  await page.getByRole('button', { name: 'G2 · T3' }).click()
  await page.getByRole('button', { name: /Save changes/ }).click()
  await expect(page.getByText('Swap request updated')).toBeVisible()
  expect(state.patches).toEqual([{ preferences: [{ groupNumber: 1, tutorialNumber: 2 }] }])

  await page.getByRole('button', { name: /Withdraw request/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Withdraw request' }).click()
  await expect(page.getByText('Swap request withdrawn')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Request a swap' })).toBeVisible()

  await page.getByRole('tab', { name: /My requests/ }).click()
  await expect(page).toHaveURL(/tab=mine/)
  await expect(page.getByRole('row').filter({ hasText: 'Withdrawn' })).toContainText('G1 · T2')
})

test('a student takes an anonymous open request and sees a lost race', async ({ page }) => {
  const state = await fixture(page, {
    open: [
      { requestId: id(70), requesterGroup: { groupNumber: 2, tutorialNumber: 3 }, desiredGroups: [{ groupNumber: 1, tutorialNumber: 1 }] },
      { requestId: id(71), requesterGroup: { groupNumber: 1, tutorialNumber: 2 }, desiredGroups: [{ groupNumber: 1, tutorialNumber: 1 }] },
    ],
  })
  await page.goto('/swap?tab=open')
  await expect(page.getByText(/These students want your place, Group 1 \/ Tutorial 1/)).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(2)

  await page.getByRole('button', { name: 'Swap into Group 2 / Tutorial 3' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Swap schedules' }).click()
  await expect(page.getByText("You're now in Group 2 / Tutorial 3")).toBeVisible()
  expect(state.completes).toEqual([null])
  await expect(page.getByText('You are in Group 2 / Tutorial 3')).toBeVisible()

  state.goneOnComplete = true
  await page.getByRole('button', { name: 'Swap into Group 1 / Tutorial 2' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Swap schedules' }).click()
  await expect(page.getByText('This swap is no longer available')).toBeVisible()
  await expect(page.getByText('No one has asked for your place yet')).toBeVisible()

  await page.getByRole('tab', { name: /My requests/ }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Taken by you' })).toContainText('G2 · T3')
})

test('after the swap deadline the request controls stay visible but disabled', async ({ page }) => {
  await fixture(page, {
    closed: true,
    mine: [
      { _id: id(61), status: 'EXPIRED', originalAssignment: { groupNumber: 1, tutorialNumber: 1 }, preferences: [{ groupNumber: 1, tutorialNumber: 2 }], submittedAt: new Date(Date.now() - 3 * DAY).toISOString(), lastEditedAt: null, closedAt: new Date(Date.now() - DAY).toISOString(), closeReason: 'SWAP_WINDOW_CLOSED', closeMessage: 'The swap request deadline has passed.' },
    ],
  })
  await page.goto('/swap')
  await expect(page.getByText(/The swap deadline passed on/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Send request/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'G1 · T2' })).toBeDisabled()

  await page.getByRole('tab', { name: /Open requests/ }).click()
  await expect(page.getByText("Swaps aren't available right now")).toBeVisible()
  await expect(page.getByText('The swap request deadline has passed.')).toBeVisible()

  await page.getByRole('tab', { name: /My requests/ }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Expired' })).toContainText('The swap request deadline has passed.')
})
