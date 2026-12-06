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
  await expect(map.getByRole('img', { name: 'Schematic 3D floor cutaway' })).toBeVisible()
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('-1')
  await expect(map.getByRole('list', { name: 'Places on this floor' })).toContainText('Library · To')
  await map.getByRole('button', { name: 'From · B2.211' }).click()
  await expect(map.getByLabel('Building', { exact: true })).toHaveValue('B2')
  await expect(map.getByLabel('Floor', { exact: true })).toHaveValue('2')
  await expect(map.getByRole('list', { name: 'Places on this floor' })).toContainText('B2.211 · From')
  await map.getByRole('button', { name: 'Top view' }).click()
  await expect(map.getByRole('button', { name: 'Angled view' })).toBeVisible()
  await map.getByLabel('Floor', { exact: true }).selectOption('0')
  await expect(map.getByRole('list', { name: 'Places on this floor' })).toContainText('H6')
  await map.getByLabel('Building', { exact: true }).selectOption('')
  await expect(map.getByRole('img', { name: 'Interactive 3D campus exterior' })).toBeVisible()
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
  await expect(figure.getByLabel('Floor', { exact: true })).toHaveValue('2')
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
  await page.getByLabel('Building', { exact: true }).selectOption('C1')
  await page.getByLabel('Floor', { exact: true }).selectOption('-1')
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
