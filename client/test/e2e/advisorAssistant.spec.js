import { test, expect } from '@playwright/test'

// AI Advisor Assistant tab (Omar, Sprint 3 extra feature). The API is intercepted:
// a run gains one agent step per poll and then finishes, like the real server.
const id = (number) => number.toString(16).padStart(24, '0')
const studentId = id(3), draftId = id(7)
const path = `/students/${studentId}/assistant`
const slot = (key, offeringId, componentType, day, position, group) => ({ slotId: `S:${key}`, offeringId, componentType, day, slot: position,
  weekPattern: 'EVERY_WEEK', roomLocation: `C7.${200 + group}`, groupNumber: group, instructor: { name: 'Dr. Mona' } })
const course = (offeringId, code, name, kind, slots) => ({ offeringId, courseId: offeringId, code, name, creditHours: 6, kind, slots })
const option = (index, title, day) => ({
  id: `option-${index}`, candidateId: `c${index}`, goal: title, title, summary: `${title} for this student.`, tradeoffs: [`Trade-off of ${title}`],
  facts: ['24 of 30 credit hours', '3 days on campus'], warnings: [], score: 10 - index,
  metrics: { creditHours: 24, allowed: 30, daysOnCampus: 3, freeDays: ['thursday'], gaps: 0, earlyStarts: 0, lateFinishes: 0, preferenceHits: 2, preferenceMisses: 0 },
  courses: [
    course(id(21), 'CSEN 401', 'Computer Programming Lab', 'MANDATORY', [slot(`a${index}`, id(21), 'LECTURE', day, 2, index), slot(`b${index}`, id(21), 'LAB', day, 3, index)]),
    course(id(22), 'ELCT 902', 'Machine Learning', 'ELECTIVE', [slot(`c${index}`, id(22), 'LECTURE', 'sunday', 4, index)]),
  ],
})
const STEPS = [
  { type: 'MODEL', label: 'Agent reasoning', summary: 'Reading the record first.' },
  { type: 'TOOL', tool: 'get_student_snapshot', label: "Read the student's record", summary: 'Semester 9 · allowance 30 h' },
  { type: 'TOOL', tool: 'generate_schedule', label: 'Built "Compact week"', summary: '2 valid schedules · best: 3 days, 24 h' },
  { type: 'TOOL', tool: 'finalize_options', label: 'Selected 3 options', summary: 'Compact week · Mornings · Electives first' },
]
const results = {
  SCHEDULE: { options: [option(1, 'Compact week', 'monday'), option(2, 'Mornings', 'tuesday'), option(3, 'Electives first', 'wednesday')], candidatesConsidered: 5, outstandingMandatory: [] },
  ELECTIVES: { scope: 'THIS_TERM', allowedSelectionCount: 2, electives: [
    { courseId: id(22), code: 'ELCT902', name: 'Machine Learning', track: 'Artificial Intelligence', score: 0.82, reason: 'Strong maths grades and a stated interest in machine learning.',
      factors: [{ factor: 'GRADES', impact: 'positive', detail: 'Grades in related courses: MATH401 (A)' }, { factor: 'INTERESTS', impact: 'positive', detail: 'Matches stated interests: machine' }] },
    { courseId: id(23), code: 'ELCT907', name: 'Cybersecurity', track: 'Systems and Security', score: 0.41, reason: 'Fits the timetable but matches no stated interest.',
      factors: [{ factor: 'AVAILABILITY', impact: 'positive', detail: 'Has meetings with free seats this term' }] },
  ] },
  GRADUATION_PLAN: { summary: 'All remaining courses fit in two terms.', risks: ['Winter 2026 needs 2 extra hours'], existingPlan: null,
    plan: { entries: [{ courseId: id(30), term: 'Winter 2026' }, { courseId: id(31), term: 'Spring 2027' }], electives: [], problems: [], missing: [], unplaced: [], unconfirmedSummer: [], complete: true,
      terms: [{ name: 'Winter 2026', season: 'Winter', semester: 9, plannedHours: 26, standardLimit: 24, creditLimit: 34, extraHoursNeeded: 2, courses: ['CSEN 901'] },
        { name: 'Spring 2027', season: 'Spring', semester: 10, plannedHours: 12, standardLimit: 24, creditLimit: 34, extraHoursNeeded: 0, courses: ['CSEN 1001'] }] } },
}

async function fixture(page, settings = {}) {
  const state = { revision: 0, runs: {}, applies: [], plans: [], polls: 0 }
  const role = settings.coordinator ? 'coordinator' : 'advisor'
  const user = { id: id(1), fullName: 'Belal Advisor', email: 'belal@guc.edu.eg', role }
  const student = { id: studentId, fullName: 'Salma Hassan', email: 'salma@student.guc.edu.eg', studentId: '64-12345', studentType: 'ADVISING',
    major: 'Computer Science and Engineering', currentSemester: 9, academicStanding: 'Good Standing', assignedAdvisor: { id: id(1), fullName: 'Belal Advisor' }, accountStatus: 'ACTIVE' }
  const draft = () => ({ schedule: { _id: draftId, student: studentId, academicTerm: id(5), status: 'DRAFT', revision: state.revision, courses: [], selectedMeetings: [] },
    creditHours: { selected: 0, allowed: 30, remaining: 30 }, validation: { valid: false, issues: [], revision: state.revision } })
  await page.addInitScript(({ user }) => sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user: { ...user, role: user.role.toUpperCase() } })), { user })
  await page.route('**/api/**', async (route) => {
    const req = route.request(), url = new URL(req.url()), apiPath = url.pathname.replace('/api', ''), method = req.method()
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (apiPath === '/users/me') return json(user)
    if (apiPath === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (apiPath === `/advising-students/${studentId}` || apiPath === `/users/students/${studentId}`) return json(apiPath.startsWith('/advising') ? { student } : student)
    if (apiPath === '/advising-schedules' && method === 'GET') return json(draft())
    if (apiPath === '/advisor-assistant/status') return json(settings.engineOnly
      ? { provider: 'none', model: null, local: true, available: false, reason: 'No language model is configured (engine only)' }
      : { provider: 'ollama', model: 'qwen3:8b', local: true, available: true })
    if (apiPath === '/advisor-assistant/runs' && method === 'GET') return json({ runs: state.runs[url.searchParams.get('kind')] ? [state.runs[url.searchParams.get('kind')]] : [] })
    if (apiPath === '/advisor-assistant/runs' && method === 'POST') {
      const { kind } = req.postDataJSON()
      state.runs[kind] = { id: id(100 + Object.keys(state.runs).length), kind, status: 'RUNNING', studentId, steps: [], result: null, polls: 0,
        provider: { name: 'ollama', model: 'qwen3:8b', fallback: Boolean(settings.engineOnly), fallbackReason: settings.engineOnly ? 'No language model is configured' : null },
        usage: { modelCalls: 5, promptTokens: 1200, completionTokens: 300, ms: 4200 }, createdAt: '2026-12-06T10:00:00Z' }
      return json({ run: state.runs[kind] }, 202)
    }
    const runMatch = apiPath.match(/^\/advisor-assistant\/runs\/([0-9a-f]{24})$/)
    if (runMatch && method === 'GET') {
      const run = Object.values(state.runs).find((row) => row.id === runMatch[1])
      if (run.status === 'RUNNING') {
        run.polls++
        run.steps = STEPS.slice(0, run.polls)
        if (run.polls >= STEPS.length) Object.assign(run, { status: 'SUCCEEDED', result: results[run.kind], finishedAt: '2026-12-06T10:00:05Z' })
      }
      return json({ run })
    }
    const applyMatch = apiPath.match(/^\/advisor-assistant\/runs\/([0-9a-f]{24})\/options\/([\w-]+)\/apply$/)
    if (applyMatch) {
      const body = req.postDataJSON(); state.applies.push({ option: applyMatch[2], ...body })
      if (settings.changed || body.expectedRevision !== state.revision) return json({ error: 'The schedule changed; reload before saving', code: 'SCHEDULE_CHANGED' }, 409)
      state.revision++
      state.runs.SCHEDULE.applied = { optionId: applyMatch[2] }
      const chosen = results.SCHEDULE.options.find((row) => row.id === applyMatch[2])
      return json({ ...draft(), schedule: { ...draft().schedule, courses: chosen.courses }, validation: { valid: true, issues: [], revision: state.revision }, unchanged: false })
    }
    if (apiPath === '/graduation-plans' && method === 'POST') { state.plans.push(req.postDataJSON()); return json({ id: id(90), status: 'DRAFT', terms: [], entries: [] }, 201) }
    return json({ error: `Not mocked: ${method} ${apiPath}` }, 404)
  })
  return state
}

test('the agent proposes three schedules step by step and one is applied to the draft', async ({ page }) => {
  const state = await fixture(page)
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'AI Assistant' })).toBeVisible()
  await expect(page.getByText('qwen3:8b · runs on this server')).toBeVisible()
  await page.getByLabel('Student interests').fill('machine learning')
  await page.getByRole('button', { name: 'Suggest 3 schedules' }).click()
  await expect(page.getByText("Read the student's record")).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Compact week' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mornings' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Electives first' })).toBeVisible()
  await expect(page.getByText('Model qwen3:8b · 5 model calls')).toBeVisible()
  await expect(page.getByRole('table', { name: /Option A/ }).or(page.getByLabel('Option A: Compact week'))).toBeVisible()

  await page.getByRole('article', { name: 'Mornings' }).getByRole('button', { name: 'Apply to draft' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Apply "Mornings" to the draft?')).toBeVisible()
  await dialog.getByRole('button', { name: 'Apply option' }).click()
  await expect(page.getByText('Mornings applied to the draft')).toBeVisible()
  expect(state.applies).toEqual([{ option: 'option-2', expectedRevision: 0 }])
  await expect(page.getByRole('article', { name: 'Mornings' }).getByText('Applied to draft')).toBeVisible()
})

test('a draft changed elsewhere is refused with a way to continue', async ({ page }) => {
  await fixture(page, { changed: true })
  await page.goto(path)
  await page.getByRole('button', { name: 'Suggest 3 schedules' }).click()
  await page.getByRole('article', { name: 'Compact week' }).getByRole('button', { name: 'Apply to draft' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Apply option' }).click()
  await expect(page.getByRole('dialog').getByText(/The draft changed since these options were made/)).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Use the latest draft' })).toBeVisible()
})

test('electives are ranked with reasons and the plan proposal is saved as a draft plan', async ({ page }) => {
  const state = await fixture(page)
  await page.goto(path)
  await page.getByRole('button', { name: 'Rank electives' }).click()
  await expect(page.getByText('Strong maths grades and a stated interest in machine learning.')).toBeVisible()
  await expect(page.getByRole('meter', { name: 'Fit score for ELCT902' })).toHaveAttribute('aria-valuenow', '82')
  await page.getByRole('button', { name: 'Propose a plan' }).click()
  await expect(page.getByText('All remaining courses fit in two terms.')).toBeVisible()
  await expect(page.getByText('2 extra hours', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save as draft plan' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save draft plan' }).click()
  await expect(page.getByText('Proposal saved as the draft graduation plan')).toBeVisible()
  expect(state.plans).toEqual([{ studentId, entries: [{ courseId: id(30), term: 'Winter 2026' }, { courseId: id(31), term: 'Spring 2027' }] }])
})

test('without a model the tab says suggestions come from the engine alone', async ({ page }) => {
  await fixture(page, { engineOnly: true })
  await page.goto(path)
  await expect(page.getByText('Scheduling engine only')).toBeVisible()
  await expect(page.getByText('The language model is not available')).toBeVisible()
  await page.getByRole('button', { name: 'Suggest 3 schedules' }).click()
  await expect(page.getByText(/Scheduling engine only: No language model is configured/)).toBeVisible()
})

test('Coordinators do not see the AI Assistant tab', async ({ page }) => {
  await fixture(page, { coordinator: true })
  await page.goto(`/students/${studentId}/overview`)
  await expect(page.getByRole('tab', { name: 'Schedule Builder' }).or(page.getByRole('link', { name: 'Schedule Builder' })).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'AI Assistant' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'AI Assistant' })).toHaveCount(0)
})

test('in Simple view the agent steps appear without motion', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('guc-simple-view', 'on'))
  await fixture(page)
  await page.goto(path)
  await page.getByRole('button', { name: 'Suggest 3 schedules' }).click()
  const steps = page.getByRole('list', { name: 'Assistant steps' })
  await expect(steps.getByText("Read the student's record")).toBeVisible()
  await expect(steps.locator('.animate-rise')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Electives first' })).toBeVisible()
})
