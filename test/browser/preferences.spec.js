import { test, expect } from '@playwright/test'

const summary = { categories: [], feeds: [] }

test('settings shows credits in the saved theme without loading feeds', async ({ page }) => {
  // Stale or unknown values must not discard the valid theme.
  await page.addInitScript(() => localStorage.setItem('tarangcat.settings', JSON.stringify({
    'mode-theme': 'dark', 'reader-size': 'huge', 'mode-reposts': 'hide'
  })))
  const requests = []
  await page.route('**/tarang/v1/**', route => {
    requests.push(route.request().url())
    return route.fulfill({ json: summary })
  })
  await page.goto('/settings')
  const credits = page.locator('.theme--dark #settings')
  await expect(credits.getByRole('heading', { name: 'tarangcat' })).toBeVisible()
  await expect(credits.getByRole('link', { name: 'Fraidycat' })).toHaveAttribute('href', 'https://github.com/kickscondor/fraidycat')
  await expect(credits).toContainText('Feeds are fetched by Tarang')
  expect(requests).toEqual([])
})

test('the add bookmarklet decodes URL, title, category and importance once', async ({ page }) => {
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary }))
  const url = 'https://example.test/feed?q=R%26D&lang=en#part'
  const title = 'Art + science & culture'
  const tag = '🌱 / News'
  await page.goto(`/add?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}&tag=${encodeURIComponent(tag)}&importance=7`)
  await expect(page.getByRole('group', { name: 'Existing categories' })).toBeVisible()
  await expect(page.getByLabel('URL', { exact: true })).toHaveValue(url)
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title)
  await expect(page.getByLabel('Category', { exact: true })).toHaveValue(tag)
  await expect(page.getByLabel('Importance')).toHaveValue('7')
})

test('the emoji picker dismisses on outside clicks and replaces only the category', async ({ page }) => {
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: summary }))
  await page.goto('/add')
  const toggle = page.locator('a.emoji')
  const picker = page.locator('.emoji-picker')
  const category = page.getByLabel('Category', { exact: true })
  const title = page.getByLabel('Title', { exact: true })
  const importance = page.getByLabel('Importance')
  await category.fill('Draft category')
  await title.fill('Draft title')
  await importance.selectOption('30')
  await toggle.click()
  await expect(picker).toBeVisible()
  await title.click()
  await expect(picker).toBeHidden()
  await expect(category).toHaveValue('Draft category')
  await toggle.click()
  await picker.getByRole('button', { name: '🧪' }).click()
  await expect(picker).toBeHidden()
  await expect(category).toHaveValue('🧪')
  await expect(title).toHaveValue('Draft title')
  await expect(importance).toHaveValue('30')
  await expect(page).toHaveURL('/add')
})

test('feed sorting and expansion persist and can be toggled off', async ({ page }) => {
  const feeds = ['Zebra', 'Ant'].map((name, i) => ({
    pk: i + 1, name, url: `https://example.test/${name}`, category: null, refresh_interval: 300,
    articles: [{ pk: i + 1, title: name, url: `https://example.test/post/${name}`,
      published_at: null, retrieved_at: 100 - i, summary: null }]
  }))
  await page.route('https://example.test/**', route => route.abort())
  await page.route('**/tarang/v1/summary', route => route.fulfill({ json: { feeds } }))
  const names = page.locator('#follows a.url')
  const change = async label => {
    await page.getByRole('link', { name: 'Sort and display' }).click()
    await page.getByRole('link', { name: label }).click()
  }
  await page.goto('/')
  await expect(names).toHaveText(['Zebra', 'Ant'])
  await change('A to Z')
  await change('Expand All')
  await page.reload()
  await expect(names).toHaveText(['Ant', 'Zebra'])
  await expect(page.locator('.extra.all')).toHaveCount(2)
  await change('A to Z')
  await change('Expand All')
  await expect(names).toHaveText(['Zebra', 'Ant'])
  await expect(page.locator('.extra.trunc')).toHaveCount(2)
})
