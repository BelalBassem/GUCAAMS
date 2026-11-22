import { test, expect } from '@playwright/test'

const id = (n) => n.toString(16).padStart(24, '0')
const studentId = id(3), termId = id(5), courseId = id(20)
const term = { id: termId, name: 'Winter 2026' }
const statuses = ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']
const blockers = statuses.slice(1)
const student = { id: studentId, fullName: 'Salma Hassan', email: 'salma@student.guc.edu.eg', studentId: '64-12345',
  studentType: 'ADVISING', major: 'Computer Science and Engineering', currentSemester: 6, isActive: true,
  accountStatus: 'ACTIVE', assignedAdvisor: { id: id(1), fullName: 'Belal Advisor' },
  workflowStatuses: statuses, blockingSteps: blockers, academicTerm: term, advisingReasons: ['FAILED_COURSES'] }
const meeting = { day: 'Saturday', slot: 1, roomLocation: 'C5.110', weekPattern: 'EVERY_WEEK', groupNumber: 1, instructors: [{ name: 'Dr Lecturer' }] }
const course = { courseId, code: 'CSEN 602', name: 'Networks', creditHours: 2, details: { LECTURE: [{ meetings: [meeting] }] } }

async function fixture(page, role = 'coordinator') {
  const user = role === 'advising_student' ? { ...student, role, major: { name: student.major } }
    : { id: id(1), fullName: 'Test Staff', role, email: 'staff@guc.edu.eg' }
  const state = { unknown: [], calls: [], courseStatus: 'READY_FOR_STUDENT_REVIEW' }
  await page.addInitScript((user) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'intercepted', user: { ...user, role: user.role.toUpperCase() } })), user)
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '')
    state.calls.push(path)
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/users/me') return json(user)
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/users/students') return json([student, { ...student, id: id(4), fullName: 'Unblocked Student', studentId: '64-4321', workflowStatuses: ['READY_FOR_STUDENT_REVIEW', 'READY_TO_PROCESS'], blockingSteps: [] }])
    if (path === '/dashboard/pending-work') return json({ academicTerm: term, generatedAt: '2026-11-16T12:00:00Z', items: [], unlinkedItems: [],
      students: [student, { ...student, id: id(4), fullName: 'Unblocked Student', studentId: '64-4321', workflowStatuses: ['READY_FOR_STUDENT_REVIEW', 'READY_TO_PROCESS'], blockingSteps: [] }] })
    if (path === `/users/students/${studentId}`) return json(student)
    if (path === `/advising-students/${studentId}`) return json({ student })
    if (path === '/advisors') return json({ advisors: [] })
    if (path === `/students/${studentId}/advising-summary`) return json({ workflowStatuses: statuses, blockingSteps: blockers,
      advisingReasons: student.advisingReasons, allowance: { semester: 6, base: 30, probationAllowance: 30, extra: 2, allowed: 32 },
      bachelorEligibility: { eligible: false, missing: ['RPW must be completed'] } })
    if (path === '/terms') return json({ terms: [{ _id: termId, name: term.name, isActive: true }] })
    if (path === '/rooms') return json({ rooms: [] })
    if (path === `/schedule/view/${studentId}`) return json({ status: 'DRAFT', academicTerm: term,
      timetable: [{ ...course, slots: [{ meetings: [{ ...meeting, type: 'LECTURE' }] }] }] })
    if (path === '/schedule/my-courses') return state.courseStatus === 'DRAFT' ? json({ error: 'Schedule not shared' }, 404)
      : json({ term: term.name, academicTerm: term, status: state.courseStatus, courses: [course], totalCreditHours: 2 })
    state.unknown.push(path)
    return json({ error: `Unexpected endpoint: ${path}` }, 404)
  })
  return state
}

test('directory displays and filters all workflow statuses and blocking steps', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/students')
  const row = page.getByRole('link', { name: 'Open Salma Hassan, 64-12345', exact: true })
  for (const label of ['Ready for Student Review', 'Change Request Pending', 'Pending Approval', 'Awaiting Payment Choice']) {
    await expect(row.getByText(label, { exact: true }).first()).toBeVisible()
  }
  await page.getByRole('combobox', { name: 'Workflow status' }).selectOption('PENDING_APPROVAL')
  await expect(row).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open Unblocked Student, 64-4321', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByRole('combobox', { name: 'Blocking step' }).selectOption('AWAITING_PAYMENT_CHOICE')
  await expect(row).toBeVisible()
  expect(state.unknown).toEqual([])
})

test('#122 dashboard retains unblocked students alongside every simultaneous blocked state', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/dashboard')
  const students = page.getByRole('region', { name: 'All students and workflow statuses' })
  await expect(students.getByText('Salma Hassan', { exact: true })).toBeVisible()
  await expect(students.getByText('Unblocked Student', { exact: true })).toBeVisible()
  await expect(students.getByText('Ready to Process', { exact: true })).toBeVisible()
  for (const label of ['Pending Approval', 'Awaiting Payment Choice']) await expect(students.getByText(label, { exact: true }).first()).toBeVisible()
  expect(state.unknown).toEqual([])
})

for (const role of ['administrator', 'coordinator', 'advisor']) {
  test(`#59 ${role} sees the real summary, allowances, bachelor eligibility and every blocker`, async ({ page }) => {
    const state = await fixture(page, role)
    await page.goto(`/students/${studentId}/overview`)
    const summary = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Advising summary', exact: true }) }).last()
    await expect(page.getByRole('heading', { name: 'Advising summary', exact: true })).toBeVisible()
    await expect(summary.getByRole('definition').filter({ hasText: /^32 credit hours/ })).toBeVisible()
    await expect(page.getByText('2 credit hours', { exact: true })).toBeVisible()
    await expect(page.getByText('RPW must be completed', { exact: true })).toBeVisible()
    for (const label of ['Pending Approval', 'Awaiting Payment Choice']) await expect(summary.getByText(label, { exact: true }).first()).toBeVisible()
    expect(state.unknown).toEqual([])
  })
}

test('#31 Administrator opens the draft timetable read-only while it remains hidden from the student', async ({ page }) => {
  const state = await fixture(page, 'administrator')
  await page.goto(`/students/${studentId}/schedule`)
  await expect(page.getByRole('heading', { name: 'Winter 2026 schedule', exact: true })).toBeVisible()
  await expect(page.getByText('Read-only', { exact: true }).first()).toBeVisible()
  await expect(page.getByText("Salma can't see this yet.", { exact: true })).toBeVisible()
  await expect(page.getByText('CSEN 602', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /process|reopen|save/i })).toHaveCount(0)
  expect(state.unknown).toEqual([])
})

test('advising My Courses reads registrations and meeting details independently, and hides reopened drafts', async ({ page }) => {
  const state = await fixture(page, 'advising_student')
  for (const status of ['READY_FOR_STUDENT_REVIEW', 'PROCESSED']) {
    state.courseStatus = status
    await page.goto('/courses')
    const row = page.locator('tbody tr').filter({ hasText: 'CSEN 602' })
    await expect(row).toBeVisible()
    await row.click()
    await expect(page.getByRole('heading', { name: 'Networks', exact: true })).toBeVisible()
    await expect(page.getByText('C5.110', { exact: true })).toBeVisible()
    await expect(page.getByText('Instructor: Dr Lecturer', { exact: true })).toBeVisible()
  }
  state.courseStatus = 'DRAFT'
  await page.reload()
  await expect(page.getByText('No registered courses to show yet', { exact: true })).toBeVisible()
  expect(state.calls).not.toContain(`/schedule/view/${studentId}`)
  expect(state.calls).not.toContain('/rooms')
  expect(state.unknown).toEqual([])
})
