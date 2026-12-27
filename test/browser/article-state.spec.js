import { test, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

async function mockApi(page) {
  const posts = [1, 99].map(pk => ({ pk, feed: 42, guid: String(pk), title: `Article ${pk}`,
    url: `https://example.test/posts/${pk}`, content: '<p>Cached article</p>', summary: null,
    published_at: 1788566400, retrieved_at: 1788566400, is_read: false, is_starred: pk === 99 }))
  const feed = { pk: 42, name: 'Field notes', url: 'https://example.test/feed',
    category: null, category_id: null, refresh_interval: 300 }
  const api = { posts, writes: [], failWrite: false, failStarred: false }
  await page.route('https://example.test/**', route => route.fulfill({ body: 'Original' }))
  await page.route('**/tarang/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/summary')) return route.fulfill({ json: { categories: [], feeds: [{ ...feed, articles: [posts[0]] }] } })
    if (path.endsWith('/starred') && api.holdStarred) await api.holdStarred
    if (path.endsWith('/starred')) return route.fulfill(api.failStarred ? { status: 503 } : { json: posts.filter(p => p.is_starred).map(({ pk, feed, content, guid, ...p }) => ({ ...p, article_id: pk, feed_id: feed, feed_name: 'Field notes' })) })
    if (path.includes('/feed/')) return route.fulfill({ json: { id: 42, feed, articles: [] } })
    const post = posts.find(p => String(p.pk) === path.split('/').pop())
    if (!post) return route.fulfill({ status: 404 })
    if (route.request().method() === 'PATCH') {
      const flags = route.request().postDataJSON()
      api.writes.push({ id: post.pk, flags })
      if (api.holdWrite) await api.holdWrite
      if (api.failWrite) return route.fulfill({ status: 503 })
      Object.assign(post, flags)
      return route.fulfill({ json: { pk: post.pk, is_read: post.is_read, is_starred: post.is_starred } })
    }
    const snapshot = { ...post }
    if (api.holdRead) await api.holdRead
    return route.fulfill({ json: snapshot })
  })
  return api
}

test('a fresh client renders backend read state in light and dark themes', async ({ page }) => {
  const api = await mockApi(page)
  api.posts[0].is_read = true
  for (const colorScheme of /** @type {const} */ (['light', 'dark'])) {
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    const link = page.getByRole('link', { name: 'Article 1', exact: true })
    await expect(link).toHaveClass(/is-read/)
    await expect(link).toHaveCSS('color', colorScheme === 'dark' ? 'rgb(170, 170, 170)' : 'rgb(170, 136, 68)')
  }
  expect(api.writes).toEqual([])
})

test('read state follows Tarang, survives reload, and refreshes changes from another client', async ({ page }) => {
  const api = await mockApi(page)
  await page.goto('/')
  const link = page.getByRole('link', { name: 'Article 1', exact: true })
  await expect(link).not.toHaveClass(/is-read/)
  await link.click()
  await expect.poll(() => api.posts[0].is_read).toBe(true)
  await page.getByRole('link', { name: 'Back to feeds', exact: false }).click()
  await expect(link).toHaveClass(/is-read/)
  await page.reload()
  await expect(link).toHaveClass(/is-read/)
  api.posts[0].is_read = false
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(link).not.toHaveClass(/is-read/)
  await expect(link).toHaveCSS('color', 'rgb(102, 34, 0)')
})

test('stars from feeds and reader, opens older saved articles and returns to saved list', async ({ page }) => {
  const api = await mockApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Star Article 1', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unstar Article 1', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(api.posts[0].is_read).toBe(false)
  await page.getByRole('link', { name: 'Starred articles', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Article 99', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Article 99', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Article 99', exact: true })).toBeVisible()
  await expect.poll(() => api.posts[1].is_read).toBe(true)
  await page.getByRole('button', { name: 'Unstar Article 99', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Star Article 99', exact: true })).toBeEnabled()
  await page.getByRole('link', { name: 'Back to starred articles', exact: false }).click()
  await expect(page.getByRole('link', { name: 'Article 99', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Unstar Article 1', exact: true }).click()
  await expect(page.getByText('Star an article to keep it here.')).toBeVisible()
})

test('failed writes keep confirmed state and can be retried without blocking reading', async ({ page }) => {
  const api = await mockApi(page)
  api.failWrite = true
  await page.goto('/view/1')
  await expect(page.getByRole('heading', { name: 'Article 1', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Could not mark this article as read.')
  api.failWrite = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect.poll(() => api.posts[0].is_read).toBe(true)
  api.failWrite = true
  await page.getByRole('button', { name: 'Star Article 1', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Could not save this article’s star.')
  await expect(page.getByRole('button', { name: 'Star Article 1', exact: true })).toHaveAttribute('aria-pressed', 'false')
  api.failWrite = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Unstar Article 1', exact: true })).toBeEnabled()
})

test('queues read after an in-flight star and prevents refresh from overwriting the result', async ({ page }) => {
  const api = await mockApi(page)
  /** @type {(value?: unknown) => void} */
  let release
  api.holdWrite = new Promise(resolve => { release = resolve })
  await page.goto('/')
  await page.getByRole('button', { name: 'Star Article 1', exact: true }).click()
  await expect.poll(() => api.writes.length).toBe(1)
  await page.getByRole('link', { name: 'Article 1', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Article 1', exact: true })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  release()
  await expect.poll(() => api.posts[0].is_read && api.posts[0].is_starred).toBe(true)
  await expect(page.getByRole('button', { name: 'Unstar Article 1', exact: true })).toBeEnabled()
  expect(api.writes.map(w => w.flags)).toEqual([{ is_starred: true }, { is_read: true }])
})

test('saved list retries failures and fits narrow screens in both themes', async ({ page }, testInfo) => {
  const api = await mockApi(page)
  api.failStarred = true
  await page.goto('/starred')
  await expect(page.getByRole('alert')).toBeVisible()
  api.failStarred = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('link', { name: 'Article 99', exact: true })).toBeVisible()
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const colorScheme of /** @type {const} */ (['light', 'dark'])) {
      await page.emulateMedia({ colorScheme })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`starred-${width}-${colorScheme}.png`) })
    }
  }
})

test('a delayed reader response preserves a star confirmed while it was loading', async ({ page }) => {
  const api = await mockApi(page)
  /** @type {(value?: unknown) => void} */
  let releaseWrite
  /** @type {(value?: unknown) => void} */
  let releaseRead
  api.holdWrite = new Promise(resolve => { releaseWrite = resolve })
  api.holdRead = new Promise(resolve => { releaseRead = resolve })
  await page.goto('/')
  await page.getByRole('button', { name: 'Star Article 1', exact: true }).click()
  await expect.poll(() => api.writes.length).toBe(1)
  const requested = page.waitForRequest(request => request.url().endsWith('/article/1') && request.method() === 'GET')
  await page.getByRole('link', { name: 'Article 1', exact: true }).click()
  await requested
  releaseWrite()
  await expect.poll(() => api.posts[0].is_starred).toBe(true)
  releaseRead()
  await expect(page.getByRole('button', { name: 'Unstar Article 1', exact: true })).toBeEnabled()
  await expect.poll(() => api.posts[0].is_read).toBe(true)
})

test('modifier and middle clicks mark articles read while keeping native external navigation', async ({ page, context }, testInfo) => {
  const api = await mockApi(page)
  const source = new URL('/state-original.html', testInfo.project.use.baseURL)
  source.hostname = 'localhost'
  api.posts[0].url = source.href
  await writeFile('dist/state-original.html', '<h1>Original</h1>')
  await page.goto('/')
  for (const options of /** @type {any[]} */ ([{ modifiers: ['ControlOrMeta'] }, { button: 'middle' }])) {
    api.posts[0].is_read = false
    await page.reload()
    const popup = context.waitForEvent('page')
    await page.getByRole('link', { name: 'Article 1', exact: true }).click(options)
    const original = await popup
    await expect(original).toHaveURL(source.href)
    await expect.poll(() => api.posts[0].is_read).toBe(true)
    await expect(page.locator('#follows')).toBeVisible()
    await original.close()
  }
})

test('a pending write survives navigation without blocking a different article', async ({ page }) => {
  const api = await mockApi(page)
  // Both posts are in the saved list, only article 1 is in the summary.
  api.posts[0].is_starred = true
  /** @type {(value?: unknown) => void} */
  let release
  api.holdWrite = new Promise(resolve => { release = resolve })
  await page.goto('/starred')
  await page.getByRole('button', { name: 'Unstar Article 99' }).click()
  await expect.poll(() => api.writes.length).toBe(1)
  api.holdWrite = null
  await page.getByRole('button', { name: 'Unstar Article 1', exact: true }).click()
  await expect.poll(() => api.posts[0].is_starred).toBe(false)
  await page.getByTitle('Settings').click()
  await expect(page.getByRole('heading', { name: 'tarangcat' })).toBeVisible()
  release()
  await expect.poll(() => api.posts[1].is_starred).toBe(false)
  await page.goBack()
  await expect(page.getByText('Star an article to keep it here.')).toBeVisible()
})

test('a refresh retry stays visible until it settles', async ({ page }) => {
  const api = await mockApi(page)
  api.failStarred = true
  await page.goto('/starred')
  await expect(page.getByRole('alert')).toContainText('Articles could not be refreshed.')
  /** @type {(value?: unknown) => void} */
  let release
  api.holdStarred = new Promise(resolve => { release = resolve })
  api.failStarred = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Trying again…' })).toBeDisabled()
  release()
  await expect(page.getByRole('link', { name: 'Article 99', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a reload does not bring back writes that were pending when the page was left', async ({ page }) => {
  const api = await mockApi(page)
  api.holdWrite = new Promise(() => {})
  await page.goto('/')
  const star = page.getByRole('button', { name: 'Star Article 1' })
  await star.click()
  await expect(star).toBeDisabled()
  await page.getByRole('link', { name: 'Starred articles' }).click()
  await expect(page.getByRole('heading', { name: 'Starred articles' })).toBeVisible()
  await page.goBack()
  // History keeps no copy of the feeds, or of the write the reload abandons.
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('Field notes')
  api.holdWrite = null
  await page.reload()
  await expect(star).toBeEnabled()
  await star.click()
  await expect(page.getByRole('button', { name: 'Unstar Article 1' })).toBeVisible()
})

function countSummaries(page) {
  const count = { summaries: 0 }
  page.on('request', req => { if (req.url().endsWith('/tarang/v1/summary')) count.summaries++ })
  return count
}

test('the list rereads every minute while shown and when the tab shows again', async ({ page }) => {
  await mockApi(page)
  await page.clock.install()
  const count = countSummaries(page)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Article 1', exact: true })).toBeVisible()
  expect(count.summaries).toBe(1)
  await page.clock.runFor(60_000)
  await expect.poll(() => count.summaries).toBe(2)

  const show = visible => page.evaluate(visible => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, visible)
  await show(false)
  await page.clock.runFor(120_000)
  expect(count.summaries).toBe(2)
  await show(true)
  await expect.poll(() => count.summaries).toBe(3)
})

for (const path of ['/', '/starred']) {
  test(`returning to the tab reads ${path} once, though the window also regains focus`, async ({ page }) => {
    await mockApi(page)
    await page.goto(path)
    await expect(page.locator('.article-link').first()).toBeVisible()
    const reads = [], aborted = []
    page.on('request', req => { if (/\/(summary|starred)$/.test(req.url()) && req.resourceType() === 'fetch') reads.push(req) })
    page.on('requestfailed', req => aborted.push(req.url()))
    /** @type {(value?: unknown) => void} */
    let answer
    const answered = new Promise(resolve => { answer = resolve })
    await page.route(/\/tarang\/v1\/(summary|starred)$/, async route => {
      await answered
      await route.fallback()
    })
    for (const state of ['hidden', 'visible']) {
      await page.evaluate(state => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
        document.dispatchEvent(new Event('visibilitychange'))
      }, state)
    }
    await expect.poll(() => reads.length).toBe(1)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(300)
    answer()
    await page.waitForTimeout(300)
    expect(reads).toHaveLength(1)
    expect(aborted).toEqual([])
    // Focus alone still rereads the list.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => reads.length).toBe(2)
  })
}

test('a reread keeps the rows of unchanged feeds and moves their ages on', async ({ page }) => {
  const api = await mockApi(page)
  await page.clock.install()
  api.posts[0].published_at = Math.floor(Date.now() / 1000) - 300
  await page.goto('/')
  const age = page.locator('#follows .ago').first()
  await expect(age).toHaveText('5m')
  await page.clock.runFor(10 * 60_000)
  await expect(age).toHaveText('15m')
  await expect(page.locator('#follows .latest').first()).toHaveText('15m')
  api.posts[0].title = 'Renamed'
  await page.clock.runFor(60_000)
  await expect(page.getByRole('link', { name: 'Renamed', exact: true })).toBeVisible()
})

test('a star shows at once and holds off rereading the list until Tarang confirms it', async ({ page }) => {
  const api = await mockApi(page)
  /** @type {(value?: unknown) => void} */
  let release
  api.holdWrite = new Promise(resolve => { release = resolve })
  const count = countSummaries(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Star Article 1' }).click()
  await expect(page.getByRole('button', { name: 'Unstar Article 1' })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(300)
  expect(count.summaries).toBe(1)
  release()
  await expect.poll(() => count.summaries).toBe(2)
  await expect(page.getByRole('button', { name: 'Unstar Article 1' })).toBeEnabled()
})

test('an open article is read once and not reread when the tab shows again', async ({ page }) => {
  const api = await mockApi(page)
  const reads = []
  page.on('request', req => { if (req.url().endsWith('/tarang/v1/article/1') && req.method() === 'GET') reads.push(req.url()) })
  await page.goto('/view/1')
  await expect(page.getByRole('heading', { name: 'Article 1', exact: true })).toBeVisible()
  await expect.poll(() => api.writes).toEqual([{ id: 1, flags: { is_read: true } }])
  for (const state of ['hidden', 'visible']) {
    await page.evaluate(state => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  }
  await page.waitForTimeout(300)
  expect(reads).toHaveLength(1)
  expect(api.writes).toHaveLength(1)
})

test('a failed star rolls back at once, without waiting for the list to be reread', async ({ page }) => {
  const api = await mockApi(page)
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Star Article 1' })).toBeVisible()
  api.failWrite = true
  // Tarang never answers another summary.
  await page.route('**/tarang/v1/summary', () => {})
  await page.getByRole('button', { name: 'Star Article 1' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not save this article’s star.')
  await expect(page.getByRole('button', { name: 'Star Article 1', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('a list that never arrives reports a failure and the next refresh recovers', async ({ page }) => {
  await page.clock.install()
  await mockApi(page)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Article 1', exact: true })).toBeVisible()
  const hang = () => {}
  const held = page.waitForRequest('**/tarang/v1/summary')
  await page.route('**/tarang/v1/summary', hang)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await held
  await page.clock.runFor(31_000)
  await expect(page.getByRole('alert')).toContainText('could not be refreshed')
  await page.unroute('**/tarang/v1/summary', hang)
  await page.clock.runFor(61_000)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a list in an unknown form is not blamed on the connection', async ({ page }) => {
  await mockApi(page)
  const logs = []
  page.on('console', message => logs.push(message.text()))
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds: [{ pk: 'x' }] } }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('in a form this version of tarangcat does not understand')
  await expect(page.getByRole('alert')).not.toContainText('Check the connection')
  await expect.poll(() => logs.join('\n')).toMatch(/Invalid response to GET \/tarang\/v1\/summary[^]*feeds/)
})
