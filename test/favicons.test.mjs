import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { declaredIcons, feedWebsite, imageType, isPrivate, makeFavicons } from '../favicons.mjs'

const PNG = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1')
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')

async function listen(t, handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`
}

/** A website, a Tarang following it, and the icon route in front of both. */
async function setup(t, pages, /** @type {any} */ { feed = {}, ...options } = {}) {
  const requests = []
  const site = await listen(t, (req, res) => {
    requests.push(req.url)
    const page = pages[req.url]
    if (page?.location) res.writeHead(302, page).end()
    else res.writeHead(page ? 200 : 404).end(page ?? '<html>not found</html>')
  })
  const tarang = await listen(t, (req, res) => {
    if (req.url !== '/tarang/v1/feed/42') { res.writeHead(404).end(); return }
    res.end(JSON.stringify({ feed: { pk: 42, url: `${site}/feed.xml`, display_url: `${site}/blog`, ...feed } }))
  })
  const directory = await mkdtemp(join(tmpdir(), 'favicons-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const start = () => {
    const favicon = makeFavicons({ apiBase: tarang, directory, refuse: () => false, ...options })
    return listen(t, async (req, res) => { if (!await favicon(req, res)) res.writeHead(418).end() })
  }
  return { requests, site, start, base: await start() }
}

test('a declared icon is served, and kept across restarts', async t => {
  const { requests, start, base } = await setup(t, { '/': '<link rel="icon" href="/assets/icon.svg">', '/assets/icon.svg': SVG })
  const response = await fetch(`${base}/favicon/42`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/svg+xml')
  assert.match(response.headers.get('cache-control'), /max-age=86400/)
  assert.match(response.headers.get('content-security-policy'), /sandbox/)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), SVG)
  const again = await fetch(`${await start()}/favicon/42`, { headers: { 'If-None-Match': response.headers.get('etag') } })
  assert.equal(again.status, 304)
  assert.deepEqual(requests, ['/', '/assets/icon.svg'])
})

test('without a saved website, the feed names it', async t => {
  const pages = { '/': '', '/favicon.ico': PNG }
  const { base, requests } = await setup(t, pages, { feed: { display_url: '' } })
  pages['/feed.xml'] = '<rss><channel><link>/</link></channel></rss>'
  assert.equal((await fetch(`${base}/favicon/42`)).headers.get('content-type'), 'image/png')
  assert.deepEqual(requests, ['/feed.xml', '/', '/favicon.ico'])
})

test('an error page is not an icon, and the failure is remembered', async t => {
  const { requests, base } = await setup(t, { '/': '', '/favicon.ico': '<html>Welcome</html>' })
  for (let i = 0; i < 2; i++) {
    const response = await fetch(`${base}/favicon/42`)
    assert.equal(response.status, 404)
    assert.match(response.headers.get('cache-control'), /max-age=86400/)
  }
  assert.deepEqual(requests, ['/', '/favicon.ico'])
})

test('simultaneous requests load an icon once', async t => {
  const { requests, base } = await setup(t, { '/': '', '/favicon.ico': PNG })
  await Promise.all(Array.from({ length: 5 }, () => fetch(`${base}/favicon/42`)))
  assert.deepEqual(requests, ['/', '/favicon.ico'])
})

test('an icon over the size limit is refused', async t => {
  const { base } = await setup(t, { '/': '', '/favicon.ico': Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]) })
  assert.equal((await fetch(`${base}/favicon/42`)).status, 404)
})

test('private addresses are never contacted, by address, name or redirect', async t => {
  const pages = { '/': '', '/favicon.ico': PNG }
  const direct = await setup(t, pages, { refuse: isPrivate })
  assert.equal((await fetch(`${direct.base}/favicon/42`)).status, 404)
  assert.deepEqual(direct.requests, [])

  const port = new URL(direct.site).port
  const named = await setup(t, pages, { refuse: isPrivate, feed: { display_url: `http://localhost:${port}/` } })
  assert.equal((await fetch(`${named.base}/favicon/42`)).status, 404)
  assert.deepEqual(direct.requests, [])

  // 127.0.0.1 stands in for a public site that redirects to a private address.
  const redirected = await setup(t, { '/': '', '/favicon.ico': { location: `http://localhost:${port}/favicon.ico` } }, {
    refuse: address => address !== '127.0.0.1' || redirectSeen()
  })
  function redirectSeen() { return redirected.requests.includes('/favicon.ico') }
  assert.equal((await fetch(`${redirected.base}/favicon/42`)).status, 404)
  assert.deepEqual(redirected.requests, ['/', '/favicon.ico'])
  assert.deepEqual(direct.requests, [])
})

test('only feeds Tarang knows are looked up, and its failures are not cached', async t => {
  const { base, requests } = await setup(t, {})
  assert.equal((await fetch(`${base}/favicon/7`)).status, 404)
  assert.equal((await fetch(`${base}/favicon/https%3A%2F%2Fexample.org`)).status, 418)
  assert.deepEqual(requests, [])
  const down = await setup(t, {}, { apiBase: 'http://127.0.0.1:1' })
  const response = await fetch(`${down.base}/favicon/42`)
  assert.equal(response.status, 502)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})

test('private and reserved addresses are recognised', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '100.100.100.100', '169.254.169.254', '192.168.1.1', '0.0.0.0',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fd7a:115c:a1e0::1', 'fe80::1', '64:ff9b::7f00:1', '2002:7f00:1::']) {
    assert.equal(isPrivate(address), true, address)
  }
  for (const address of ['8.8.8.8', '100.63.0.1', '172.32.0.1', '2606:4700::1111', '2001:4860:4860::8888']) {
    assert.equal(isPrivate(address), false, address)
  }
})

test('declared icons are resolved and ranked for a small, sharp image', () => {
  assert.deepEqual(declaredIcons(`
    <base href="https://cdn.example/x/">
    <link rel="apple-touch-icon" sizes="180x180" href="touch.png">
    <link rel="mask-icon" href="mask.svg">
    <link rel="icon" sizes="16x16" href="16.png">
    <link rel="SHORTCUT ICON" href="/plain.ico">
    <link rel="icon" sizes="192x192" href="192.png">
    <link rel="icon" sizes="32x32" href="32.png?a=1&amp;b=2">
    <link rel="icon" href="icon.svg" media="(prefers-color-scheme: dark)">
    <link rel="stylesheet" href="a.css">`, 'https://example.org/'), [
    'https://cdn.example/x/32.png?a=1&b=2', 'https://cdn.example/x/192.png', 'https://cdn.example/plain.ico',
    'https://cdn.example/x/16.png', 'https://cdn.example/x/touch.png', 'https://cdn.example/x/icon.svg'
  ])
})

test('a feed names its website in RSS, Atom and JSON', () => {
  const url = 'https://feeds.example/a'
  assert.equal(feedWebsite(`<rss xmlns:atom="a"><channel><atom:link rel="self" href="${url}"/><image><link>https://no.example/</link></image>
    <link><![CDATA[https://example.org/]]></link><item><link>https://no.example/1</link></item></channel></rss>`, url), 'https://example.org/')
  assert.equal(feedWebsite(`<feed><link rel="self" href="${url}"/><link href="https://example.org/"/></feed>`, url), 'https://example.org/')
  assert.equal(feedWebsite('{"home_page_url":"https://example.org/"}', url), 'https://example.org/')
  assert.equal(feedWebsite('<rss><channel><item><link>https://no.example/1</link></item></channel></rss>', url), undefined)
  assert.equal(feedWebsite('<rss><channel><link>javascript:alert(1)</link></channel></rss>', url), undefined)
})

test('image types come from the content', () => {
  assert.equal(imageType(PNG), 'image/png')
  assert.equal(imageType(Buffer.from('\ufeff<?xml version="1.0"?>\n<!-- hi -->\n<svg viewBox="0 0 1 1"/>')), 'image/svg+xml')
  assert.equal(imageType(Buffer.from('<!doctype html><svg></svg>')), undefined)
  assert.equal(imageType(Buffer.alloc(0)), undefined)
})
