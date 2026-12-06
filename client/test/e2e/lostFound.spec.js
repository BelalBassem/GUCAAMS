import { test, expect } from '@playwright/test'

// Lost & Found Hub (Sprint 3) against backend-shaped responses of
// server/controllers/lostFoundAccessController.js, lostItemController.js,
// lostItemClaimController.js and lostFoundInventoryController.js.
// Playwright answers the real /api paths; no database is involved.

const id = (number) => number.toString(16).padStart(24, '0')
const BUILDINGS = ['A', 'B', 'C', 'D']
const CATEGORIES = [
  { value: 'ELECTRONICS', label: 'Electronics' },
  { value: 'BAGS', label: 'Bags' },
  { value: 'KEYS', label: 'Keys' },
]
const me = (permissions, staffAssignment = null) => ({
  staffAssignment,
  permissions: { canBrowse: false, canClaim: false, canRegister: false, canDecide: false, inventoryBuildings: [], ...permissions },
  buildings: BUILDINGS,
  categories: CATEGORIES,
  retentionYears: 5,
})
const WORKER_B = me({ canRegister: true, canDecide: true, inventoryBuildings: ['B'] }, { building: 'B' })
const COORDINATOR = me({ inventoryBuildings: BUILDINGS })
const NO_ACCESS = me({})

const staffItem = (number, overrides = {}) => ({
  id: id(100 + number), name: `Item ${number}`, category: 'ELECTRONICS', categoryLabel: 'Electronics', description: 'Black scientific calculator',
  roomBuilding: 'B', foundBuilding: 'C', locationDetails: 'Near the lecture hall entrance', dateFound: '2026-12-04',
  dateReceived: '2026-12-05T08:00:00.000Z', hasPendingClaims: false, inventoryReference: `B${number}`, status: 'FOUND',
  retainUntil: '2031-12-05T08:00:00.000Z', academicTerm: { id: id(5), name: 'Winter 2026' }, academicYear: '2026/2027',
  registeredBy: { id: id(2), fullName: 'Walid Saber' }, claimedBy: null, collectedAt: null, handedOverBy: null, pendingClaimCount: 0,
  ...overrides,
})
const pendingClaim = (item) => ({
  id: id(300), status: 'PENDING', resolution: null, building: item.roomBuilding, requestedAt: '2026-12-06T09:00:00.000Z',
  student: { id: id(9), fullName: 'Malak Hany', email: 'malak.hany@student.guc.edu.eg', studentId: '58-4321' },
  item: { id: item.id, name: item.name, category: item.category, inventoryReference: item.inventoryReference, status: item.status },
  decidedBy: null, decidedAt: null, decisionNote: null,
})

// Signs in as `user` and answers the API. Returns the requests sent, by path.
async function setup(page, { user, access, items = [], claims = {}, studentItems = [], myClaims = [], staffClaims = [] }) {
  const sent = []
  await page.addInitScript((session) => sessionStorage.setItem('acl.session', JSON.stringify(session)), { token: 'browser-test-token', user })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace('/api', '')
    const method = request.method()
    sent.push({ method, path, query: Object.fromEntries(url.searchParams), body: request.postDataJSON?.() ?? null })
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/users/me') return json({ ...user, role: user.role.toLowerCase() })
    if (path === '/notifications') return json({ notifications: [], unreadCount: 0 })
    if (path === '/lost-found/me') return json(access)
    if (path === '/lost-found/staff/items' && method === 'GET') {
      const building = url.searchParams.get('building')
      const status = url.searchParams.get('status')
      const shown = items.filter((item) => (!building || item.roomBuilding === building) && (!status || item.status === status))
      return json({ items: shown, page: 1, limit: Number(url.searchParams.get('limit')) || 20, total: shown.length, filterOptions: { terms: [{ id: id(5), name: 'Winter 2026' }], academicYears: ['2026/2027'] } })
    }
    const detail = path.match(/^\/lost-found\/staff\/items\/([a-f0-9]{24})$/)
    if (detail) {
      const item = items.find((entry) => entry.id === detail[1])
      return item ? json({ item, claims: claims[item.id] ?? [] }) : json({ error: 'Item not found', code: 'ITEM_NOT_FOUND' }, 404)
    }
    if (path === '/lost-found/staff/claims') {
      const status = url.searchParams.get('status') || 'PENDING'
      const building = url.searchParams.get('building')
      const shown = staffClaims.filter((claim) => claim.status === status && (!building || claim.building === building))
      return json({ claims: shown, page: 1, limit: Number(url.searchParams.get('limit')) || 20, total: shown.length })
    }
    const decision = path.match(/^\/lost-found\/staff\/claims\/([a-f0-9]{24})\/(accept|reject)$/)
    if (decision && method === 'POST') {
      const claim = staffClaims.find((entry) => entry.id === decision[1])
      const note = request.postDataJSON()?.note ?? null
      const decided = { decidedBy: { id: user.id, fullName: user.fullName }, decidedAt: '2026-12-06T12:00:00.000Z' }
      if (decision[2] === 'reject') {
        Object.assign(claim, { status: 'REJECTED', resolution: 'STAFF_DECISION', decisionNote: note, ...decided })
        return json({ claim })
      }
      Object.assign(claim, { status: 'ACCEPTED', resolution: 'STAFF_DECISION', decisionNote: note, ...decided })
      const others = staffClaims.filter((entry) => entry.item.id === claim.item.id && entry.status === 'PENDING')
      for (const other of others) Object.assign(other, { status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER', ...decided })
      const item = items.find((entry) => entry.id === claim.item.id)
      Object.assign(item, { status: 'CLAIMED', claimedBy: { id: claim.student.id, fullName: claim.student.fullName, studentId: claim.student.studentId }, collectedAt: decided.decidedAt, handedOverBy: decided.decidedBy, pendingClaimCount: 0 })
      claim.item.status = 'CLAIMED'
      return json({ claim, item, resolvedClaims: others.map((other) => ({ id: other.id, status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER' })) })
    }
    if (path === '/lost-found/items' && method === 'GET') {
      const building = url.searchParams.get('building')
      const shown = studentItems.filter((item) => !building || item.roomBuilding === building)
      return json({ items: shown, page: 1, limit: Number(url.searchParams.get('limit')) || 20, total: shown.length })
    }
    const studentDetail = path.match(/^\/lost-found\/items\/([a-f0-9]{24})$/)
    if (studentDetail && method === 'GET') {
      const item = studentItems.find((entry) => entry.id === studentDetail[1])
      return item ? json({ item }) : json({ error: 'Item not found', code: 'ITEM_NOT_FOUND' }, 404)
    }
    const claimPost = path.match(/^\/lost-found\/items\/([a-f0-9]{24})\/claims$/)
    if (claimPost && method === 'POST') {
      const item = studentItems.find((entry) => entry.id === claimPost[1])
      if (item.myClaim?.status === 'PENDING') return json({ error: 'You already have a pending claim for this item', code: 'CLAIM_ALREADY_PENDING' }, 409)
      const claim = { id: id(400 + myClaims.length), status: 'PENDING', requestedAt: '2026-12-06T11:00:00.000Z', decidedAt: null, decisionNote: null, item: { id: item.id, name: item.name, category: item.category, categoryLabel: item.categoryLabel, roomBuilding: item.roomBuilding } }
      myClaims.unshift(claim)
      item.myClaim = { id: claim.id, status: 'PENDING', requestedAt: claim.requestedAt }
      return json({ claim }, 201)
    }
    if (path === '/lost-found/claims/me') {
      const status = url.searchParams.get('status')
      const shown = myClaims.filter((claim) => !status || claim.status === status)
      return json({ claims: shown, page: 1, limit: Number(url.searchParams.get('limit')) || 20, total: shown.length })
    }
    if (path === '/lost-found/items' && method === 'POST') {
      const body = request.postDataJSON()
      const item = staffItem(8, { ...body, id: id(108), categoryLabel: 'Keys', inventoryReference: 'B8', foundBuilding: body.foundBuilding ?? null, locationDetails: body.locationDetails ?? null, dateFound: body.dateFound ?? null })
      items.unshift(item)
      return json({ item }, 201)
    }
    return json({})
  })
  return sent
}

const worker = { id: id(2), fullName: 'Walid Saber', email: 'walid.saber@guc.edu.eg', role: 'STAFF' }
const coordinator = { id: id(3), fullName: 'Nadia Coordinator', email: 'nadia.coordinator@guc.edu.eg', role: 'COORDINATOR' }

test("a building's worker (plain staff role) sees their inventory and registers an item", async ({ page }) => {
  const sent = await setup(page, { user: worker, access: WORKER_B, items: [staffItem(7)] })
  await page.goto('/lost-found')

  await expect(page).toHaveURL(/\/lost-found\/inventory$/)
  await expect(page.getByRole('heading', { name: /Lost & Found Hub/ })).toContainText('Building B')
  await expect(page.getByRole('link', { name: 'Inventory' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Browse items' })).toHaveCount(0)
  await expect(page.getByText('B7', { exact: true })).toBeVisible()
  // A worker sees only their own room, so there is no room filter.
  await expect(page.getByRole('combobox', { name: 'Room' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Register item' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Register a found item' })
  await expect(dialog.getByLabel('Lost & Found room')).toHaveValue('Building B')
  await expect(dialog.getByLabel('Lost & Found room')).toBeDisabled()

  // Submitting empty shows every problem inline and sends nothing.
  await dialog.getByRole('button', { name: 'Register item' }).click()
  await expect(dialog.getByText('Enter the item name.')).toBeVisible()
  await expect(dialog.getByText('Choose a category.')).toBeVisible()
  await expect(dialog.getByText('Describe the item so its owner can recognise it.')).toBeVisible()
  expect(sent.filter((request) => request.method === 'POST')).toHaveLength(0)

  await dialog.getByLabel('Item name').fill('Car keys')
  await dialog.getByLabel('Category').selectOption('KEYS')
  await dialog.getByLabel('Description').fill('Two keys on a red lanyard')
  await dialog.getByLabel('Found in building').selectOption('A')
  await dialog.getByRole('button', { name: 'Register item' }).click()

  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Registered as B8')).toBeVisible()
  const post = sent.find((request) => request.method === 'POST' && request.path === '/lost-found/items')
  expect(post.body).toEqual({ name: 'Car keys', category: 'KEYS', description: 'Two keys on a red lanyard', roomBuilding: 'B', foundBuilding: 'A' })
  await expect(page.getByText('B8', { exact: true })).toBeVisible()
})

test('a server refusal keeps the Register Item dialog open with its reason', async ({ page }) => {
  await setup(page, { user: worker, access: WORKER_B, items: [] })
  await page.route('**/api/lost-found/items', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 403, json: { error: 'You manage the Lost & Found room of building B only', code: 'WRONG_BUILDING' } })
      : route.fallback(),
  )
  await page.goto('/lost-found/inventory')
  await expect(page.getByText('No items registered yet')).toBeVisible()
  await page.getByRole('button', { name: 'Register item' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Register a found item' })
  await dialog.getByLabel('Item name').fill('Umbrella')
  await dialog.getByLabel('Category').selectOption('BAGS')
  await dialog.getByLabel('Description').fill('Blue folding umbrella')
  await dialog.getByRole('button', { name: 'Register item' }).click()
  await expect(dialog.getByRole('alert')).toContainText('You manage the Lost & Found room of building B only')
})

test('a Coordinator reads every building, read-only, with references', async ({ page }) => {
  const claimed = staffItem(3, { roomBuilding: 'A', inventoryReference: 'A3', status: 'CLAIMED', claimedBy: { id: id(9), fullName: 'Malak Hany', studentId: '58-4321' }, collectedAt: '2026-12-06T10:00:00.000Z', handedOverBy: { id: id(4), fullName: 'Hisham Fouad' } })
  const found = staffItem(7, { pendingClaimCount: 1, hasPendingClaims: true })
  const sent = await setup(page, { user: coordinator, access: COORDINATOR, items: [found, claimed], claims: { [found.id]: [pendingClaim(found)] } })
  await page.goto('/lost-found/inventory')

  await expect(page.getByRole('heading', { name: /Lost & Found Hub/ })).toContainText('Read-only')
  await expect(page.getByText('Inventory and claims of Buildings A, B, C and D')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Register item' })).toHaveCount(0)
  await expect(page.getByText('A3', { exact: true })).toBeVisible()

  await page.getByRole('combobox', { name: 'Room' }).selectOption('A')
  await expect(page).toHaveURL(/building=A/)
  await expect.poll(() => sent.some((request) => request.path === '/lost-found/staff/items' && request.query.building === 'A')).toBe(true)
  await expect(page.getByText('B7', { exact: true })).toHaveCount(0)

  await page.getByRole('combobox', { name: 'Room' }).selectOption('')
  await page.getByRole('link', { name: /Open B7 Item 7/ }).click()
  await expect(page).toHaveURL(new RegExp(`/lost-found/items/${found.id}`))
  await expect(page.getByRole('heading', { name: /Item 7/ })).toBeVisible()
  await expect(page.getByText('Malak Hany')).toBeVisible()
  await expect(page.getByText('Only the Building B Lost & Found staff can accept or reject these claims.')).toBeVisible()

  await page.getByRole('link', { name: 'Inventory' }).first().click()
  await expect(page).toHaveURL(/\/lost-found\/inventory/)
})

test('Staff without a Lost & Found room are told they have no access', async ({ page }) => {
  await setup(page, { user: { id: id(6), fullName: 'Other Staff', email: 'other.staff@guc.edu.eg', role: 'STAFF' }, access: NO_ACCESS })
  await page.goto('/lost-found')
  await expect(page.getByText("You don't have Lost & Found access")).toBeVisible()
  await expect(page.getByRole('link', { name: 'Inventory' })).toHaveCount(0)
})

// ---- Students

const student = { id: id(7), fullName: 'Youssef Adel', email: 'youssef.adel@student.guc.edu.eg', role: 'NORMAL_STUDENT', studentId: '58-1234', currentSemester: 5 }
const STUDENT = me({ canBrowse: true, canClaim: true })
const studentItem = (number, overrides = {}) => ({
  id: id(200 + number), name: `Found item ${number}`, category: 'ELECTRONICS', categoryLabel: 'Electronics', description: 'Black scientific calculator, scratched lid',
  roomBuilding: 'B', foundBuilding: 'C', locationDetails: 'Near the lecture hall entrance', dateFound: '2026-12-04', dateReceived: '2026-12-05T08:00:00.000Z',
  hasPendingClaims: false, myClaim: null, ...overrides,
})

test('a student filters items, requests a claim and sees it in My claims', async ({ page }) => {
  // The second item wrongly carries staff-only fields: the page must still never show them.
  const items = [studentItem(1), studentItem(2, { roomBuilding: 'A', inventoryReference: 'A42', registeredBy: { fullName: 'Hisham Fouad' } })]
  const sent = await setup(page, { user: student, access: STUDENT, studentItems: items })
  await page.goto('/lost-found')

  await expect(page).toHaveURL(/\/lost-found\/browse$/)
  await expect(page.getByRole('link', { name: 'My claims' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Inventory' })).toHaveCount(0)
  await expect(page.getByText('Found item 2')).toBeVisible()
  await expect(page.getByText('A42')).toHaveCount(0)
  await expect(page.getByText('Hisham Fouad')).toHaveCount(0)

  await page.getByLabel('Lost on').fill('2026-12-01')
  await expect.poll(() => sent.some((request) => request.path === '/lost-found/items' && request.query.dateLost === '2026-12-01')).toBe(true)
  await page.getByRole('combobox', { name: 'Room' }).selectOption('B')
  await expect.poll(() => sent.some((request) => request.path === '/lost-found/items' && request.query.building === 'B' && request.query.dateLost === '2026-12-01')).toBe(true)
  await expect(page.getByText('Found item 2')).toHaveCount(0)

  await page.getByRole('link', { name: 'Open Found item 1' }).click()
  await expect(page.getByRole('heading', { name: /Found item 1/ })).toBeVisible()
  await expect(page.getByText('Collect from the Building B Lost & Found room')).toBeVisible()
  await page.getByRole('button', { name: 'Request claim' }).click()
  const dialog = page.getByRole('dialog', { name: 'Request "Found item 1"?' })
  await expect(dialog).toContainText('Go to the Building B Lost & Found room.')
  await dialog.getByRole('button', { name: 'Request claim' }).click()

  await expect(page.getByText('Claim requested')).toBeVisible()
  await expect(page.getByText(/You requested this item on/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Request claim/ })).toBeDisabled()
  const post = sent.find((request) => request.method === 'POST')
  expect(post.path).toBe(`/lost-found/items/${items[0].id}/claims`)
  expect(post.body).toBeNull()

  await page.getByRole('link', { name: 'Browse items' }).first().click()
  await page.getByRole('link', { name: 'My claims' }).click()
  await expect(page.getByRole('cell', { name: /Found item 1/ })).toBeVisible()
  await expect(page.getByText('Bring proof of ownership to the room')).toBeVisible()
})

test("a refused claim shows the server's reason in the dialog", async ({ page }) => {
  const item = studentItem(3)
  await setup(page, { user: student, access: STUDENT, studentItems: [item] })
  await page.route(`**/api/lost-found/items/${item.id}/claims`, (route) =>
    route.fulfill({ status: 409, json: { error: 'This item has already been claimed', code: 'ITEM_NOT_AVAILABLE' } }),
  )
  await page.goto(`/lost-found/items/${item.id}`)
  await page.getByRole('button', { name: 'Request claim' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Request claim' }).click()
  await expect(dialog.getByRole('alert')).toContainText('This item has already been claimed')
  await expect(page.getByText('Claim requested')).toHaveCount(0)
})

test('a student without a student ID can browse but not request a claim', async ({ page }) => {
  const item = studentItem(4)
  await setup(page, { user: student, access: me({ canBrowse: true, canClaim: false }), studentItems: [item] })
  await page.goto('/lost-found/browse')
  await expect(page.getByText('You can browse items but not request claims.')).toBeVisible()
  await page.goto(`/lost-found/items/${item.id}`)
  await expect(page.getByRole('button', { name: /Request claim/ })).toBeDisabled()
})

test('a claimed item opened later says it is no longer listed', async ({ page }) => {
  await setup(page, { user: student, access: STUDENT, studentItems: [] })
  await page.goto(`/lost-found/items/${id(299)}`)
  await expect(page.getByText('This item is no longer listed')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Go to My claims' })).toBeVisible()
})

// ---- Claim decisions

const claimOn = (item, number, student, overrides = {}) => ({
  id: id(500 + number), status: 'PENDING', resolution: null, building: item.roomBuilding, requestedAt: `2026-12-06T0${number}:00:00.000Z`,
  student, item: { id: item.id, name: item.name, category: item.category, inventoryReference: item.inventoryReference, status: item.status },
  decidedBy: null, decidedAt: null, decisionNote: null, ...overrides,
})
const malak = { id: id(9), fullName: 'Malak Hany', email: 'malak.hany@student.guc.edu.eg', studentId: '58-4321' }
const omar = { id: id(10), fullName: 'Omar Said', email: 'omar.said@student.guc.edu.eg', studentId: '58-9876' }

test('a worker accepts a claim only after the in-person checks; competing claims are resolved', async ({ page }) => {
  const item = staffItem(7, { pendingClaimCount: 2, hasPendingClaims: true })
  const staffClaims = [claimOn(item, 2, malak), claimOn(item, 1, omar)]
  const sent = await setup(page, { user: worker, access: WORKER_B, items: [item], staffClaims, claims: { [item.id]: staffClaims } })
  await page.goto('/lost-found/claims')

  await expect(page.getByText('2 pending claims in Building B')).toBeVisible()
  // Clickable rows have the link role (DataTable), named by rowLabel.
  await page.getByRole('link', { name: /claimed by Malak Hany/ }).getByRole('button', { name: 'Accept' }).click()
  const dialog = page.getByRole('dialog', { name: 'Hand B7 over to Malak Hany?' })
  await expect(dialog).toContainText('58-4321')
  const confirm = dialog.getByRole('button', { name: /Accept and hand over/ })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('The student is here in person at this Lost & Found room.').check()
  await dialog.getByLabel('I have verified that the item belongs to this student.').check()
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('I am handing the item over to the student now.').check()
  await dialog.getByLabel('Note').fill('Matched the scratch on the lid')
  await confirm.click()

  await expect(page.getByText('B7 handed over to Malak Hany')).toBeVisible()
  await expect(page.getByText('1 other pending claim on this item was rejected automatically.')).toBeVisible()
  const accept = sent.find((request) => request.method === 'POST')
  expect(accept.path).toBe(`/lost-found/staff/claims/${staffClaims[0].id}/accept`)
  expect(accept.body).toEqual({ note: 'Matched the scratch on the lid' })
  await expect(page.getByText('No pending claims')).toBeVisible()

  // The item shows as Claimed, with its collector, once the server said so.
  await page.getByRole('link', { name: 'Inventory' }).click()
  await page.getByRole('link', { name: /Open B7/ }).click()
  await expect(page.getByRole('heading', { name: /Item 7/ })).toContainText('Claimed')
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible()
  await expect(page.getByText('The item was handed to another claimant')).toBeVisible()
})

test('a worker rejects a claim with a note and the item stays Found', async ({ page }) => {
  const item = staffItem(7, { pendingClaimCount: 1, hasPendingClaims: true })
  const staffClaims = [claimOn(item, 1, omar)]
  const sent = await setup(page, { user: worker, access: WORKER_B, items: [item], staffClaims, claims: { [item.id]: staffClaims } })
  await page.goto(`/lost-found/items/${item.id}`)

  await page.getByRole('button', { name: 'Reject' }).click()
  const dialog = page.getByRole('dialog', { name: "Reject Omar Said's claim?" })
  await dialog.getByLabel('Note').fill('Could not describe the item')
  await dialog.getByRole('button', { name: /Reject claim/ }).click()

  await expect(page.getByText('Claim rejected')).toBeVisible()
  expect(sent.find((request) => request.method === 'POST').body).toEqual({ note: 'Could not describe the item' })
  await expect(page.getByRole('heading', { name: /Item 7/ })).toContainText('Found')
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0)
})

test("a refused acceptance shows the server's reason and nothing changes", async ({ page }) => {
  const item = staffItem(7, { pendingClaimCount: 1 })
  const staffClaims = [claimOn(item, 1, malak)]
  await setup(page, { user: worker, access: WORKER_B, items: [item], staffClaims })
  await page.route('**/api/lost-found/staff/claims/*/accept', (route) => route.fulfill({ status: 409, json: { error: 'This item has already been claimed', code: 'ITEM_NOT_AVAILABLE' } }))
  await page.goto('/lost-found/claims')
  await page.getByRole('button', { name: 'Accept' }).click()
  const dialog = page.getByRole('dialog')
  for (const label of ['The student is here in person at this Lost & Found room.', 'I have verified that the item belongs to this student.', 'I am handing the item over to the student now.']) await dialog.getByLabel(label).check()
  await dialog.getByRole('button', { name: /Accept and hand over/ }).click()
  await expect(dialog.getByRole('alert')).toContainText('This item has already been claimed')
  await expect(page.getByText(/handed over to/)).toHaveCount(0)
})

test('a Coordinator reads every claim but cannot accept or reject', async ({ page }) => {
  const itemB = staffItem(7)
  const itemA = staffItem(3, { roomBuilding: 'A', inventoryReference: 'A3' })
  const staffClaims = [claimOn(itemB, 1, malak), claimOn(itemA, 2, omar, { building: 'A' })]
  const sent = await setup(page, { user: coordinator, access: COORDINATOR, items: [itemB, itemA], staffClaims, claims: { [itemB.id]: [staffClaims[0]] } })
  await page.goto('/lost-found/claims')

  await expect(page.getByText('2 pending claims in the Lost & Found rooms')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(0)
  await expect(page.getByText('Awaiting the room staff').first()).toBeVisible()

  await page.getByRole('combobox', { name: 'Room' }).selectOption('A')
  await expect.poll(() => sent.some((request) => request.path === '/lost-found/staff/claims' && request.query.building === 'A')).toBe(true)
  await expect(page.getByText('Malak Hany')).toHaveCount(0)

  await page.goto(`/lost-found/items/${itemB.id}`)
  await expect(page.getByText('Only the Building B Lost & Found staff can accept or reject these claims.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  expect(sent.filter((request) => request.method === 'POST')).toHaveLength(0)
})

// ---- Filters: dates typed key by key, and an active filter's option list

test('a date typed key by key reaches the filter only once complete, and Clear all empties it', async ({ page }) => {
  const sent = await setup(page, { user: student, access: STUDENT, studentItems: [studentItem(1)] })
  await page.goto('/lost-found/browse')
  const input = page.getByLabel('Lost on')
  await expect(page.getByText('Found item 1')).toBeVisible()
  await input.focus()
  // Typing the year digit by digit makes the browser report 0002-, 0020-, 0202- first.
  for (const key of '12012026') await page.keyboard.type(key)
  await expect(input).toHaveValue('2026-12-01')
  await expect(page).toHaveURL(/dateLost=2026-12-01/)
  expect(sent.filter((request) => request.query.dateLost && request.query.dateLost !== '2026-12-01')).toEqual([])

  await page.getByRole('search').getByRole('button', { name: 'Clear all' }).click()
  await expect(input).toHaveValue('')
  await expect(page).not.toHaveURL(/dateLost/)
})

test("an active filter's options stay readable (dark text on the white list)", async ({ page }) => {
  await setup(page, { user: student, access: STUDENT, studentItems: [studentItem(1)] })
  await page.goto('/lost-found/browse')
  const select = page.getByRole('combobox', { name: 'Category' })
  await select.selectOption('BAGS')
  await expect(page).toHaveURL(/category=BAGS/)
  const colours = await select.evaluate((element) => ({ option: getComputedStyle(element.options[1]).color, background: getComputedStyle(element.options[1]).backgroundColor }))
  expect(colours.option).not.toBe('rgb(255, 255, 255)')
  expect(colours.background).toBe('rgb(255, 255, 255)')
})
