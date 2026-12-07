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

for (const role of ALL_ROLES.filter((role) => role !== ROLES.NORMAL_STUDENT)) {
  test(`${role} cannot find or open Campus Directions`, async ({ page }) => {
    await signIn(page, { role })
    await page.goto('/campus')
    const signpost = page.getByRole('navigation', { name: 'Your pages' })
    await expect(signpost).toBeVisible()
    await expect(signpost.getByRole('link', { name: 'Campus Directions' })).toHaveCount(0)
    await page.goto(directionsPath)
    await expect(page).toHaveURL(landingPathFor(role))
    await expect(page.getByRole('link', { name: 'Campus Directions' })).toHaveCount(0)
  })
}
