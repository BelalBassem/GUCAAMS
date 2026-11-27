import { expect, test } from '@playwright/test'

const id = (number) => number.toString(16).padStart(24, '0')
const advisor = { id: id(1), fullName: 'Test Advisor', role: 'advisor', email: 'advisor@guc.edu.eg' }
const student = {
  id: id(2), fullName: 'Salma Hassan', role: 'advising_student', email: 'salma@student.guc.edu.eg',
  studentType: 'ADVISING', studentId: '64-12345', assignedAdvisor: advisor, currentSemester: 5,
  major: 'Computer Science and Engineering', accountStatus: 'ACTIVE',
}
const planId = id(3)
const course = {
  id: id(4), code: 'CSEN 301', name: 'Programming', creditHours: 4, courseType: 'CORE',
  usualSeason: 'Winter', confirmedSummerTerms: ['Summer Round 2 2027'],
}
const terms = [
  { name: 'Winter 2026', season: 'Winter', semester: 5, standardLimit: 30, creditLimit: 34 },
  { name: 'Spring 2027', season: 'Spring', semester: 6, standardLimit: 30, creditLimit: 34 },
  { name: 'Summer Round 1 2027', season: 'Summer Round 1', semester: 6, standardLimit: 10, creditLimit: 10 },
  { name: 'Summer Round 2 2027', season: 'Summer Round 2', semester: 6, standardLimit: 10, creditLimit: 10 },
]
const warning = 'Summer offering unconfirmed'

async function fixture(page, user, status = null) {
  const state = {
    status, placedTerm: status ? terms[2].name : null, confirmed: false, unknown: [], saved: [],
    requiredCourses: [course], eligibility: { eligible: false }, eligibilityStatus: 200,
  }
  const plan = () => ({
    id: planId, student, advisor, status: state.status,
    terms: terms.map((term) => ({ ...term, plannedHours: term.name === state.placedTerm ? 4 : 0 })),
    entries: state.placedTerm ? [{ term: state.placedTerm, course, summerOfferingConfirmed: state.confirmed }] : [],
    problems: [], complete: Boolean(state.placedTerm),
  })
  await page.addInitScript((account) => sessionStorage.setItem('acl.session',
    JSON.stringify({ token: 'intercepted', user: { ...account, role: account.role.toUpperCase() } })), user)
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api', '')
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/users/me') return json(user)
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === `/users/students/${student.id}`) return json(student)
    if (path === `/advising-students/${student.id}`) return json({ student })
    if (path === `/exit-exam-requests/eligibility/${student.id}`) return json(state.eligibility, state.eligibilityStatus)
    if (path === '/exit-exam-requests' || path === '/exit-exam-requests/me') return json({ requests: [] })
    if (path === `/graduation-plans/options/${student.id}`) return json({
      student, terms, requiredCourses: state.requiredCourses, electiveOptions: [], electiveSlots: 0,
      existingPlan: state.status ? { id: planId, status: state.status, createdByMe: true } : null,
    })
    if (path === `/graduation-plans/${planId}` || path === '/graduation-plans/me') return json(plan())
    if (path === '/graduation-plans' && request.method() === 'POST') {
      const body = request.postDataJSON()
      state.saved.push(body)
      state.placedTerm = body.entries[0]?.term
      state.status = 'DRAFT'
      return json(plan(), 201)
    }
    state.unknown.push(path)
    return json({ error: `Unexpected endpoint ${path}` }, 404)
  })
  return state
}

test('the Advisor can find the exit exam and retry eligibility without losing the draft', async ({ page }) => {
  const state = await fixture(page, advisor, 'DRAFT')
  const failed = {
    id: id(6), code: 'MATH401', name: 'Mathematics IV', creditHours: 4, usualSeason: 'Spring',
    prerequisites: [course.code], courseType: 'CORE',
  }
  state.requiredCourses.push(failed)
  state.placedTerm = terms[3].name
  state.eligibilityStatus = 503
  state.eligibility = { error: 'Eligibility is temporarily unavailable' }
  await page.goto(`/students/${student.id}/graduation-plan`)

  const section = page.getByRole('region', { name: 'Exit exam', exact: true })
  await expect(section.getByText('Couldn’t check exit-exam eligibility', { exact: true })).toBeVisible()
  state.eligibilityStatus = 200
  state.eligibility = {
    eligible: true, course: failed, failedCourses: [failed], reasonTypes: ['NO_VALID_PLACEMENT'],
  }
  await section.getByRole('button', { name: 'Try again' }).click()
  await expect(section.getByText('MATH401 has no valid placement in this draft.', { exact: true })).toBeVisible()
  await section.getByRole('button', { name: 'Request exit exam', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Request an exit exam' })
  await expect(dialog).toContainText('MATH401')
  expect(state.saved).toEqual([])
  expect(state.unknown).toEqual([])
})

test('Advisor starts in the active Winter and can save an unconfirmed Summer placement in either view', async ({ page }) => {
  const state = await fixture(page, advisor)
  await page.goto(`/students/${student.id}/graduation-plan`)
  const stairs = page.getByRole('group', { name: 'Graduation staircase for 4 terms' })
  await expect(stairs).toBeVisible()
  expect(await stairs.getByRole('region').evaluateAll((steps) => steps.map((step) => step.getAttribute('aria-label'))))
    .toEqual(terms.map((term) => term.name))
  await expect(page.getByText('Usually offered in Winter', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /CSEN 301/ }).click()
  await stairs.getByRole('button', { name: 'Place CSEN 301 in Spring 2027' }).click()
  await expect(stairs.getByText(/Usually offered in Winter. Choose/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Save draft/ })).toBeDisabled()

  await page.getByRole('button', { name: 'List', exact: true }).click()
  const select = page.getByRole('combobox', { name: 'Term for CSEN 301' })
  await select.selectOption('Summer Round 2 2027')
  await expect(page.getByText(warning, { exact: true })).toHaveCount(0)
  await select.selectOption('Summer Round 1 2027')
  await expect(page.getByText(warning, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Staircase', exact: true }).click()
  await expect(stairs.getByText(warning, { exact: true })).toBeVisible()
  expect(state.saved).toEqual([{ studentId: student.id, entries: [{ courseId: course.id, term: 'Summer Round 1 2027' }] }])
  expect(state.unknown).toEqual([])
})

for (const [user, path, status] of [
  [{ id: id(5), fullName: 'Test Coordinator', role: 'coordinator' }, `/graduation-plans/${planId}`, 'SUBMITTED'],
  [student, '/graduation-plan', 'ACCEPTED'],
]) {
  test(`${user.role} sees the current Summer confirmation warning in both plan views`, async ({ page }) => {
    const state = await fixture(page, user, status)
    await page.goto(path)
    await expect(page.getByText(warning, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'List', exact: true }).click()
    await expect(page.getByText(warning, { exact: true })).toBeVisible()
    state.confirmed = true
    await page.reload()
    await expect(page.getByText(course.code, { exact: true })).toBeVisible()
    await expect(page.getByText(warning, { exact: true })).toHaveCount(0)
    expect(state.unknown).toEqual([])
  })
}
