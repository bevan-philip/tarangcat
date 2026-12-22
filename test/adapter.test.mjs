import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, before, after } from 'node:test'

import { build } from 'vite'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'

let adapter
let temporaryDirectory

before(async () => {
  // Keep the compiled adapter under the project so it imports the same Effect runtime.
  temporaryDirectory = await mkdtemp(join(process.cwd(), '.tarangcat-adapter-'))
  // A server build leaves the packages external and the API base unset (same-origin).
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      ssr: join(process.cwd(), 'src', 'data', 'tarang.ts'),
      outDir: temporaryDirectory,
      rolldownOptions: { output: { entryFileNames: 'tarang.mjs' } }
    }
  })
  adapter = await import(pathToFileURL(join(temporaryDirectory, 'tarang.mjs')).href)
})

after(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true })
})

// The real one needs a DOM; the browser tests cover it.
function plainText(...sources) {
  return sources.map(html => (html ?? '').replace(/<[^>]*>/g, '').trim()).find(Boolean) ?? ''
}

function withRequest(request) {
  const layer = Layer.succeed(adapter.Tarang, adapter.makeTarang(request, plainText))
  return (operation, options) => Effect.runPromise(
    Effect.provide(adapter.Tarang.use(operation), layer), options
  )
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function requestBody(init) {
  return JSON.parse(init.body)
}

test('bulk category preparation resolves once and patches only the category', async () => {
  const calls = []
  const run = withRequest(async (url, init) => {
    calls.push({ url, init })
    if (init.method === 'POST') return jsonResponse({ id: 12 })
    return new Response(null, { status: 204 })
  })
  const update = await run(api => api.prepareFollowUpdate({ category: ' New category ' }))
  await Effect.runPromise(update('1'))
  await Effect.runPromise(update('2'))
  assert.equal(calls[0].url, '/tarang/v1/category/New%20category')
  assert.equal(calls.length, 3)
  for (const call of calls.slice(1)) assert.deepEqual(requestBody(call.init), { category_id: 12 })
})

test('starred previews use article_id rather than feed_id and preserve server state', async () => {
  const run = withRequest(async url => {
    assert.equal(url, '/tarang/v1/starred')
    return jsonResponse([{ article_id: 99, feed_id: 42, feed_name: 'Notes', title: null,
      url: 'https://example.test/old', summary: 'Summary', published_at: null,
      retrieved_at: 123, is_read: true, is_starred: true }])
  })
  const [post] = await run(api => api.fetchStarred())
  assert.equal(post.id, '99')
  assert.equal(post.feedTitle, 'Notes')
  assert.equal(post.title, '')
  assert.equal(post.publishedAt.getTime(), 123000)
  assert.equal(post.isRead, true)
  assert.equal(post.isStarred, true)
  assert.equal(post.excerpt, 'Summary')
  assert.equal('summary' in post, false)
})

test('article PATCH sends only supplied flags, including false, and propagates errors', async () => {
  const run = withRequest(async (url, init) => {
    assert.equal(url, '/tarang/v1/article/99')
    assert.equal(init.method, 'PATCH')
    assert.deepEqual(requestBody(init), { is_starred: false })
    return jsonResponse({ pk: 99, is_read: true, is_starred: false })
  })
  assert.deepEqual(await run(api => api.updateArticleState('99', { is_starred: false })), { pk: 99, is_read: true, is_starred: false })
  const failing = withRequest(async () => jsonResponse({ error: 'Unavailable' }, 503))
  await assert.rejects(failing(api => api.updateArticleState('99', { is_read: true })), {
    _tag: 'ApiError', reason: 'Http', status: 503, message: 'Unavailable'
  })
})

test('fetchSummary reads the current summary endpoint and converts an unassigned feed', async () => {
  let requestedUrl
  const run = withRequest(async (url) => {
    requestedUrl = url
    return jsonResponse({
      categories: [],
      feeds: [{
        pk: 42,
        name: 'Example',
        url: 'https://example.test/feed',
        display_url: 'https://example.test/site',
        category_id: null,
        category: null,
        metadata: '{}',
        refresh_interval: 3600,
        last_refresh: null,
        next_poll_at: null,
        articles: []
      }]
    })
  })

  const follows = await run(api => api.fetchSummary())
  assert.equal(requestedUrl, '/tarang/v1/summary')
  assert.equal(follows['42'].category, undefined)
  assert.equal(follows['42'].title, 'Example')
  assert.equal(follows['42'].url, 'https://example.test/site')
  assert.equal(follows['42'].feed, 'https://example.test/feed')
  assert.deepEqual(follows['42'].posts, [])
})

test('addFollow assigns an unassigned feed to the Home category', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    requests.push({ url, init })
    return url.startsWith('/tarang/v1/category/')
      ? jsonResponse({ id: 3, name: '🏠' })
      : jsonResponse({ id: 42, name: 'Example' })
  })

  assert.equal(await run(api => api.addFollow({ url: 'https://example.test/feed', category: '  ' })), '42')
  assert.deepEqual(requests.map(({ url }) => url), ['/tarang/v1/category/%F0%9F%8F%A0', '/tarang/v1/feed'])
  assert.equal(requests[1].init.method, 'POST')
  assert.deepEqual(requestBody(requests[1].init), {
    url: 'https://example.test/feed',
    discovery: true,
    refresh_interval: 300,
    category_id: 3
  })
})

test('the Home category is reused when it already exists', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    requests.push({ url, init })
    if (url.startsWith('/tarang/v1/category/')) return jsonResponse({ error: 'exists' }, 409)
    if (url === '/tarang/v1/category') return jsonResponse([{ pk: 7, name: 'News' }, { pk: 3, name: '🏠' }])
    return jsonResponse({ id: 42 })
  })

  await run(api => api.addFollow({ url: 'https://example.test/feed' }))
  assert.equal(requestBody(requests.at(-1).init).category_id, 3)
})

test('addFollow preserves an explicit title and omits blank titles', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    if (url === '/tarang/v1/feed') requests.push({ url, init })
    return jsonResponse({ id: requests.length })
  })

  await run(api => api.addFollow({ url: 'https://example.test/feed', title: '  Custom title  ' }))
  await run(api => api.addFollow({ url: 'https://example.test/site', title: ' \t ' }))

  assert.equal(requestBody(requests[0].init).name, 'Custom title')
  assert.equal('name' in requestBody(requests[1].init), false)
  assert.equal(requestBody(requests[1].init).discovery, true)
})

test('fetchSummary converts previews without full content or GUIDs', async () => {
  const run = withRequest(async url => url.includes('/article/') ? jsonResponse({}, 404) : jsonResponse({ categories: [], feeds: [{
    pk: 42, name: 'Example', url: 'https://example.test/feed', category: null,
    refresh_interval: 300, articles: [{
      pk: 9, url: 'https://example.test/article', title: null,
      is_read: false, is_starred: true, summary: '<p>Summary</p>',
      published_at: null, retrieved_at: 1700000000,
    }, {
      pk: 10, url: 'https://example.test/empty', title: '',
      is_read: true, is_starred: false, summary: null, published_at: 1700000001, retrieved_at: 1700000002,
    }],
  }] }))
  const follows = await run(api => api.fetchSummary())
  const [full, empty] = follows['42'].posts
  assert.equal(full.excerpt, 'Summary')
  assert.equal('summary' in full, false)
  assert.equal(full.title, '')
  assert.equal(full.publishedAt.getTime(), 1700000000000)
  assert.equal(empty.excerpt, '')
  assert.equal(empty.publishedAt.getTime(), 1700000001000)
})

test('addFollow creates the selected category before posting the feed', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    requests.push({ url, init })
    return url === '/tarang/v1/category/News'
      ? jsonResponse({ id: 7, name: 'News' })
      : jsonResponse({ id: 42, name: 'Example' })
  })

  await run(api => api.addFollow({ url: 'https://example.test/feed', category: 'News' }))
  assert.deepEqual(requests.map(({ url }) => url), [
    '/tarang/v1/category/News',
    '/tarang/v1/feed'
  ])
  assert.equal(requestBody(requests[1].init).category_id, 7)
})

test('editFollow sends a selected category id', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    requests.push({ url, init })
    return url === '/tarang/v1/category/News'
      ? jsonResponse({ id: 7, name: 'News' })
      : jsonResponse({})
  })

  await run(api => api.editFollow('42', { category: 'News', importance: 1 }))
  assert.deepEqual(requests.map(({ url }) => url), [
    '/tarang/v1/category/News',
    '/tarang/v1/feed/42'
  ])
  assert.equal(requests[1].init.method, 'PATCH')
  assert.equal(requestBody(requests[1].init).category_id, 7)
})

test('editFollow moves a cleared category to Home', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    requests.push({ url, init })
    return url.startsWith('/tarang/v1/category/') ? jsonResponse({ id: 3 }) : jsonResponse({})
  })

  await run(api => api.editFollow('42', { category: '', importance: 0 }))
  assert.equal(requests[0].url, '/tarang/v1/category/%F0%9F%8F%A0')
  assert.equal(requests[1].url, '/tarang/v1/feed/42')
  assert.equal(requestBody(requests[1].init).category_id, 3)
})

test('fetchArticle loads full content directly with the feed id', async () => {
  const requests = []
  const run = withRequest(async url => {
    requests.push(url)
    return jsonResponse({ pk: 9, feed: 42, title: 'Older article', url: 'https://example.test/9',
      guid: 'nine', content: '<p>Full content</p>', summary: null, published_at: null, retrieved_at: 1700000000,
      is_read: false, is_starred: true })
  })
  const result = await run(api => api.fetchArticle('9'))
  assert.deepEqual(requests, ['/tarang/v1/article/9'])
  assert.equal(result.feedId, '42')
  assert.equal(result.post.content, '<p>Full content</p>')
  assert.equal(result.post.publishedAt.getTime(), 1700000000000)
})

test('fetchFollow uses feed metadata and category lookup without the summary', async () => {
  const requests = []
  const run = withRequest(async url => {
    requests.push(url)
    return jsonResponse(url.endsWith('/category') ? [{ pk: 7, name: 'News' }] : {
      id: 42, feed: { pk: 42, name: 'Fresh name', url: 'https://example.test/feed', display_url: 'https://example.test/site', category_id: 7,
        refresh_interval: 21600 }, articles: [{ pk: 9 }] })
  })
  const follow = await run(api => api.fetchFollow('42'))
  assert.deepEqual(requests, ['/tarang/v1/feed/42', '/tarang/v1/category'])
  assert.equal(follow.title, 'Fresh name')
  assert.equal(follow.url, 'https://example.test/site')
  assert.equal(follow.feed, 'https://example.test/feed')
  assert.equal(follow.category, 'News')
  assert.equal(follow.importance, 7)
  assert.deepEqual(follow.posts, [])
})

test('fetchFollow skips category requests for unassigned feeds', async () => {
  const requests = []
  const run = withRequest(async url => {
    requests.push(url)
    return jsonResponse({ id: 42, feed: { pk: 42, name: 'Example', url: 'https://example.test/feed',
      category_id: null, refresh_interval: 300 }, articles: [] })
  })
  const follow = await run(api => api.fetchFollow('42'))
  assert.equal(follow.category, undefined)
  assert.equal(follow.url, 'https://example.test/feed')
  assert.deepEqual(requests, ['/tarang/v1/feed/42'])
})

test('titleless content fallback fetches only displayed previews that lack a summary', async () => {
  const articles = Array.from({ length: 12 }, (_, index) => ({ pk: index + 1, feed: 42,
    title: null, url: `https://example.test/${index}`, summary: null,
    published_at: 1700000000 - index, retrieved_at: 1700000000,
    is_read: false, is_starred: false }))
  articles[0].title = 'Source title'
  articles[1].summary = '<p>Existing summary</p>'
  articles[2].title = '  '
  articles[2].summary = '  '
  const details = []
  let failures = 1
  const run = withRequest(async url => {
    if (url.endsWith('/summary')) return jsonResponse({ categories: [], feeds: [{
      pk: 42, name: 'Example', url: 'https://example.test/feed', category: null,
      refresh_interval: 300, articles }] })
    const id = Number(url.split('/').pop())
    details.push(id)
    return id === 4 && failures-- > 0 ? jsonResponse({}, 503)
      : jsonResponse({ ...articles[id - 1], content: '<p>Cached content</p>' })
  })
  const posts = (await run(api => api.fetchSummary()))['42'].posts
  assert.deepEqual(details.sort((a, b) => a - b), [3, 4, 5, 6, 7, 8, 9, 10])
  assert.equal(posts[0].title, 'Source title')
  assert.equal(posts[0].excerpt, '')
  assert.equal(posts[1].excerpt, 'Existing summary')
  assert.equal(posts[2].title, '')
  assert.equal(posts.some(post => 'content' in post), false)
  assert.equal(posts[2].excerpt, 'Cached content')
  assert.equal(posts[3].excerpt, '')
  assert.equal(posts[10].excerpt, '')

  // A refresh reuses fetched text and retries only the failure.
  details.length = 0
  const again = (await run(api => api.fetchSummary()))['42'].posts
  assert.deepEqual(details, [4])
  assert.equal(again[2].excerpt, 'Cached content')
  assert.equal(again[3].excerpt, 'Cached content')

  // Text is kept only for previews the latest summary still shows: article 3
  // leaves the previews, then comes back and is fetched again.
  const [third] = articles.splice(2, 1)
  details.length = 0
  await run(api => api.fetchSummary())
  assert.deepEqual(details, [11])
  articles.splice(2, 0, third)
  details.length = 0
  await run(api => api.fetchSummary())
  assert.deepEqual(details, [3])
})

test('editFollow updates, clears, and can omit the website URL independently', async () => {
  const requests = []
  const run = withRequest(async (url, init) => {
    if (url === '/tarang/v1/feed/42') requests.push({ url, init })
    return jsonResponse({ id: 3 })
  })

  await run(api => api.editFollow('42', { url: '  https://example.test/site  ', title: 'Updated', importance: 1 }))
  await run(api => api.editFollow('42', { url: '   ', importance: 0 }))
  await run(api => api.editFollow('42', { importance: 7 }))

  assert.equal(requestBody(requests[0].init).display_url, 'https://example.test/site')
  assert.equal(requestBody(requests[0].init).name, 'Updated')
  assert.equal(requestBody(requests[1].init).display_url, '')
  assert.equal('display_url' in requestBody(requests[2].init), false)
})

test('malformed success responses fail decoding instead of entering application state', async () => {
  const feed = { pk: 1, name: 'Example', url: '/feed', category: null, refresh_interval: 300 }
  const post = { pk: 9, feed: 1, url: '/post', title: null, summary: null, published_at: null, retrieved_at: 123 }
  const invalid = { _tag: 'ApiError', reason: 'InvalidResponse', status: 200 }
  for (const [operation, response] of [
    [api => api.fetchSummary(), new Response('{')],
    [api => api.fetchSummary(), jsonResponse({ feeds: [{ ...feed, articles: [{ ...post, title: 42 }] }] })],
    [api => api.fetchArticle('9'), jsonResponse({ ...post, content: '<p>Text</p>', retrieved_at: 1e14 })],
    [api => api.updateArticleState('9', { is_read: true }), jsonResponse({ is_read: true })],
    [api => api.fetchStarred(), jsonResponse([{ ...post, feed_name: 'Example', article_id: '9' }])]
  ]) {
    const run = withRequest(async () => response)
    await assert.rejects(run(operation), invalid)
  }
})

test('an unresolved category conflict retains the 409 without posting a feed', async () => {
  const calls = []
  const run = withRequest(async url => {
    calls.push(url)
    return url.endsWith('/category') ? jsonResponse([{ pk: 7, name: 'Unrelated' }])
      : jsonResponse({ error: 'exists' }, 409)
  })
  await assert.rejects(run(api => api.addFollow({ category: 'News' })), { status: 409, message: 'exists' })
  assert.deepEqual(calls, ['/tarang/v1/category/News', '/tarang/v1/category'])
})

test('a malformed category response prevents the dependent feed write', async () => {
  const calls = []
  const run = withRequest(async url => {
    calls.push(url)
    return jsonResponse({ id: 'bad' })
  })
  await assert.rejects(run(api => api.editFollow('42', { category: 'News' })), { reason: 'InvalidResponse' })
  assert.deepEqual(calls, ['/tarang/v1/category/News'])
})

test('network and non-JSON HTTP failures preserve their distinct status and message', async () => {
  const offline = withRequest(async () => { throw new TypeError('Offline') })
  await assert.rejects(offline(api => api.fetchArticle('9')), {
    _tag: 'ApiError', reason: 'Network', status: 0, message: 'Offline'
  })
  const absent = withRequest(async () => new Response('Missing', { status: 404 }))
  await assert.rejects(absent(api => api.fetchArticle('9')), {
    _tag: 'ApiError', reason: 'Http', status: 404, message: 'GET /tarang/v1/article/9 failed with 404'
  })
})

for (const stage of ['headers', 'body']) {
  test(`interrupting an article read aborts fetch while waiting for ${stage}`, async () => {
    let started
    const waiting = new Promise(resolve => { started = resolve })
    const run = withRequest(async (_url, { signal }) => {
      const pending = () => new Promise((_, reject) => {
        started(signal)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
      return stage === 'headers' ? pending() : { ok: true, status: 200, json: pending }
    })
    const controller = new AbortController()
    const result = run(api => api.fetchArticle('9'), { signal: controller.signal })
    const signal = await waiting
    assert.equal(signal.aborted, false)
    controller.abort()
    await assert.rejects(result, error => !(error instanceof adapter.ApiError))
    assert.equal(signal.aborted, true)
  })
}

/** Runs an operation against a Tarang that never answers some paths, for a stretch of test time. */
async function waitOn(operation, duration, respond = () => undefined) {
  const signals = []
  const layer = Layer.succeed(adapter.Tarang, adapter.makeTarang((url, { signal }) => {
    const response = respond(url)
    if (response) return Promise.resolve(response)
    signals.push(signal)
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }, plainText))
  const exit = await Effect.runPromise(Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(adapter.Tarang.use(operation))
    yield* TestClock.adjust(duration)
    const settled = fiber.pollUnsafe()
    yield* Fiber.interrupt(fiber)
    return settled
  }).pipe(Effect.provide(Layer.merge(layer, TestClock.layer()))))
  return { exit, signals }
}

test('a request Tarang never answers times out and is aborted', async () => {
  assert.equal((await waitOn(api => api.fetchStarred(), '29 seconds')).exit, undefined)
  const { exit, signals } = await waitOn(api => api.fetchStarred(), '31 seconds')
  assert.equal(Exit.isFailure(exit), true)
  assert.equal(signals[0].aborted, true)
  await assert.rejects(Effect.runPromise(exit), { _tag: 'ApiError', reason: 'Timeout', status: 0 })
})

test('adding a feed waits longer, then warns that it may have been added', async () => {
  const category = url => url.includes('/category/') ? jsonResponse({ id: 3 }) : undefined
  const add = api => api.addFollow({ url: 'https://example.test' })
  assert.equal((await waitOn(add, '100 seconds', category)).exit, undefined)
  const { exit } = await waitOn(add, '121 seconds', category)
  await assert.rejects(Effect.runPromise(exit), { reason: 'Timeout', message: /may still have added the feed/ })
})

test('label text that never arrives does not hold back the feeds', async () => {
  const articles = Array.from({ length: 10 }, (_, index) => ({ pk: index + 1, title: null, url: 'https://example.test',
    summary: null, published_at: null, retrieved_at: 1 }))
  const { exit } = await waitOn(api => api.fetchSummary(), '31 seconds', url => url.endsWith('/summary')
    ? jsonResponse({ feeds: [{ pk: 42, name: 'Example', url: '/feed', category: null, refresh_interval: 300, articles }] })
    : undefined)
  assert.equal(Object.keys(await Effect.runPromise(exit)).length, 1)
})
