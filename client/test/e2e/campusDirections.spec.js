import { expect, test } from '@playwright/test'
import { ALL_ROLES, landingPathFor, ROLES } from '../../src/utils/roles.js'
import { bounds, center, footprints, map as campusGeometry } from '../../src/pages/campus/campusSite.js'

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

test('a destination request clarifies a campus complex and shows directions to the chosen entrance', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.goto(directionsPath)
  await page.getByRole('button', { name: 'Choose a starting point' }).click()
  const search = page.getByRole('searchbox', { name: 'Search places' })
  await search.fill('B2.211')
  await search.press('Enter')

  await page.getByRole('textbox', { name: 'Destination request' }).fill('Take me to the C building')
  await page.getByRole('button', { name: 'Find destination' }).click()
  await expect(page.getByText('Which destination did you mean?')).toBeVisible()
  await page.getByRole('button', { name: 'Building C1 entrance' }).click()
  await expect(page.getByText('Showing directions to Building C1 entrance.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, Building C1 entrance' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Walking directions' })).toBeVisible()
  await expect(page.getByText('Follow the highlighted outdoor paths to the Building C1 entrance.')).toBeVisible()
})

test('opens from the signpost and selects, swaps, and clears static locations', async ({ page }) => {
  const otherRequests = await signIn(page)
  await page.goto('/campus')
  await page.getByRole('navigation', { name: 'Your pages' }).getByRole('link', { name: 'Campus Directions' }).click()
  await expect(page).toHaveURL(directionsPath)
  await expect(page.getByRole('heading', { name: 'Campus Directions' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Campus Directions', exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Interactive 3D campus exterior' })).toBeVisible()

  const from = page.getByRole('button', { name: 'Choose a starting point' })
  await from.focus()
  await page.keyboard.press('Enter')
  const search = page.getByRole('searchbox', { name: 'Search places' })
  await expect(search).toBeFocused()
  await search.fill('b2211')
  await search.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Change from location, B2.211' })).toBeFocused()

  await page.getByRole('button', { name: 'Choose a destination' }).click()
  await search.fill('B2.211')
  await expect(page.getByRole('dialog').getByRole('button', { name: /B2\.211.*Selected as From/ })).toBeDisabled()
  await search.fill('Library')
  await page.getByRole('button', { name: /Library.*Building C1.*Level/ }).click()
  await expect(page.getByRole('button', { name: 'Change to location, Library' })).toBeVisible()

  const map = page.locator('figure')
  await expect(map.getByRole('img', { name: 'Interactive 3D campus exterior' })).toBeVisible()
  await expect(map.getByLabel('Floor', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Walking directions' })).toBeVisible()
  await expect(map.getByText(/Orange line shows the suggested outdoor path/)).toBeVisible()
  await page.getByRole('button', { name: 'Start directions' }).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('B2.211')
  await expect(map.getByRole('img', { name: 'Schematic 3D floor cutaway' })).toBeVisible()
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('2')
  await page.getByRole('button', { name: 'Next step' }).click()
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('0')
  await page.getByRole('button', { name: 'Next step' }).click()
  await expect(page.locator('[aria-current="step"]')).toContainText('outdoor paths')
  await expect(map.getByRole('img', { name: 'Interactive 3D campus exterior' })).toBeVisible()
  await page.getByRole('button', { name: 'Next step' }).click()
  await expect(map.getByLabel('Building', { exact: true })).toHaveValue('C')
  await page.getByRole('button', { name: 'Next step' }).click()
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('-1')
  await map.getByRole('button', { name: 'From · B2.211' }).click()
  await expect(map.getByLabel('Building', { exact: true })).toHaveValue('B')
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('')
  await map.getByRole('button', { name: 'Zoom in' }).click()
  await map.getByRole('button', { name: 'Zoom out' }).click()
  await map.getByLabel('Floor', { exact: true }).selectOption('2')
  await expect(map.getByRole('img', { name: 'Schematic 3D floor cutaway' })).toBeVisible()
  await expect(map.getByRole('list', { name: 'Places on this floor' })).toContainText('B2.211 · From')
  await expect(map.getByRole('list', { name: 'Places on this floor' })).toContainText('B4.201')
  await map.getByLabel('Building', { exact: true }).selectOption('')
  const exterior = map.getByRole('img', { name: 'Interactive 3D campus exterior' })
  await expect(exterior).toBeVisible()
  const { width, height } = await exterior.boundingBox()
  const [minX, minZ, maxX, maxZ] = bounds(campusGeometry.boundary)
  const [x, z] = center(footprints.get('B2').rings[0])
  const half = Math.max((maxX - minX) * height / width, maxZ - minZ) * 1.045 / 2
  const metresToPixels = height / (2 * half)
  await exterior.click({ position: {
    x: width / 2 + (x - (minX + maxX) / 2) * metresToPixels,
    y: height / 2 + (z - (minZ + maxZ) / 2) * metresToPixels,
  } })
  await expect(map.getByLabel('Building', { exact: true })).toHaveValue('B')
  await page.getByRole('button', { name: 'Swap starting point and destination' }).click()
  await expect(page.getByRole('button', { name: 'Change from location, Library' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, B2.211' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear from location' }).click()
  await expect(from).toBeFocused()
  expect(otherRequests).toEqual([])
})

test('filters places by building and shares a marker for the same building on mobile', async ({ page }) => {
  await signIn(page, { simple: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(directionsPath)
  await page.getByRole('button', { name: 'Choose a starting point' }).click()
  await page.getByRole('dialog').getByLabel('Building', { exact: true }).selectOption('B')
  const search = page.getByRole('searchbox', { name: 'Search places' })
  await search.fill('Library')
  await expect(page.getByText('No matching places.')).toBeVisible()
  await search.fill('H6')
  await page.getByRole('button', { name: /H6.*Building B2.*Lecture hall/ }).click()

  await page.getByRole('button', { name: 'Choose a destination' }).click()
  await search.fill('B2.212')
  await search.press('Enter')
  const figure = page.locator('figure')
  await expect(figure.getByText('From · To', { exact: true })).toBeVisible()
  await expect(figure.getByLabel('Floor', { exact: true })).toHaveCount(0)
  await figure.getByLabel('Building', { exact: true }).selectOption('B')
  await figure.getByLabel('Floor', { exact: true }).selectOption('2')
  await expect(figure.getByRole('list', { name: 'Places on this floor' })).toContainText('B2.212 · To')
  await expect(page.getByRole('button', { name: 'Change from location, H6' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change to location, B2.212' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('keeps room floors available when WebGL is unavailable', async ({ page }) => {
  await signIn(page)
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.startsWith('webgl') ? null : original.call(this, kind, ...args)
    }
  })
  await page.goto(directionsPath)
  await expect(page.locator('figure img')).toBeVisible()
  await page.getByLabel('Building', { exact: true }).selectOption('C')
  await page.getByLabel('Floor', { exact: true }).selectOption('-1')
  await expect(page.getByRole('img', { name: 'Schematic 2D floor plan' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Places on this floor' })).toContainText('Library')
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
