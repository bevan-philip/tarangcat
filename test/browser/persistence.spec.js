import { test, expect } from '@playwright/test'

const summary = name => ({
  feeds: [{
    pk: 1, name, url: 'https://example.test/feed', category: { pk: 1, name: 'News' },
    refresh_interval: 3600, articles: []
  }]
})

// Saves batch for a second while the page is visible.
async function waitForSavedSummary(page) {
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(key => key.includes('tarangcat/Summary'))))
    .toBe(true)
}

test('a reload shows the saved list at once and replaces it when Tarang answers', async ({ page }) => {
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary('Saved feed') }))
  await page.goto('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Saved feed')
  await waitForSavedSummary(page)

  /** @type {(value?: unknown) => void} */
  let answer
  const answered = new Promise(resolve => { answer = resolve })
  await page.unroute('**/tarang/v1/summary')
  await page.route('**/tarang/v1/summary', async route => {
    await answered
    await route.fulfill({ json: summary('Fresh feed') })
  })
  await page.reload()
  await expect(page.locator('a.url')).toHaveText('Saved feed')
  await expect(page.locator('#loading')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Showing the list from')

  answer()
  await expect(page.locator('a.url')).toHaveText('Fresh feed')
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a reload without Tarang keeps the saved list and says how old it is', async ({ page }) => {
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary('Saved feed') }))
  await page.goto('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Saved feed')
  await waitForSavedSummary(page)

  await page.unroute('**/tarang/v1/summary')
  await page.route('**/tarang/v1/summary', route => route.abort())
  await page.reload()
  await expect(page.locator('a.url')).toHaveText('Saved feed')
  await expect(page.getByRole('alert')).toContainText('could not be refreshed')
  await expect(page.getByRole('alert')).toContainText('Showing the list from')
})

test('a saved list that cannot be read is dropped, and the list loads from Tarang', async ({ page }) => {
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary('Saved feed') }))
  await page.goto('/tag/News')
  await waitForSavedSummary(page)
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      localStorage.setItem(key, localStorage.getItem(key).replace('Saved feed', 'Saved\\feed'))
    }
  })
  await page.unroute('**/tarang/v1/summary')
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary('Fresh feed') }))
  await page.reload()
  await expect(page.locator('a.url')).toHaveText('Fresh feed')
})

test('a list read in this visit does not claim to be saved while it refreshes', async ({ page }) => {
  await page.route('https://example.test/**', route => route.abort())
  let reads = 0
  /** @type {(value?: unknown) => void} */
  let answer
  const answered = new Promise(resolve => { answer = resolve })
  await page.route('**/tarang/v1/summary', async route => {
    if (++reads > 1) await answered
    await route.fulfill({ json: summary(`Read ${reads}`) })
  })
  await page.goto('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Read 1')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => reads).toBe(2)
  await expect(page.getByRole('status')).toHaveCount(0)
  answer()
  await expect(page.locator('a.url')).toHaveText('Read 2')
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('the app loads when the browser refuses storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError') } })
  })
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary('Unsaved feed') }))
  await page.goto('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Unsaved feed')
})

test('the saved list holds an untitled post\'s label, not its article', async ({ page }) => {
  const post = { pk: 9, title: null, url: 'https://example.test/9', summary: null, published_at: 1, retrieved_at: 1 }
  const list = summary('Notes')
  list.feeds[0].articles = [post]
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: list }))
  await page.route('**/tarang/v1/article/9', route => route.fulfill({
    json: { ...post, feed: 1, content: `<p>Label &lt;b&gt; text.</p><p>${'long body '.repeat(5000)}</p>` }
  }))
  await page.goto('/tag/News')
  await expect(page.locator('.article-link')).toContainText('Label <b> text.')
  await waitForSavedSummary(page)
  const size = await page.evaluate(() => Object.values(localStorage).join('').length)
  expect(size).toBeLessThan(2000)
})
