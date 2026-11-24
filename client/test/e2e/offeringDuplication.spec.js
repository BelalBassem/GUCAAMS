import { expect, test } from '@playwright/test'

const id = (n) => String(n).padStart(24, '0')
const source = { _id: id(1), name: 'Summer Round 2 2026', termStart: '2026-08-01', termEnd: '2026-08-20', isActive: true }
const target = { _id: id(2), name: 'Winter 2026', termStart: '2026-09-20' }
const major = id(3), room = id(4), teacher = id(5), offering = id(6), batchId = id(7)
const course = { _id: id(8), code: 'CSEN101', name: 'Systems', lectureHours: 2 }
const instructor = { userId: teacher, name: 'Lecturer', instructorType: 'Lecturer' }

test('admin queues in one term, processes in an empty target, fixes the clash and publishes', async ({ page }) => {
  const user = { id: id(9), role: 'administrator', fullName: 'Test Administrator', email: 'admin@guc.edu.eg' }
  await page.addInitScript((account) => sessionStorage.setItem('acl.session', JSON.stringify({
    token: 'intercepted', user: { ...account, role: account.role.toUpperCase() },
  })), user)

  const batch = { id: batchId, sourceName: source.name, targetName: target.name, status: 'QUEUED', revision: 0, created: [], skipped: [] }
  const group = { id: 'g1', major, groupNumber: 1, semesterNumber: 1 }
  const meeting = { id: 'm1', groupId: group.id, courseOffering: offering, componentType: 'LECTURE', day: 'saturday',
    slot: 1, weekPattern: 'EVERY_WEEK', room, instructorId: teacher, maximumCapacity: 20, remainingCapacity: 20 }
  const details = { groups: [group], meetings: [meeting], days: ['saturday', 'monday'],
    slots: [{ slot: 1, startTime: '08:15', endTime: '09:45' }], rooms: [{ id: room, type: 'LECTURE', name: 'C1.101' }],
    majors: [{ id: major, name: 'Computer Science' }], offerings: [{ id: offering, ...course, instructors: [instructor] }],
    issues: [
      { kind: 'ROOM', meetingId: meeting.id, day: 'saturday', slot: 1, weekPattern: 'EVERY_WEEK', message: 'CSEN101: room is also used by CSEN102' },
      { kind: 'INSTRUCTOR', meetingId: meeting.id, message: 'The instructor also teaches CSEN102' },
    ] }
  let queued = false
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api', '')
    const method = route.request().method()
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/users/me') return json(user)
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/terms') return json({ terms: [source, target] })
    if (path === '/offerings') return json({ offerings: url.searchParams.get('termId') === target._id && batch.revision > 0
      ? [{ _id: offering, course, term: target, publicationStatus: batch.status === 'PUBLISHED' ? 'published' : 'draft',
        instructors: [instructor], ...(batch.status === 'REVIEW' ? { duplicationBatchId: batchId } : {}) }] : [] })
    if (path === '/offerings/duplications/sources') return json({ terms: [{ id: source._id, name: source.name, termEnd: source.termEnd,
      season: 'Summer Round 2', academicYear: '2025/2026' }] })
    if (path === '/offerings/duplications' && method === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ sourceAcademicYear: '2025/2026', sourceSeason: 'Summer Round 2', targetTermId: target._id })
      queued = true
      return json({ batch }, 201)
    }
    if (path === '/offerings/duplications') return json({ batches: queued && url.searchParams.get('targetTermId') === target._id ? [batch] : [] })
    if (path.endsWith('/process')) {
      batch.status = 'REVIEW'
      batch.revision = 1
      batch.created = [{ code: course.code, offeringId: offering }, { code: 'CSEN103', offeringId: id(10) }]
      return json({ batch })
    }
    if (path === `/offerings/duplications/${batchId}` && method === 'PATCH') {
      expect(route.request().postDataJSON()).toMatchObject({ expectedRevision: 1, change: { type: 'EDIT_MEETING', day: 'monday' } })
      meeting.day = 'monday'
      details.issues = []
      batch.revision = 2
      return json({ batch: { ...batch, ...details } })
    }
    if (path.endsWith('/publish')) {
      expect(route.request().postDataJSON()).toEqual({ expectedRevision: 2 })
      batch.status = 'PUBLISHED'
      batch.revision = 3
      return json({ batch })
    }
    if (path === `/offerings/duplications/${batchId}`) return json({ batch: { ...batch, ...details } })
    return json({ error: `Unexpected endpoint ${path}` }, 404)
  })

  await page.goto('/offerings')
  const section = page.getByRole('region', { name: 'Duplication' })
  await section.getByRole('combobox', { name: 'Target term' }).selectOption(target._id)
  await section.getByRole('combobox', { name: 'Source academic year' }).selectOption('2025/2026')
  await section.getByRole('combobox', { name: 'Source season' }).selectOption(source._id)
  await section.getByRole('button', { name: 'Queue duplication' }).click()
  await expect(page.getByText('Switch to the target term to process the copy.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Term', exact: true }).selectOption(target._id)
  await expect(page.getByText('No offerings for Winter 2026 yet')).toBeVisible()
  await section.getByRole('button', { name: 'Process' }).click()
  await expect(section.getByText(/room is also used/)).toBeVisible()
  await expect(section.getByRole('button', { name: 'Publish batch' })).toBeDisabled()
  await expect(section.getByText('CSEN101 · The instructor also teaches CSEN102')).toBeVisible()
  await expect(section.getByRole('link', { name: 'Review CSEN101 roster' })).toBeVisible()
  await expect(section.getByRole('link', { name: 'Review CSEN103 roster' })).toHaveCount(0)
  await section.getByRole('button', { name: 'Edit', exact: true }).click()
  await section.getByRole('combobox', { name: 'Day', exact: true }).selectOption('monday')
  await section.getByRole('button', { name: 'Save meeting' }).click()
  await expect(section.getByText('No blocking issues found.')).toBeVisible()
  await expect(section.getByRole('link', { name: /Review .* roster/ })).toHaveCount(0)
  await expect(section.getByRole('button', { name: 'Publish batch' })).toBeEnabled()
  await section.getByRole('button', { name: 'Review everything' }).click()
  await expect(section.getByRole('link', { name: 'Review CSEN101 roster' })).toBeVisible()
  await expect(section.getByRole('link', { name: 'Review CSEN103 roster' })).toBeVisible()
  await section.getByRole('button', { name: 'Hide full review' }).click()
  await expect(section.getByRole('link', { name: /Review .* roster/ })).toHaveCount(0)
  await section.getByRole('button', { name: 'Publish batch' }).click()
  await expect(section.getByRole('heading', { name: /Winter 2026 · Published/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unpublish' })).toBeVisible()
})
