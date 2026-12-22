import { test, expect } from '@playwright/test'
import { compile } from '../compile.mjs'

test('the server serves only app routes and real files, not missing assets or API calls', async ({ request }) => {
  for (const path of ['/', '/settings', '/starred', '/add?url=https%3A%2F%2Fexample.org', '/edit/42', '/view/42', '/tag/A%2FB']) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    expect(response.headers()['content-type'], path).toContain('text/html')
  }
  for (const path of ['/unknown', '/view/not-an-id', '/edit/42/extra', '/assets/missing.js', '/tarang/v1/summary']) {
    const response = await request.get(path, { headers: { Accept: 'text/html' } })
    expect(response.status(), path).toBe(404)
  }
  expect((await request.get('/tag/%ZZ')).status()).toBe(400)
  const script = (await (await request.get('/')).text()).match(/src="(\/assets\/[^"]+)"/)[1]
  const icon = (await (await request.get(script)).text()).match(/\/assets\/gear-[\w-]{8}\.svg/)[0]
  expect((await request.get(icon)).headers()['content-type']).toContain('image/svg+xml')
})

test('hashed assets are cached for good and the shell revalidates', async ({ request }) => {
  const shell = await request.get('/tag/News')
  expect(shell.headers()['cache-control']).toBe('no-cache')
  const etag = shell.headers()['etag']
  expect(etag).toMatch(/^W\/".+"$/)
  expect((await request.get('/', { headers: { 'If-None-Match': etag } })).status()).toBe(304)
  expect((await request.get('/', { headers: { 'If-None-Match': 'W/"other"' } })).status()).toBe(200)

  const html = await shell.text()
  const script = html.match(/src="(\/assets\/[^"]+)"/)[1]
  const favicon = html.match(/rel="icon"[^>]* href="(\/assets\/[^"]+)"/)[1]
  for (const asset of [script, favicon]) {
    expect((await request.get(asset)).headers()['cache-control'], asset).toBe('public, max-age=31536000, immutable')
  }
})

test('category URLs round-trip through browser history, reload and add prefill', async ({ page }) => {
  const name = 'R&D / 🌱 + 50%?#'
  const path = `/tag/${encodeURIComponent(name)}`
  const feeds = [name, '..'].map((tag, pk) => ({
    pk, name: `Feed ${pk}`, url: 'https://example.test/feed', category: { pk, name: tag },
    refresh_interval: 3600, articles: []
  }))
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds } }))
  await page.route('https://example.test/**', route => route.abort())
  const documents = []
  page.on('request', req => { if (req.resourceType() === 'document') documents.push(req.url()) })
  await page.goto('/')
  const tabs = page.locator('#tags')
  await tabs.getByRole('link', { name, exact: true }).click()
  await expect(page).toHaveURL(path)
  await expect(page.locator('a.url')).toHaveText('Feed 0')
  await tabs.getByRole('link', { name: '..', exact: true }).click()
  await expect(page.locator('a.url')).toHaveText('Feed 1')
  await page.goBack()
  await expect(page).toHaveURL(path)
  await expect(page.locator('a.url')).toHaveText('Feed 0')
  await page.goForward()
  await expect(page.locator('a.url')).toHaveText('Feed 1')
  expect(documents).toHaveLength(1)
  await page.goBack()
  await expect(page).toHaveURL(path)
  await page.reload()
  await expect(page.locator('a.url')).toHaveText('Feed 0')
  await page.locator('#menu .pink').click()
  await expect(page.getByLabel('Category', { exact: true })).toHaveValue(name)
  await expect(page.getByLabel('Importance')).toHaveValue('1')
})

test('an importance that is not a tier is dropped from the URL', async ({ page }) => {
  const feeds = [{
    pk: 1, name: 'Daily feed', url: 'https://example.test/feed', category: { pk: 1, name: 'News' },
    refresh_interval: 3600, articles: []
  }]
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds } }))
  await page.route('https://example.test/**', route => route.abort())
  await page.goto('/tag/News?importance=3')
  await expect(page).toHaveURL('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Daily feed')
  await expect(page.locator('#imps li.active')).toHaveText('🌄 Frequent')
})

test('the list uses the fonts the shell preloads, fetching each once, and every font is cached for good', async ({ page, request }) => {
  const feeds = [{
    pk: 1, name: 'Daily feed', url: 'https://example.test/feed', category: { pk: 1, name: 'News' },
    refresh_interval: 3600, articles: []
  }]
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds } }))
  await page.route('https://example.test/**', route => route.abort())
  const fonts = []
  page.on('request', req => { if (req.url().endsWith('.woff2')) fonts.push(new URL(req.url()).pathname) })
  await page.goto('/tag/News')
  await expect(page.locator('a.url')).toHaveText('Daily feed')
  const used = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter(font => font.status === 'loaded' && font.family.includes('Inria Sans')).map(font => font.weight)
  })
  expect(used.sort()).toEqual(['400', '700'])

  const html = await (await request.get('/')).text()
  const preloads = [...html.matchAll(/rel="preload" href="([^"]+)"/g)].map(match => match[1])
  expect(preloads).toHaveLength(2)
  for (const font of preloads) expect(fonts.filter(path => path === font), font).toHaveLength(1)

  const css = await (await request.get(html.match(/rel="stylesheet"[^>]* href="([^"]+)"/)[1])).text()
  const all = [...css.matchAll(/url\("?([^")]+\.woff2)"?\)/g)].map(match => match[1])
  expect(all.length).toBeGreaterThan(preloads.length)
  for (const font of all) {
    const response = await request.get(font)
    expect(response.status(), font).toBe(200)
    expect(response.headers()['cache-control'], font).toBe('public, max-age=31536000, immutable')
  }
})

test('the server answers every route the app defines', async ({ request }) => {
  const { modules: { routes: { Route } }, remove } = await compile('app/routes.ts')
  try {
    const params = { Tag: { tag: 'A/B & c' }, View: { id: '42' }, Edit: { id: '42' } }
    for (const tag of Object.keys(Route.routes)) {
      // A new route with parameters needs an example above, and its path in serve.mjs.
      const path = Route[tag].href(params[tag] && { params: params[tag] })
      expect((await request.get(path)).status(), path).toBe(200)
    }
  } finally {
    await remove()
  }
})

test('the page runs only its own scripts and uses nothing its policy blocks', async ({ page }) => {
  await page.addInitScript(() => {
    window['blocked'] = []
    document.addEventListener('securitypolicyviolation', event => window['blocked'].push(event.violatedDirective))
  })
  const post = { pk: 9, title: 'Nine', url: 'https://example.test/9', summary: null, published_at: 1, retrieved_at: 1, is_read: true, is_starred: false }
  await page.route('https://example.test/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }))
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds: [{
    pk: 1, name: 'Feed', url: 'https://example.test/feed', category: null, refresh_interval: 300, articles: [post]
  }] } }))
  await page.route('**/tarang/v1/article/9', route => route.fulfill({
    json: { ...post, feed: 1, content: '<p>Body</p><img src="https://example.test/a.svg">' }
  }))
  await page.goto('/')
  await expect(page.locator('a.url')).toHaveText('Feed')
  await page.getByRole('link', { name: 'Nine' }).click()
  await expect(page.locator('.reader-content img')).toBeAttached()
  await page.goto('/add')
  await expect(page.getByLabel('URL', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window['blocked'])).toEqual([])

  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.injected = true'
    document.body.append(script)
  })
  await expect.poll(() => page.evaluate(() => window['blocked'])).toEqual([expect.stringContaining('script-src')])
  expect(await page.evaluate(() => window['injected'])).toBeUndefined()
})
