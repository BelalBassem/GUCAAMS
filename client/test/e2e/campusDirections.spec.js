import { expect, test } from '@playwright/test'
import { ALL_ROLES, landingPathFor, ROLES } from '../../src/utils/roles.js'
test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader'] } })

const directionsPath = '/campus/directions'

async function signIn(page, { role = ROLES.NORMAL_STUDENT, simple = false } = {}) {
  const user = { id: '000000000000000000000123', fullName: 'Mariam Adel', email: 'mariam@student.guc.edu.eg', role }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(({ user, simple }) => {
    sessionStorage.setItem('acl.session', JSON.stringify({ token: 'browser-test-token', user }))
    if (simple) localStorage.setItem('guc-simple-view', 'on')
  }, { user, simple })

  const otherRequests = []
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/users/me') return route.fulfill({ json: user })
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], unreadCount: 0 } })
    otherRequests.push(path)
    return route.fulfill({ status: 503, json: { error: 'Unavailable in the test' } })
  })
  return otherRequests
}


async function pickRoom(page,prompt,code) {
  await page.getByRole('button',{name:prompt}).click()
  const input=page.getByRole('searchbox',{name:'Search locations'})
  await expect(input).toBeFocused()
  await input.fill(code)
  await input.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('opens the campus exterior and Building C floor model from the signpost',async ({page})=>{
  const otherRequests=await signIn(page)
  await page.goto('/campus')
  await page.getByRole('navigation',{name:'Your pages'}).getByRole('link',{name:'Campus Directions'}).click()
  await expect(page).toHaveURL(directionsPath)
  await expect(page.getByRole('img',{name:'Interactive 3D campus exterior'})).toBeVisible()
  await page.getByRole('button',{name:'Building C interior'}).click()
  const model=page.getByRole('img',{name:'3D model of Building C, Floor 1'})
  await expect(model).toBeVisible()
  await page.getByRole('button',{name:'3D view',exact:true}).click()
  await expect(page.getByRole('button',{name:'Top view'})).toBeVisible()
  await page.getByRole('button',{name:'Zoom in'}).click()
  await page.getByRole('button',{name:'Fit floor'}).click()
  await page.getByRole('button',{name:'Floor 3',exact:true}).click()
  await expect(page.getByRole('img',{name:'3D model of Building C, Floor 3'})).toBeVisible()
  await expect(page.getByText('C1 hub is reserved.',{exact:false})).toBeVisible()
  await page.getByRole('button',{name:'Switch to 2D plan'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Floor 3'})).toBeVisible()
  expect(otherRequests).toEqual([])
})

test('follows a cross-wing Floor 3 route through Floor 2',async ({page})=>{
  await signIn(page,{simple:true})
  await page.goto(directionsPath)
  await pickRoom(page,'Choose a starting point','c2301')
  await pickRoom(page,'Choose a destination','C5.301')
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('C2 stairs')
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('down to Floor 2')
  await page.getByRole('button',{name:'Replay step'}).click()
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Floor 2'})).toBeVisible()
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('up to Floor 3')
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Floor 3'})).toBeVisible()
  await page.getByRole('button',{name:'Finish'}).click()
  await expect(page.getByText('Directions complete')).toBeVisible()
})

test('finds rooms outside Building C and shows outdoor directions on mobile',async ({page})=>{
  await signIn(page,{simple:true})
  await page.setViewportSize({width:390,height:844})
  await page.goto(directionsPath)
  await pickRoom(page,'Choose a starting point','B2.211')
  await page.getByText('Voice or typed request',{exact:true}).click()
  await page.getByRole('textbox',{name:'Destination request'}).fill('Take me to C7.110')
  await page.getByRole('button',{name:'Find destination'}).click()
  await expect(page.getByRole('button',{name:'Change to location, C7.110'})).toBeVisible()
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Outdoors')
  await expect(page.getByRole('img',{name:'Top-down campus exterior map'})).toBeVisible()
  await page.getByRole('button',{name:'Swap starting point and destination'}).click()
  await expect(page.getByRole('button',{name:'Change from location, C7.110'})).toBeVisible()
  await page.getByRole('button',{name:'Clear from location'}).click()
  await expect(page.getByRole('button',{name:'Choose a starting point'})).toBeFocused()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('labels the new landmarks and routes from a landmark to a numbered exam hall', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.goto(directionsPath)
  await expect(page.getByTitle('Exam Halls')).toHaveText('Exam Hall')
  await expect(page.getByTitle('Platform')).toHaveText('P')
  await expect(page.getByTitle('Football Field')).toHaveText('Football Field')
  await pickRoom(page, 'Choose a starting point', 'P')
  await pickRoom(page, 'Choose a destination', 'F')
  await expect(page.getByRole('button', { name: 'Change to location, Football Field' })).toBeVisible()
  await page.getByText('Voice or typed request', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Destination request' }).fill('Take me to EH2')
  await page.getByRole('button', { name: 'Find destination' }).click()
  await expect(page.getByRole('button', { name: 'Change to location, Exam Hall 2' })).toBeVisible()
  await page.getByRole('button', { name: 'Start directions' }).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Outdoors')
})

test('shows all gates on the mobile map and routes between two gates', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(directionsPath)
  const map = page.getByRole('img', { name: 'Top-down campus exterior map' })
  await expect(map).toBeVisible()
  const frame = await map.boundingBox()
  for (let number = 1; number <= 5; number++) {
    const gate = page.getByTitle(`Gate ${number}`, { exact: true })
    await expect(gate).toHaveText(`Gate ${number}`)
    const label = await gate.boundingBox()
    expect(label.x).toBeGreaterThanOrEqual(frame.x)
    expect(label.y + label.height).toBeLessThanOrEqual(frame.y + frame.height)
  }
  await pickRoom(page, 'Choose a starting point', 'Gate 2')
  await pickRoom(page, 'Choose a destination', 'Gate5')
  await expect(page.getByRole('button', { name: 'Change from location, Gate 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, Gate 5' })).toBeVisible()
  await page.getByRole('button', { name: 'Start directions' }).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Outdoors')
})

test('animates a B-to-D route on the campus model and stays on the floor map for C routes',async ({page})=>{
  await signIn(page)
  await page.goto(directionsPath)
  await pickRoom(page,'Choose a starting point','B2.211')
  await pickRoom(page,'Choose a destination','D4.210')
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Outdoors')
  await expect(page.getByRole('img',{name:'Interactive 3D campus exterior'})).toBeVisible()
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Step 2')
  await pickRoom(page,'Change from location, B2.211','C3.110')
  await pickRoom(page,'Change to location, D4.210','C4.110')
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.getByRole('img',{name:'3D model of Building C, Floor 1'})).toBeVisible()
  await expect(page.getByRole('slider',{name:'Walkthrough progress'})).toHaveCount(0)
})

test('keeps the Building C plan and route controls available without WebGL',async ({page})=>{
  await signIn(page)
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      return kind.startsWith('webgl') ? null : original.call(this,kind,...args)
    }
  })
  await page.goto(directionsPath)
  await expect(page.getByRole('img',{name:'Top-down campus exterior map'})).toBeVisible()
  await page.getByRole('button',{name:'Building C interior'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Floor 1'})).toBeVisible()
  await pickRoom(page,'Choose a starting point','C5.102')
  await pickRoom(page,'Choose a destination','C5.104')
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('C5.104')
})

test('switches from the C cafeteria ground floor to outdoor directions',async ({page})=>{
  await signIn(page,{simple:true})
  await page.goto(directionsPath)
  await pickRoom(page,'Choose a starting point','Cafeteria')
  await pickRoom(page,'Choose a destination','D4.210')
  await page.getByRole('button',{name:'Start directions'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Ground floor'})).toBeVisible()
  await expect(page.locator('[aria-current="step"]')).toContainText('Ground floor')
  await page.getByRole('button',{name:'Next step'}).click()
  await expect(page.getByRole('img',{name:'Top-down campus exterior map'})).toBeVisible()
  await expect(page.locator('[aria-current="step"]')).toContainText('Outdoors')
  await page.getByRole('button',{name:'Back'}).click()
  await expect(page.getByRole('img',{name:'Floor plan of Building C, Ground floor'})).toBeVisible()
})

for (const role of ALL_ROLES.filter((role) => role !== ROLES.NORMAL_STUDENT && role !== ROLES.ADMINISTRATOR)) {
  test(`${role} can open Campus Directions from the signpost`, async ({ page }) => {
    await signIn(page, { role })
    await page.goto('/campus')
    await page.getByRole('navigation', { name: 'Your pages' }).getByRole('link', { name: 'Campus Directions' }).click()
    await expect(page).toHaveURL(directionsPath)
    await expect(page.getByRole('heading', { name: 'Campus Directions' })).toBeVisible()
  })
}

test('administrators cannot open Campus Directions from the signpost or a direct link', async ({ page }) => {
  await signIn(page, { role: ROLES.ADMINISTRATOR })
  await page.goto('/campus')
  const signpost = page.getByRole('navigation', { name: 'Your pages' })
  await expect(signpost).toBeVisible()
  await expect(signpost.getByRole('link', { name: 'Campus Directions' })).toHaveCount(0)
  await page.goto(`${directionsPath}?destination=C5.108`)
  await expect(page).toHaveURL(landingPathFor(ROLES.ADMINISTRATOR))
})

for (const role of [ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT]) {
  test(`${role} can get directions from My Schedule to the next class`, async ({ page }) => {
    await signIn(page, { role, simple: true })
    await mockNextClass(page)
    await page.route('**/api/calendar/status', (route) => route.fulfill({ json: { connected: false } }))

    await page.goto('/schedule')
    await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible()
    await page.getByRole('link', { name: 'Go to next class' }).click()
    await expect(page).toHaveURL(`${directionsPath}?destination=C5.108`)
    await expect(page.getByRole('button', { name: 'Change to location, C5.108' })).toBeVisible()
    await pickRoom(page, 'Choose a starting point', 'C5.104')
    await page.getByRole('button', { name: 'Start directions' }).click()
    await expect(page.locator('[aria-current="step"]')).toContainText('C5.108')
  })
}

async function mockNextClass(page) {
  await page.clock.setFixedTime(new Date('2026-12-09T09:00:00+02:00'))
  const term = { id: 'term-1', name: 'Winter 2026' }
  await page.route('**/api/terms', (route) => route.fulfill({ json: { terms: [{
    _id: term.id, name: term.name, isActive: true, teachingStart: '2026-11-28', teachingEnd: '2026-12-24',
  }] } }))
  await page.route('**/api/schedule/view/*', (route) => route.fulfill({ json: { term, status: 'processed', timetable: [{
    courseCode: 'CSEN 501', courseName: 'Databases I', slots: [
      { day: 'Wednesday', slot: 1, type: 'LECTURE', roomLocation: 'H1' },
      { day: 'Wednesday', slot: 2, type: 'TUTORIAL', roomLocation: 'C5.104', weekPattern: 'ODD_WEEKS' },
      { day: 'Wednesday', slot: 2, type: 'TUTORIAL', roomLocation: 'C5.108', weekPattern: 'EVEN_WEEKS' },
    ],
  }] } }))
  await page.route('**/api/schedule/my-courses', (route) => route.fulfill({ json: { courses: [] } }))
  await page.route('**/api/rooms', (route) => route.fulfill({ json: { rooms: [] } }))
}

async function submitCampusRequest(page, text) {
  await page.getByRole('textbox', { name: 'Destination request' }).fill(text)
  await page.getByRole('button', { name: 'Find destination' }).click()
}

test('an interpreted request adds the starting gate and the student’s actual upcoming class', async ({ page }) => {
  await signIn(page, { role: ROLES.ADVISING_STUDENT, simple: true })
  await mockNextClass(page)
  const transcript = 'I am waiting just outside Gate 2. Could you guide me to whatever class is coming up for me?'
  await page.route('**/api/campus-directions/interpret', (route) => {
    expect(route.request().postDataJSON()).toEqual({ transcript })
    return route.fulfill({ json: { intent: { origin: 'just outside Gate 2', destination: null, nextClass: true } } })
  })
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  await submitCampusRequest(page, transcript)
  await expect(page.getByRole('button', { name: 'Change from location, Gate 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, C5.108' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start directions' })).toBeVisible()
})

test('next class requests and a spoken-style starting point work with Ollama unavailable', async ({ page }) => {
  await signIn(page, { simple: true })
  await mockNextClass(page)
  await page.route('**/api/campus-directions/interpret', (route) => route.fulfill({ json: { intent: null } }))
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  await submitCampusRequest(page, 'Take me to my next class')
  await expect(page.getByText('Destination set to C5.108. Say or choose your starting point.')).toBeVisible()
  await submitCampusRequest(page, 'Gate two')
  await expect(page.getByRole('button', { name: 'Change from location, Gate 2' })).toBeVisible()
  await submitCampusRequest(page, 'From Gate 3 to my next class')
  await expect(page.getByRole('button', { name: 'Change from location, Gate 3' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, C5.108' })).toBeVisible()
})

test('paperwork offers two offices and accepts a natural follow-up choosing one', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.route('**/api/campus-directions/interpret', (route) => route.fulfill({ json: { intent: null } }))
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  await submitCampusRequest(page, 'I want to go and make, and I need to get some papers.')
  const choices = page.getByRole('group', { name: 'Possible destinations' })
  await expect(choices.getByRole('button')).toHaveText(['Admission Office', 'Student Affairs'])
  await expect(page.getByRole('button', { name: 'Choose a destination' })).toBeVisible()
  await submitCampusRequest(page, 'I’m at Gate 2 and I want to go and make, and I need to get some papers.')
  await expect(page.getByRole('button', { name: 'Change from location, Gate 2' })).toBeVisible()
  await expect(choices.getByRole('button')).toHaveText(['Admission Office', 'Student Affairs'])
  await submitCampusRequest(page, 'I’ll go with the second one.')
  await expect(page.getByRole('button', { name: 'Change to location, Student Affairs' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start directions' })).toBeVisible()
})

test('suggests a mapped sports area or lets the user choose their exam hall', async ({ page }) => {
  const requests = await signIn(page, { simple: true })
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  const choices = page.getByRole('group', { name: 'Possible destinations' })
  await submitCampusRequest(page, 'I want to go for a workout')
  await expect(choices.getByRole('button')).toHaveText(['Football Field', 'Sports Courts'])
  await choices.getByRole('button', { name: 'Sports Courts' }).click()
  await expect(page.getByRole('button', { name: 'Change to location, Sports Courts' })).toBeVisible()
  await submitCampusRequest(page, 'I want to go to my exam')
  await expect(choices.getByRole('button')).toHaveText(['Exam Hall 1', 'Exam Hall 2', 'Exam Hall 3', 'Exam Halls'])
  await submitCampusRequest(page, 'Exam Hall 2')
  await expect(page.getByRole('button', { name: 'Change to location, Exam Hall 2' })).toBeVisible()
  expect(requests.some((path) => path.startsWith('/api/schedule'))).toBe(false)
})

test('natural floor directions use the mapped stairs and reach the C5 third floor', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.route('**/api/campus-directions/interpret', (route) => route.fulfill({ json: { intent: null } }))
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  await submitCampusRequest(page, 'From Gate 2, take me to the third floor of C five')
  await expect(page.getByRole('button', { name: 'Change from location, Gate 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, C5 · Floor 3' })).toBeVisible()
  await page.getByRole('button', { name: 'Start directions' }).click()
  const next = page.getByRole('button', { name: 'Next step' })
  for (let step = 1; step < 7; step++) await next.click()
  await expect(page.locator('[aria-current="step"]')).toContainText('Exit the stairs onto C5 · Floor 3')
  await expect(page.getByRole('img', { name: 'Floor plan of Building C, Floor 3' })).toBeVisible()
})

test('an indirect suggestion from Ollama asks for confirmation before setting the destination', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.route('**/api/campus-directions/interpret', (route) => route.fulfill({ json: {
    intent: { origin: null, destination: null, nextClass: false, suggestions: ['library'] },
  } }))
  await page.goto(directionsPath)
  await page.getByText('Voice or typed request', { exact: true }).click()
  await submitCampusRequest(page, 'I need to return what I borrowed to read last week')
  await expect(page.getByText('Did you mean Library?')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Choose a destination' })).toBeVisible()
  await submitCampusRequest(page, 'Yes')
  await expect(page.getByRole('button', { name: 'Change to location, Library' })).toBeVisible()
})

test('a schedule link to an unmapped room opens the destination picker with its room code', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.goto(`${directionsPath}?destination=Z9.999`)
  const dialog = page.getByRole('dialog', { name: 'Choose a destination' })
  await expect(dialog.getByRole('searchbox', { name: 'Search locations' })).toHaveValue('Z9.999')
  await expect(dialog.getByText('No matching locations.')).toBeVisible()
})
