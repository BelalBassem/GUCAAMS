import { test, expect } from '@playwright/test'

const id = (number) => number.toString(16).padStart(24, '0')
const studentId = id(3),
  draftId = id(7),
  termId = id(5),
  requestId = id(8)
const builderPath = `/students/${studentId}/builder`
const course = {
  courseId: id(20),
  offeringId: id(21),
  code: 'MATH 202',
  name: 'Mathematics II',
  creditHours: 6,
  recommendedSemester: 2,
  lectureHours: 2,
  tutorialHours: 2,
  labHours: 2,
}
const unpublished = { ...course, courseId: id(22), offeringId: id(23), code: 'CSEN 602', name: 'Computer Networks', recommendedSemester: 6 }
const slot = (key, componentType, day, position, group, remaining = 3, pattern = 'EVERY_WEEK') => ({
  slotId: `TUTORIAL:${key}:opaque`,
  offeringId: course.offeringId,
  sourceTemplateId: id(40 + group),
  componentType,
  day,
  slot: position,
  weekPattern: pattern,
  startTime: position === 1 ? '08:15' : '10:00',
  endTime: position === 1 ? '09:45' : '11:30',
  room: id(50),
  roomLocation: `C5.${100 + group}`,
  instructor: { userId: id(60), name: 'Dr. Mona' },
  groupNumber: group,
  tutorialNumber: group,
  capacity: componentType === 'LECTURE' ? 20 : 10,
  remainingCapacity: remaining,
  selected: false,
  clashes: [],
})

async function fixture(page, settings = {}) {
  const state = {
    exists: settings.exists ?? true,
    revision: 0,
    status: settings.processed ? 'PROCESSED' : settings.ready ? 'READY_FOR_STUDENT_REVIEW' : 'DRAFT',
    blockers: settings.blockers ?? [],
    lifecycle: [],
    failNextStatus: settings.failNextStatus ?? null,
    selected: settings.selected ?? [],
    requests: [],
    puts: [],
    queueCalls: [],
    unknown: [],
    failNext: null,
    activeReads: 0,
    meetings: [
      slot('L-A', 'LECTURE', 'monday', 1, 1),
      slot('L-D', 'LECTURE', 'tuesday', 1, 4),
      slot('T-B', 'TUTORIAL', 'wednesday', 2, 2),
      slot('P-C', 'LAB', 'thursday', 1, 3),
      slot('T-FULL', 'TUTORIAL', 'saturday', 1, 5, 0),
    ],
  }
  const ownCourse = { ...course, ...(settings.course ?? {}) }
  const user = {
    id: id(settings.asStudent ? 3 : settings.otherAdvisor ? 99 : settings.coordinator ? 2 : 1),
    fullName: settings.coordinator ? 'Coordinator' : 'Belal Advisor',
    email: 'belal@guc.edu.eg',
    role: settings.asStudent ? 'advising_student' : settings.coordinator ? 'coordinator' : 'advisor',
    ...(settings.asStudent ? { studentId: '64-12345', currentSemester: 6 } : {}),
  }
  const student = {
    id: studentId,
    fullName: 'Salma Hassan',
    email: 'salma@student.guc.edu.eg',
    studentId: '64-12345',
    studentType: 'ADVISING',
    major: 'Computer Science and Engineering',
    currentSemester: 6,
    academicStanding: 'Good Standing',
    assignedAdvisor: { id: id(1), fullName: 'Belal Advisor' },
    accountStatus: 'ACTIVE',
  }
  const request = (extra = {}) => ({
    id: requestId,
    draftId,
    student: { id: studentId, fullName: student.fullName, studentId: student.studentId, email: student.email },
    advisor: { id: id(1), fullName: 'Belal Advisor', email: user.email },
    course: { id: course.courseId, code: course.code, name: course.name },
    academicTerm: { id: termId, name: 'Spring 2027' },
    status: 'PENDING',
    submittedAt: '2026-11-12T08:00:00Z',
    explanation: 'Please review makeup eligibility.',
    decision: null,
    academicEvidence: {
      completedCreditHours: 160,
      unpassedFailedCourseCount: 2,
      firstMakeupEntitlement: true,
      secondMakeupFailureCountEligible: true,
      enrollments: [{ term: { name: 'Spring 2025' }, grade: 'F', hasAssessmentHistory: false }],
      assessments: [],
      restrictedPairsRequireCoordinatorReview: true,
    },
    ...extra,
  })
  if (settings.pending) state.requests = [request()]
  const response = () => {
    const selectedMeetings = state.selected.map((slotId) => ({ offeringId: ownCourse.offeringId, slotId }))
    const selected = state.selected.map((key) => state.meetings.find((meeting) => meeting.slotId === key) ?? { slotId: key, unavailable: true })
    const approved = state.requests.some((row) => row.status === 'APPROVED')
    const complete = ['LECTURE', 'TUTORIAL', 'LAB'].every(
      (type) => selected.filter((meeting) => meeting.componentType === type).length === Math.ceil(ownCourse[`${type.toLowerCase()}Hours`] / 2),
    )
    const issues =
      approved && !selected.length
        ? [{ code: 'EMPTY_SCHEDULE', severity: 'ERROR', message: 'Select at least one course.' }]
        : complete
          ? []
          : [
              {
                code: 'MISSING_COMPONENT_SLOTS',
                severity: 'ERROR',
                offeringId: ownCourse.offeringId,
                courseId: ownCourse.courseId,
                message: 'Complete the lecture, tutorial and lab meetings.',
              },
            ]
    const creditHours = {
      selected: selected.length ? 6 : 0,
      standard: 30,
      allowed: settings.allowed ?? 30,
      extra: 0,
      remaining: (settings.allowed ?? 30) - (selected.length ? 6 : 0),
    }
    return {
      schedule: {
        _id: draftId,
        student: studentId,
        advisor: id(1),
        academicTerm: termId,
        semesterNumber: 6,
        status: state.status,
        revision: state.revision,
        selectedMeetings,
        mandatoryOfferingIds: selected.length ? [ownCourse.offeringId] : [],
        nonMandatoryOfferingIds: [],
        courses: selected.length
          ? [
              {
                offeringId: ownCourse.offeringId,
                courseId: ownCourse.courseId,
                code: course.code,
                name: course.name,
                creditHours: 6,
                mandatory: true,
                mandatoryExemptForTerm: approved,
                slots: selected,
              },
            ]
          : [],
        updatedAt: '2026-11-12T09:15:00Z',
      },
      creditHours,
      validation: { valid: !issues.length, issues, creditHours, revision: state.revision },
      preferences:
        settings.preferences === false
          ? null
          : { days: { MON: 'PREFER' }, timeRanges: [], groups: ['2', '3'], priority: ['day:MON', 'groups'], note: 'Avoid late labs.' },
    }
  }
  await page.addInitScript(
    ({ user }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user: { ...user, role: user.role.toUpperCase() } })),
    { user },
  )
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.replace('/api', ''),
      method = req.method()
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json(user)
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === `/advising-students/${studentId}`) return json({ student })
    if (path === `/users/students/${studentId}`) return json(student)
    if (path === '/advisors') return json({ advisors: [{ id: id(1), fullName: 'Belal Advisor', email: user.email, role: 'advisor', isActive: true }] })
    if (path === '/terms') return json({ terms: [{ _id: termId, name: 'Spring 2027', isActive: true }] })
    if (path === `/terms/${termId}`)
      return settings.archived
        ? json({ error: 'Term not found' }, 404)
        : json({ term: { _id: termId, name: 'Spring 2027', isActive: true, isArchived: false } })
    if (path === '/advising-schedules' && method === 'GET') {
      state.activeReads++
      return json(state.exists ? response() : { schedule: null })
    }
    if (path === '/advising-schedules' && method === 'POST') {
      if (settings.creationClosed) return json({ code: 'ADVISING_WINDOW_CLOSED', error: 'The advising creation window is closed.' }, 403)
      state.exists = true
      return json({ schedule: response().schedule }, 201)
    }
    if (path === `/advising-schedules/${draftId}`) return json(response())
    if (path === `/advising-schedules/${draftId}/course-options`)
      return json({
        mandatory: settings.unavailable || state.requests.some((row) => row.status === 'APPROVED') ? [] : [ownCourse],
        nonMandatory: [unpublished],
        elective: settings.elective ? [{ ...unpublished, offeringId: id(24), blockNumber: 1 }] : [],
        electiveRequirement: settings.elective ? { remainingCount: 2, allowedSelectionCount: 1 } : null,
      })
    if (path.endsWith('/mandatory-removal-requests') && path.startsWith('/advising-schedules/')) {
      if (method === 'GET') return json({ requests: state.requests })
      const body = req.postDataJSON()
      const nextId = id(8 + state.requests.length)
      state.requests.unshift(request({ id: nextId, explanation: body.reason }))
      return json({ request: { _id: nextId, status: 'PENDING' } }, 201)
    }
    if (path === `/advising-schedules/${draftId}/courses/${unpublished.offeringId}/slots`)
      return json({ offeringId: unpublished.offeringId, eligible: true, slots: [] })
    if (path === `/advising-schedules/${draftId}/courses/${ownCourse.offeringId}/slots`) {
      const excluded = state.requests.some((row) => row.status === 'APPROVED')
      if (method === 'GET')
        return json({
          offeringId: ownCourse.offeringId,
          eligible: !settings.unavailable && !excluded,
          slots: settings.noMeetings || excluded ? [] : state.meetings.map((meeting) => ({ ...meeting, selected: state.selected.includes(meeting.slotId) })),
        })
      const body = req.postDataJSON()
      state.puts.push(body)
      if (excluded && body.slotIds.length) return json({ code: 'COURSE_INELIGIBLE', error: 'This course is excluded from scheduling for this term.' }, 409)
      if (settings.saveDelay) await new Promise((resolve) => setTimeout(resolve, settings.saveDelay))
      if (state.failNext) {
        const failure = state.failNext
        state.failNext = null
        if (failure.commit) {
          state.selected = body.slotIds
          state.revision++
        }
        if (failure.abort) return route.abort('failed')
        if (failure.code === 'SCHEDULE_CHANGED') state.revision++
        return json({ code: failure.code, error: failure.message }, 409)
      }
      if (body.expectedRevision !== state.revision) return json({ code: 'SCHEDULE_CHANGED', error: 'The schedule changed.' }, 409)
      state.selected = body.slotIds
      state.revision++
      const data = response()
      delete data.preferences
      return json(data)
    }
    // #81 / #82 as processBuilder / reopenBuilder answer them.
    if (path === `/advising-schedules/${draftId}/process` || path === `/advising-schedules/${draftId}/reopen`) {
      const action = path.endsWith('/process') ? 'process' : 'reopen'
      const body = req.postDataJSON()
      state.lifecycle.push({ action, body })
      const refuse = (code, error, extra = {}) => json({ code, error, ...extra }, 409)
      if (state.failNextStatus) {
        const code = state.failNextStatus
        state.failNextStatus = null
        state.revision++
        return refuse(code, 'The schedule changed; reload before saving')
      }
      if (body.expectedRevision !== state.revision) return refuse('SCHEDULE_CHANGED', 'The schedule changed; reload before saving')
      if (action === 'process') {
        if (state.status !== 'READY_FOR_STUDENT_REVIEW') return refuse('SCHEDULE_NOT_READY', 'Mark the schedule Ready for Student Review before processing it')
        if (state.blockers.length) return refuse('PROCESSING_BLOCKED', 'Resolve the pending requests before processing', { blockers: state.blockers })
        state.status = 'PROCESSED'
      } else {
        if (state.status !== 'PROCESSED') return refuse('SCHEDULE_NOT_PROCESSED', 'Only a processed schedule can be reopened')
        if (!body.reason?.trim()) return json({ code: 'INVALID_REQUEST', error: 'A reason is required to reopen the schedule' }, 400)
        state.status = 'DRAFT'
      }
      state.revision++
      const data = response()
      delete data.preferences
      return json({ ...data, unchanged: false })
    }
    if (path.endsWith('/ready-for-review')) {
      state.status = 'READY_FOR_STUDENT_REVIEW'
      state.revision++
      const data = response()
      delete data.preferences
      return json(data)
    }
    if (path === '/mandatory-removal-requests') {
      state.queueCalls.push(Object.fromEntries(url.searchParams))
      return json({
        requests: [request({ id: id(8 + Number(url.searchParams.get('page') ?? 1) - 1) })],
        page: Number(url.searchParams.get('page') ?? 1),
        limit: 25,
        total: 26,
      })
    }
    if (path === `/mandatory-removal-requests/${requestId}`) return json({ request: state.requests[0] ?? request() })
    if (path.match(/\/mandatory-removal-requests\/[^/]+\/(approve|reject)$/)) {
      const approved = path.endsWith('/approve'),
        body = req.postDataJSON()
      if (state.alreadyDecided) {
        state.requests = [
          request({
            status: 'REJECTED',
            decision: { note: 'Already recorded', decidedAt: '2026-11-12T10:00:00Z', decidedBy: { fullName: 'Another Coordinator' } },
          }),
        ]
        return json({ code: 'NOT_PENDING', error: 'Already decided.' }, 409)
      }
      state.requests = [
        request({
          status: approved ? 'APPROVED' : 'REJECTED',
          decision: { note: body.note, decidedAt: '2026-11-12T10:00:00Z', decidedBy: { fullName: 'Coordinator' } },
        }),
      ]
      if (approved) {
        state.selected = []
        state.revision++
      }
      return json({ request: state.requests[0] })
    }
    if (path === `/students/${studentId}/mandatory-courses`)
      return json({ failedCourses: [{ id: course.courseId, code: course.code, name: course.name, grade: 'F' }], unattendedCourses: [] })
    if (path === '/rooms') return json({ rooms: [] })
    if (path === `/schedule/view/${studentId}`)
      return state.status !== 'READY_FOR_STUDENT_REVIEW'
        ? json({ error: 'No schedule is ready for student review' }, 404)
        : json({
            status: state.status,
            processed: false,
            exportable: false,
            term: { id: termId, name: 'Spring 2027' },
            student: { id: studentId, semester: 6 },
            timetable: [
              {
                courseId: course.courseId,
                courseCode: course.code,
                courseName: course.name,
                creditHours: 6,
                slots: state.meetings
                  .filter((meeting) => state.selected.includes(meeting.slotId))
                  .map((meeting) => ({ meetings: [{ ...meeting, type: meeting.componentType }] })),
              },
            ],
          })
    if (path === '/schedule/my-courses')
      return state.status !== 'READY_FOR_STUDENT_REVIEW'
        ? json({ error: 'No schedule is ready for student review' }, 404)
        : json({ totalCreditHours: 6, courses: [{ courseId: course.courseId, code: course.code, name: course.name, creditHours: 6 }] })
    state.unknown.push(`${method} ${path}`)
    return json({ error: `Unexpected test API: ${method} ${path}` }, 501)
  })
  return state
}

const openMath = async (page) => {
  await page.getByRole('button', { name: /MATH 202 · Mathematics II/ }).click()
  // Meetings are chosen right on the builder's timetable, not in a dialog.
  return page.getByRole('region', { name: 'Choose meetings for MATH 202' })
}
const meetingButton = (dialog, type, group) =>
  dialog
    .getByRole('table')
    .getByRole('button')
    .filter({ hasText: type })
    .filter({ hasText: new RegExp(`${type === 'Lecture' ? 'Group' : type} ${group}(?:\\D|$)`) })

test('creates an empty draft, autosaves mixed groups, resumes, shares and remains editable', async ({ page }) => {
  const state = await fixture(page, { exists: false, saveDelay: 80 })
  await page.goto(builderPath)
  await expect(page.getByRole('table', { name: 'Selected weekly timetable' })).toBeVisible()
  await page.getByRole('button', { name: 'Create draft' }).click()
  await expect(page.getByText('Spring 2027', { exact: true })).toBeVisible()
  const dialog = await openMath(page)
  await expect(dialog.getByText('Lecture 0/1')).toBeVisible()
  await meetingButton(dialog, 'Lecture', 1).click()
  await expect(dialog.getByText('Lecture 1/1')).toBeVisible()
  await expect.poll(() => state.selected.length).toBe(1)
  await expect(page.getByLabel('Schedule summary').getByText('6', { exact: true })).toBeVisible()
  await meetingButton(dialog, 'Tutorial', 2).click()
  await expect(dialog.getByText('Tutorial 1/1')).toBeVisible()
  await meetingButton(dialog, 'Lab', 3).click()
  await expect(dialog.getByText('Lab 1/1')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Avoid late labs.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /MATH 202 ·/ })).toContainText('Lab 1/1')
  // With the mandatory course complete, the optional courses unlock.
  await expect(page.getByRole('button', { name: /CSEN 602 ·/ })).toBeEnabled()
  await page.getByRole('button', { name: 'Ready for student review' }).click()
  await expect(page.getByText('Visible to the student for review. Advisor editing remains available.')).toBeVisible()
  const again = await openMath(page)
  await meetingButton(again, 'Lecture', 4).click()
  await expect.poll(() => state.selected.includes(state.meetings[1].slotId)).toBe(true)
  expect(state.puts.at(-1).slotIds).toHaveLength(3)
  expect(state.status).toBe('READY_FOR_STUDENT_REVIEW')
  await expect(again.getByRole('button', { name: 'Done' })).toBeEnabled()
  await again.getByRole('button', { name: 'Done' }).click()
  await page.screenshot({ path: '/private/tmp/advising-builder-desktop.png', fullPage: true })
  expect(state.unknown).toEqual([])
})

test('unpublished meetings, physical capacity and atomic failure restore the saved seat', async ({ page }) => {
  const state = await fixture(page, { selected: ['TUTORIAL:L-A:opaque'], preferences: false })
  await page.goto(builderPath)
  await expect(page.getByText('No scheduling preferences submitted.')).toBeVisible()
  // Mandatory courses come first: optional courses stay locked until MATH 202 has every meeting.
  await expect(page.getByRole('button', { name: /CSEN 602 ·/ })).toBeDisabled()
  await expect(page.getByLabel('Other eligible courses').getByText('Finish the mandatory courses first: MATH 202.')).toBeVisible()
  const dialog = await openMath(page)
  await expect(meetingButton(dialog, 'Tutorial', 5)).toBeDisabled()
  await expect(dialog.getByRole('table').getByText('10 / 10 occupied · 0 available')).toBeVisible()
  state.failNext = { code: 'CAPACITY_EXCEEDED', message: 'The final seat was taken by another student.' }
  await meetingButton(dialog, 'Lecture', 4).click()
  await expect(dialog.getByText(/The final seat was taken/)).toBeVisible()
  await expect(meetingButton(dialog, 'Lecture', 1)).toHaveAttribute('aria-pressed', 'true')
  expect(state.selected).toEqual(['TUTORIAL:L-A:opaque'])
  expect(state.puts[0].slotIds).toEqual(['TUTORIAL:L-D:opaque'])
})

test('stale revisions and uncertain committed network errors refresh before a deliberate retry', async ({ page }) => {
  const state = await fixture(page)
  await page.goto(builderPath)
  const dialog = await openMath(page)
  state.failNext = { code: 'SCHEDULE_CHANGED', message: 'The schedule changed.' }
  await meetingButton(dialog, 'Lecture', 1).click()
  await expect(dialog.getByText(/Choose the meeting again/)).toBeVisible()
  expect(state.puts).toHaveLength(1)
  state.failNext = { abort: true, commit: true }
  await meetingButton(dialog, 'Lecture', 1).click()
  await expect(dialog.getByText(/Check it before choosing again/)).toBeVisible()
  await expect(meetingButton(dialog, 'Lecture', 1)).toHaveAttribute('aria-pressed', 'true')
  expect(state.puts).toHaveLength(2)
  await meetingButton(dialog, 'Lecture', 1).click()
  await expect.poll(() => state.selected.length).toBe(0)
  expect(state.puts[2].expectedRevision).toBe(2)
})

test('multiple required meetings have explicit Change targets and weekly/alternating progress', async ({ page }) => {
  const state = await fixture(page, { course: { lectureHours: 3 }, selected: ['TUTORIAL:L-A:opaque'] })
  state.meetings[1].weekPattern = 'ODD_WEEKS'
  state.meetings.push(slot('L-E', 'LECTURE', 'sunday', 1, 6))
  await page.goto(builderPath)
  const dialog = await openMath(page)
  await meetingButton(dialog, 'Lecture', 4).click()
  await expect(dialog.getByText('Lecture 2/2')).toBeVisible()
  await expect(dialog.getByText('1/1 weekly · 1/1 alternating')).toBeVisible()
  await dialog.getByLabel('Saved meetings').getByRole('button', { name: 'Change', exact: true }).first().click()
  await expect(dialog.getByText('Choose a replacement.')).toBeVisible()
  await meetingButton(dialog, 'Lecture', 6).click()
  await expect.poll(() => state.selected.includes('TUTORIAL:L-E:opaque')).toBe(true)
  expect(state.selected).toEqual(['TUTORIAL:L-D:opaque', 'TUTORIAL:L-E:opaque'])
})

test('meetings are picked on the timetable; a component, the course or the whole schedule can be removed', async ({ page }) => {
  const all = ['TUTORIAL:L-A:opaque', 'TUTORIAL:T-B:opaque', 'TUTORIAL:P-C:opaque']
  const state = await fixture(page, { selected: all })
  await page.goto(builderPath)
  const picker = await openMath(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(picker.getByRole('table', { name: 'Meeting alternatives for MATH 202' })).toBeVisible()
  await picker.getByRole('button', { name: 'Remove lab' }).click()
  await expect.poll(() => state.selected).toEqual(['TUTORIAL:L-A:opaque', 'TUTORIAL:T-B:opaque'])
  await expect(picker.getByText('Lab 0/1')).toBeVisible()
  await picker.getByRole('button', { name: 'Remove course' }).click()
  await expect.poll(() => state.selected).toEqual([])
  await meetingButton(picker, 'Lecture', 1).click()
  await expect.poll(() => state.selected).toEqual(['TUTORIAL:L-A:opaque'])
  await picker.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('button', { name: /MATH 202 · Mathematics II/ })).toBeFocused()
  await page.getByRole('button', { name: 'Start over' }).click()
  const confirm = page.getByRole('dialog')
  await expect(confirm).toContainText('Clear this schedule and start over?')
  await confirm.getByRole('button', { name: 'Clear schedule' }).click()
  await expect.poll(() => state.selected).toEqual([])
  await expect(page.getByRole('button', { name: /MATH 202 ·/ })).toContainText('Not selected')
  expect(state.unknown).toEqual([])
})

test('term exemption reason is required, statuses persist after reload and duplicate requests are disabled', async ({ page }) => {
  const state = await fixture(page)
  await page.goto(builderPath)
  await page.getByRole('button', { name: 'Request term exemption', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Spring 2027')
  await expect(dialog).toContainText('The course remains mandatory')
  await dialog.getByRole('button', { name: 'Send request' }).click()
  await expect(dialog.getByText('Enter a reason for the Coordinator.')).toBeVisible()
  await dialog.getByLabel('Reason').fill('Please review my makeup eligibility.')
  await dialog.getByRole('button', { name: 'Send request' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /Request term exemption/ })).toBeDisabled()
  await page.getByText('Term exemption history (1)').click()
  await expect(page.getByText('Please review my makeup eligibility.')).toBeVisible()
  expect(state.requests).toHaveLength(1)
  state.requests[0].status = 'REJECTED'
  await page.reload()
  await expect(page.getByRole('button', { name: 'Request term exemption', exact: true })).toBeEnabled()
})

test('Coordinator queue keeps server pagination and filters in URLs and approval refreshes exact draft', async ({ page }) => {
  const state = await fixture(page, { coordinator: true, pending: true, selected: ['TUTORIAL:L-A:opaque'] })
  await page.goto('/mandatory-removal-requests')
  await page.getByRole('searchbox').fill('MATH')
  await page.getByLabel('Status', { exact: true }).selectOption('PENDING')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByLabel('Advisor', { exact: true }).selectOption(id(1))
  await page.getByLabel('Submitted from').fill('2026-11-01')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page).toHaveURL(/page=2/)
  await expect.poll(() => state.queueCalls.at(-1).page).toBe('2')
  expect(state.queueCalls.at(-1)).toMatchObject({ search: 'MATH', status: 'PENDING', advisorId: id(1), fromDate: '2026-11-01', page: '2', limit: expect.stringMatching(/^\d+$/) })
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('link', { name: /Open Salma Hassan/ }).click()
  await expect(page.getByText('160', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Approve request' }).click()
  await expect(dialog.getByText('Add a note so the requester knows why.')).toBeVisible()
  await dialog.getByLabel('Response note').fill('Approved after evidence review.')
  await dialog.getByRole('button', { name: 'Approve request' }).click()
  await expect(page.getByText('Decision recorded.')).toBeVisible()
  await page.getByRole('link', { name: 'Open matching schedule' }).click()
  await expect(page).toHaveURL(new RegExp(`draftId=${draftId}`))
  await expect(page.getByLabel('Schedule summary').getByText('0', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /MATH 202 · Mathematics II/ })).toHaveCount(0)
  await page.getByText('Term exemption history (1)').click()
  await expect(page.getByText(/Approved after evidence review/)).toBeVisible()
  expect(state.selected).toEqual([])
})

test('duplicate Coordinator decision refreshes its history and reject also needs a note', async ({ page }) => {
  const state = await fixture(page, { coordinator: true })
  state.alreadyDecided = true
  await page.goto(`/mandatory-removal-requests/${requestId}`)
  await page.getByRole('button', { name: 'Reject', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reject request' }).click()
  await expect(dialog.getByText('Add a note so the requester knows why.')).toBeVisible()
  await dialog.getByLabel('Response note').fill('Insufficient evidence.')
  await dialog.getByRole('button', { name: 'Reject request' }).click()
  await expect(page.getByText(/already decided. The recorded decision has been refreshed/)).toBeVisible()
  await expect(page.getByText('Already recorded')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
})

test('other Advisors get an access explanation and archived terms remain read-only', async ({ page }) => {
  const state = await fixture(page, { otherAdvisor: true })
  await page.goto(builderPath)
  await expect(page.getByText('Assigned Advisor access required.')).toBeVisible()
  expect(state.puts).toEqual([])
  await page.unroute('**/api/**')
  const archived = await fixture(page, { archived: true })
  await page.reload()
  await expect(page.getByRole('paragraph').filter({ hasText: /^This term is unavailable or archived/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Ready for student review/ })).toBeDisabled()
  const dialog = await openMath(page)
  await expect(meetingButton(dialog, 'Lecture', 1)).toBeDisabled()
  expect(archived.puts).toEqual([])
})

test('mobile timetable scrolls locally, meeting list supports keyboard and modal restores focus', async ({ page }) => {
  await fixture(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(builderPath)
  const opener = page.getByRole('button', { name: /MATH 202 · Mathematics II/ })
  await opener.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('region', { name: 'Choose meetings for MATH 202' })
  await dialog.getByText('Meeting list', { exact: true }).click()
  const lecture = dialog.getByRole('list').first().getByRole('button').filter({ hasText: 'Lecture' }).first()
  await lecture.focus()
  await page.keyboard.press('Space')
  await expect(dialog.getByText('Lecture 1/1')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeEnabled()
  await page.screenshot({ path: '/private/tmp/advising-builder-mobile.png', fullPage: true })
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(opener).toBeFocused()
  await page.screenshot({ path: '/private/tmp/advising-builder-mobile-closed.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('Ready does not add a Pending-request blocker; remove-all releases server credits and preserves Ready', async ({ page }) => {
  const state = await fixture(page, { pending: true, selected: ['TUTORIAL:L-A:opaque', 'TUTORIAL:T-B:opaque', 'TUTORIAL:P-C:opaque'], allowed: 24 })
  await page.goto(builderPath)
  await expect(page.getByRole('button', { name: 'Ready for student review' })).toBeEnabled()
  await page.getByRole('button', { name: 'Ready for student review' }).click()
  await expect(page.getByText('Visible to the student for review. Advisor editing remains available.')).toBeVisible()
  await page.getByRole('button', { name: 'Remove all slots for MATH 202' }).click()
  await expect.poll(() => state.selected.length).toBe(0)
  await expect(page.getByRole('button', { name: /MATH 202 ·/ })).toContainText('Not selected')
  await expect(page.getByLabel('Schedule summary').getByText('24', { exact: true })).toHaveCount(2)
  expect(state.status).toBe('READY_FOR_STUDENT_REVIEW')
  expect(state.puts.at(-1).slotIds).toEqual([])
})

test('Mandatory Courses tab remains read-only and retains obligations regardless of draft or exemption status', async ({ page }) => {
  const state = await fixture(page, { exists: false, unavailable: true })
  await page.goto(`/students/${studentId}/mandatory-courses`)
  await expect(page.getByRole('cell', { name: 'MATH 202', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Request (removal|term exemption)/ })).toHaveCount(0)
  await expect(page.getByText('Term-specific scheduling exceptions', { exact: true })).toBeVisible()
  expect(state.activeReads).toBe(0)
  state.exists = true
  state.requests = [{ id: requestId, course: { id: course.courseId }, status: 'APPROVED' }]
  await page.reload()
  await expect(page.getByRole('cell', { name: 'MATH 202', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Request (removal|term exemption)/ })).toHaveCount(0)
  expect(state.activeReads).toBe(0)
  expect(state.requests).toHaveLength(1)
})

test('approved course is hidden from scheduling while its request history remains visible', async ({ page }) => {
  const state = await fixture(page, { pending: true })
  await page.goto(builderPath)
  await expect(page.getByRole('button', { name: /MATH 202 · Mathematics II/ })).toBeVisible()
  state.requests[0].status = 'APPROVED'
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(page.getByRole('button', { name: /MATH 202 · Mathematics II/ })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByText('Term exemption history (1)').click()
  await expect(page.getByText('Please review makeup eligibility.')).toBeVisible()
  await expect(page.getByText('Excluded from scheduling for this term. The course remains mandatory to complete in a later term.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /MATH 202 · Mathematics II/ })).toHaveCount(0)
  await page.getByText('Term exemption history (1)').click()
  await expect(page.getByText('Please review makeup eligibility.')).toBeVisible()
  expect(state.puts).toEqual([])
  expect(state.unknown).toEqual([])
})

test('explicit draft links skip active-term lookup and unavailable selections can be removed', async ({ page }) => {
  const state = await fixture(page, { unavailable: true, selected: ['TUTORIAL:L-A:opaque'], noMeetings: true })
  await page.goto(`${builderPath}?draftId=${draftId}`)
  await expect(page.getByText('Selected courses requiring attention')).toBeVisible()
  await expect(page.getByText('Spring 2027', { exact: true })).toBeVisible()
  expect(state.activeReads).toBe(0)
  await page.getByRole('button', { name: /MATH 202 ·/ }).click()
  await expect(page.getByRole('region', { name: 'Choose meetings for MATH 202' }).getByText('No schedule published yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Remove all slots for MATH 202' }).click()
  await expect.poll(() => state.selected.length).toBe(0)
  await expect(page.getByText('Selected courses requiring attention')).toHaveCount(0)
})

test('creation-window refusal is recoverable and existing drafts can still be edited', async ({ page }) => {
  const state = await fixture(page, { exists: false, creationClosed: true })
  await page.goto(builderPath)
  await page.getByRole('button', { name: 'Create draft' }).click()
  await expect(page.getByRole('alert')).toContainText('The advising creation window is closed.')
  state.exists = true
  await page.reload()
  const dialog = await openMath(page)
  await meetingButton(dialog, 'Lecture', 1).click()
  await expect.poll(() => state.selected.length).toBe(1)
})

test('student schedule adapter honors Ready and room locations while Draft stays hidden', async ({ page }) => {
  const state = await fixture(page, { asStudent: true, ready: true, selected: ['TUTORIAL:L-A:opaque'] })
  await page.goto('/schedule')
  await expect(page.getByText('Ready for Student Review', { exact: true })).toBeVisible()
  await expect(page.getByRole('table').getByText('C5.101')).toBeVisible()
  state.status = 'DRAFT'
  await page.reload()
  await expect(page.getByText("Your schedule isn't available yet")).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
})

// ---- #81 process and #82 reopen

const COMPLETE = ['TUTORIAL:L-A:opaque', 'TUTORIAL:T-B:opaque', 'TUTORIAL:P-C:opaque']
const BLOCKERS = [
  { code: 'SLOT_CHANGE_PENDING', message: 'A slot-change request is still pending.', count: 1 },
  { code: 'EXTRA_HOURS_PAYMENT_PENDING', message: 'Approved extra hours are still waiting for the student’s payment choice.', count: 1 },
]

test('processing lists every blocker with where to resolve it, then the processed schedule is read-only until reopened with a reason', async ({ page }) => {
  const state = await fixture(page, { ready: true, selected: COMPLETE, blockers: BLOCKERS })
  await page.goto(builderPath)

  await page.getByRole('button', { name: 'Process schedule' }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog).toContainText("Process Salma Hassan's schedule?")
  await dialog.getByRole('button', { name: 'Process schedule' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Resolve the pending requests above, then process again.')
  const blockers = dialog.getByRole('region', { name: 'What blocks processing' })
  await expect(blockers).toContainText('A slot-change request is still pending.')
  await expect(blockers).toContainText('The student chooses how to pay.')
  await expect(blockers.getByRole('link', { name: 'Open slot-change requests' })).toHaveAttribute('href', '/slot-change-requests?search=64-12345&status=PENDING')
  await expect(blockers.getByRole('link', { name: 'View extra hours' })).toHaveAttribute('href', `/students/${studentId}/extra-hours?draftId=${draftId}`)
  expect(state.status).toBe('READY_FOR_STUDENT_REVIEW')

  // Once the requests are resolved, the retry processes it.
  state.blockers = []
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Schedule processed')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(state.lifecycle.map((entry) => entry.action)).toEqual(['process', 'process'])
  expect(state.lifecycle[1].body).toEqual({ expectedRevision: 0 })
  await expect(page.getByText('Processed · final. The student sees this schedule and can download it.')).toBeVisible()
  // The locked banner (the disabled buttons carry the same reason for screen readers).
  await expect(page.getByText('This schedule is processed and final. Reopen it to make changes.').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove all slots for MATH 202' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Request extra hours/ })).toBeDisabled()
  const picker = await openMath(page)
  await expect(picker.getByText('This schedule is processed and final. Reopen it to make changes.').first()).toBeVisible()
  await picker.getByRole('button', { name: /Done|Close/ }).first().click()

  // Persisted across a reload.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Reopen schedule' })).toBeVisible()

  await page.getByRole('button', { name: 'Reopen schedule' }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('The student stops seeing this schedule')
  await dialog.getByRole('button', { name: 'Reopen schedule' }).click()
  await expect(dialog.getByText('Give a reason. It is kept in the schedule history.')).toBeVisible()
  expect(state.lifecycle).toHaveLength(2)
  await dialog.getByLabel(/Reason for reopening/).fill('  A late grade changed the eligible courses.  ')
  await dialog.getByRole('button', { name: 'Reopen schedule' }).click()
  await expect(page.getByText('Schedule reopened')).toBeVisible()
  expect(state.lifecycle[2]).toEqual({ action: 'reopen', body: { expectedRevision: 1, reason: 'A late grade changed the eligible courses.' } })
  await expect(page.getByText('Draft · hidden from the student.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ready for student review' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Remove all slots for MATH 202' })).toBeEnabled()
  expect(state.unknown).toEqual([])
})

test('a stale revision on process reloads the schedule and the retry sends the new one; a Draft offers no Process', async ({ page }) => {
  const state = await fixture(page, { ready: true, selected: COMPLETE, failNextStatus: 'SCHEDULE_CHANGED' })
  await page.goto(builderPath)

  await page.getByRole('button', { name: 'Process schedule' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Process schedule' }).click()
  await expect(dialog.getByRole('alert')).toContainText('The schedule changed after this page loaded.')
  await dialog.getByRole('button', { name: 'Process schedule' }).click()
  await expect(page.getByText('Schedule processed')).toBeVisible()
  expect(state.lifecycle.map((entry) => entry.body.expectedRevision)).toEqual([0, 1])
})

test('Process is disabled with a reason while blocking validation issues remain', async ({ page }) => {
  await fixture(page, { ready: true, selected: ['TUTORIAL:L-A:opaque'] })
  await page.goto(builderPath)
  await expect(page.getByRole('button', { name: /^Process schedule/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Process schedule/ })).toHaveAttribute('title', 'Resolve the blocking validation issues first.')
})
