import { test, expect } from '@playwright/test'

test('feed icons come from the server, and a feed without one shows the globe', async ({ page }) => {
  const feeds = [1, 2].map(pk => ({
    pk, name: `Feed ${pk}`, url: `https://example.test/${pk}`, category: null, refresh_interval: 300, articles: []
  }))
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds } }))
  await page.route('**/favicon/1', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>'
  }))
  await page.route('**/favicon/2', route => route.fulfill({ status: 404 }))
  await page.goto('/')
  const icon = pk => page.locator(`#follow-${pk} img.favicon, li:has(a[name="follow-${pk}"]) img.favicon`)
  await expect(icon(2)).toHaveAttribute('src', /\/assets\/globe-/)
  await expect(icon(1)).toHaveAttribute('src', '/favicon/1')
  expect(await icon(1).evaluate(image => /** @type {HTMLImageElement} */ (image).naturalWidth)).toBe(20)
})
