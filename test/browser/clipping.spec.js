import { test, expect } from '@playwright/test'

// What Obsidian Web Clipper and similar tools read from an open article.
const articles = [
  { pk: 1, title: 'First walk', url: 'https://example.test/posts/1', summary: null,
    content: '<p>Along the <em>ridge</em>.</p><img src="/ridge.png">' },
  { pk: 2, title: null, url: 'https://example.test/posts/2', summary: '<p>An untitled note.</p>', content: '<p>Body.</p>' },
  { pk: 3, title: 'Unsafe', url: 'javascript:alert(1)', summary: null, content: '<p>Text</p>' }
].map(article => ({ feed: 42, published_at: 1788566400, retrieved_at: 1788566400, is_read: true, is_starred: false, ...article }))

const feed = { pk: 42, name: 'Field notes', url: 'https://example.test/feed', refresh_interval: 300 }

test.beforeEach(async ({ page }) => {
  await page.route('https://example.test/**', route => route.fulfill({ status: 404 }))
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds: [{ ...feed, category: null,
    articles: articles.map(({ content, ...article }) => article) }] } }))
  await page.route('**/tarang/v1/feed/42', route => route.fulfill({ json: { feed: { ...feed, category_id: null } } }))
  await page.route('**/tarang/v1/category', route => route.fulfill({ json: [] }))
  await page.route('**/tarang/v1/article/*', route => {
    const article = articles.find(({ pk }) => route.request().url().endsWith(`/${pk}`))
    return route.fulfill(article ? { json: article } : { status: 404 })
  })
})

const metadata = page => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('meta[property], meta[name="description"]')]
    .map(meta => [meta.getAttribute('property') ?? meta.getAttribute('name'), meta.getAttribute('content')])))
const defaults = { description: "Fraidycat's interface, fed from Tarang." }
const published = new Date(1788566400 * 1000).toISOString()

test('an open article describes itself, and only while it is open', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('tarangcat')
  expect(await metadata(page)).toEqual(defaults)
  await page.getByRole('link', { name: 'First walk', exact: true }).click()
  await expect(page).toHaveTitle('First walk')
  expect(await metadata(page)).toEqual({
    description: 'Along the ridge.', 'og:title': 'First walk', 'og:site_name': 'Field notes',
    'og:url': 'https://example.test/posts/1', 'article:published_time': published
  })
  await page.keyboard.press('Escape')
  await expect(page).toHaveTitle('tarangcat')
  expect(await metadata(page)).toEqual(defaults)
  await page.getByRole('link', { name: 'An untitled note.', exact: true }).click()
  await expect(page).toHaveTitle('An untitled note.')
  expect(await metadata(page)).toEqual({
    description: 'An untitled note.', 'og:title': 'An untitled note.', 'og:site_name': 'Field notes',
    'og:url': 'https://example.test/posts/2', 'article:published_time': published
  })
})

test('unsafe article URLs are not published, and a missing article has no metadata', async ({ page }) => {
  await page.goto('/view/3')
  await expect(page).toHaveTitle('Unsafe')
  expect(await metadata(page)).toEqual({
    description: 'Text', 'og:title': 'Unsafe', 'og:site_name': 'Field notes', 'article:published_time': published
  })
  await page.goto('/view/999')
  await expect(page.getByRole('heading', { name: 'Article unavailable' })).toBeVisible()
  await expect(page).toHaveTitle('tarangcat')
  expect(await metadata(page)).toEqual(defaults)
})

test('the body is marked up apart from the reader controls', async ({ page }) => {
  await page.goto('/view/1')
  const body = page.getByRole('article')
  await expect(body).toContainText('Along the ridge.')
  await expect(body.getByRole('button')).toHaveCount(0)
  await expect(body.getByRole('link', { name: 'Open original' })).toHaveCount(0)
  // Web Clipper takes a lone link in a dated element after the heading for the author.
  await expect(page.locator('h1 ~ *')).toHaveCount(0)
})
