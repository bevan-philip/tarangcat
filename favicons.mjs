//
// Answers /favicon/<feed id> with the icon of the feed's website. The page cannot
// find it alone: a browser will not let it read another site's HTML. serve.mjs and the
// Vite development server share this.
//
//   TARANG_API_BASE  where this process reaches Tarang; the build uses the same name
//   FAVICON_CACHE    where to keep icons (default .cache/favicons)
//
// Only a feed ID is accepted, never a URL, so callers cannot choose what is fetched.
// Feeds and sites can still name any address, so private ones are refused.
//

import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { BlockList, isIP } from 'node:net'
import { join } from 'node:path'
import { Parser } from 'htmlparser2'
import { Agent, buildConnector, fetch } from 'undici'

const DAY = 24 * 60 * 60 * 1000
const FOUND_FOR = 7 * DAY
const MISSING_FOR = DAY
const TIMEOUT = 10_000
// NetNewsWire's icon is 1.4 MB.
const ICON_LIMIT = 2 * 1024 * 1024
const DOCUMENT_LIMIT = 2 * 1024 * 1024
const CONCURRENT_LOADS = 8

// Separate lists: a BlockList also matches IPv4 addresses against IPv6 ranges, as ::ffff:0:0/96.
const reserved = { ipv4: new BlockList(), ipv6: new BlockList() }
for (const [address, prefix] of /** @type {const} */ ([
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
])) reserved.ipv4.addSubnet(address, prefix, 'ipv4')
// Everything outside 2000::/3, the public range, then the parts of it that are not
// public or that wrap an IPv4 address.
for (const [address, prefix] of /** @type {const} */ ([
  ['::', 3], ['4000::', 2], ['8000::', 1], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16]
])) reserved.ipv6.addSubnet(address, prefix, 'ipv6')

/**
 * URL.parse, which Node 20 lacks.
 * @param {string} url
 * @param {string} [base]
 */
function parseUrl(url, base) {
  try { return new URL(url, base) } catch { return null }
}

/** @param {string} address An IP address. */
export function isPrivate(address) {
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4'
  return reserved[family].check(address, family)
}

/**
 * Checks the address actually connected to, so redirects and DNS answers that change
 * between lookups are covered.
 * @param {(address: string) => boolean} refuse
 */
function guardedAgent(refuse) {
  /** @type {import('node:net').LookupFunction} */
  const lookup = (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, found) => {
      if (error) return callback(error, '')
      const allowed = found.filter(({ address }) => !refuse(address))
      const first = allowed[0]
      if (!first) return callback(new Error(`${hostname} has no public address`), '')
      if (options.all) callback(null, allowed)
      else callback(null, first.address, first.family)
    })
  }
  const connect = buildConnector({
    lookup,
    timeout: TIMEOUT,
    // Node's 250ms per address gives up on distant servers.
    autoSelectFamilyAttemptTimeout: 3000
  })
  return new Agent({
    connect(options, callback) {
      // Node does not call lookup for a literal address.
      const host = options.hostname.replace(/^\[|\]$/g, '')
      if (isIP(host) && refuse(host)) callback(new Error(`${host} is not a public address`), null)
      else connect(options, callback)
    }
  })
}

/**
 * The icons a page declares, best first for display at 20px on any screen.
 * @param {string} html
 * @param {string} pageUrl
 */
export function declaredIcons(html, pageUrl) {
  let base = pageUrl
  /** @type {{ href: string, rank: number }[]} */
  const icons = []
  const parser = new Parser({
    onopentag(name, { rel = '', href, sizes = '', type = '', media = '' }) {
      if (!href) return
      if (name === 'base' && base === pageUrl) base = parseUrl(href, pageUrl)?.href ?? pageUrl
      if (name !== 'link') return
      const rels = rel.toLowerCase().split(/\s+/)
      const touch = rels.includes('apple-touch-icon') || rels.includes('apple-touch-icon-precomposed')
      if (!touch && !rels.includes('icon')) return
      const size = Math.max(0, ...sizes.split(/\s+/).map((value) => parseInt(value, 10) || 0))
      const scalable = /\bany\b/i.test(sizes) || type === 'image/svg+xml' || /\.svg(?:[?#]|$)/i.test(href)
      let rank = scalable ? 0 : size >= 32 ? size : size ? 2000 - size : 1000
      if (touch) rank += 10_000
      if (/dark/i.test(media)) rank += 20_000
      icons.push({ href, rank })
    }
  })
  parser.end(html)
  return icons.sort((a, b) => a.rank - b.rank).flatMap(({ href }) => parseUrl(href, base)?.href ?? [])
}

/**
 * The website an RSS, Atom or JSON feed belongs to.
 * @param {string} text
 * @param {string} feedUrl
 */
export function feedWebsite(text, feedUrl) {
  /** @type {string | undefined} */
  let link
  if (/^\s*\{/.test(text)) {
    try { link = JSON.parse(text).home_page_url } catch { /* Truncated or malformed. */ }
  } else {
    /** @type {string[]} */
    const path = []
    let content = ''
    const parser = new Parser({
      onopentag(name, { rel = 'alternate', href }) {
        path.push(name)
        content = ''
        const parent = path.at(-2)
        if (name === 'link' && parent === 'feed' && rel === 'alternate') link ??= href
        // Links below here belong to articles.
        if (name === 'item' || name === 'entry') parser.pause()
      },
      ontext(text) { content += text },
      onclosetag(name) {
        if (name === 'link' && path.at(-2) === 'channel') link ??= content.trim() || undefined
        path.pop()
      }
    }, { xmlMode: true })
    parser.write(text)
  }
  const url = typeof link === 'string' ? parseUrl(link, feedUrl) : null
  return url && /^https?:$/.test(url.protocol) ? url.href : undefined
}

/**
 * The image type from its first bytes: servers mislabel icons, and send error pages as them.
 * @param {Buffer} body
 */
export function imageType(body) {
  const start = body.toString('latin1', 0, 16)
  if (start.startsWith('\x00\x00\x01\x00')) return 'image/x-icon'
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (start.startsWith('GIF8')) return 'image/gif'
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (start.startsWith('RIFF') && start.slice(8, 12) === 'WEBP') return 'image/webp'
  if (/^ftypavi[fs]/.test(start.slice(4))) return 'image/avif'
  if (/^\uFEFF?\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(body.toString('utf8', 0, 4096))) return 'image/svg+xml'
  return undefined
}

/**
 * @param {AsyncIterable<Uint8Array> | null} body
 * @param {number} limit
 * @param {boolean} truncate Whether the start of something longer is still useful.
 */
async function read(body, limit, truncate) {
  const chunks = []
  let size = 0
  for await (const chunk of body ?? []) {
    chunks.push(chunk)
    size += chunk.length
    if (size <= limit) continue
    if (!truncate) throw new Error('too large')
    break
  }
  return Buffer.concat(chunks).subarray(0, limit)
}

/**
 * JSON values kept in memory and on disk. An expired value is returned at once and
 * replaced in the background; `null` means there was nothing to find.
 * @param {string} directory
 */
function makeCache(directory) {
  /** @typedef {{ expires: number, value: any }} Entry */
  /** @type {Map<string, Entry>} */
  const memory = new Map()
  /** @type {Map<string, Promise<any>>} */
  const pending = new Map()
  let warned = false

  /** @param {string} key */
  const fileFor = (key) => join(directory, `${createHash('sha256').update(key).digest('hex')}.json`)

  /** @param {string} key @returns {Promise<Entry | undefined>} */
  async function load(key) {
    const held = memory.get(key)
    if (held) return held
    try {
      const entry = JSON.parse(await readFile(fileFor(key), 'utf8'))
      if (typeof entry?.expires !== 'number') return undefined
      memory.set(key, entry)
      return entry
    } catch { return undefined }
  }

  /** @param {string} key @param {Entry} entry */
  async function save(key, entry) {
    memory.set(key, entry)
    try {
      await mkdir(directory, { recursive: true })
      const file = fileFor(key)
      await writeFile(`${file}.${process.pid}`, JSON.stringify(entry))
      await rename(`${file}.${process.pid}`, file)
    } catch (error) {
      if (!warned) console.warn(`favicons: keeping icons in memory only: ${error}`)
      warned = true
    }
  }

  /**
   * @template T
   * @param {string} key
   * @param {() => Promise<T | null>} make
   * @returns {Promise<T | null>}
   */
  return async function cached(key, make) {
    const old = await load(key)
    if (old && old.expires > Date.now()) return old.value
    let work = pending.get(key)
    if (!work) {
      work = make().catch(() => null).then(async (made) => {
        // A site that is briefly down keeps the icon it had.
        const value = made ?? old?.value ?? null
        await save(key, { expires: Date.now() + (made === null ? MISSING_FOR : FOUND_FOR), value })
        return value
      }).finally(() => pending.delete(key))
      pending.set(key, work)
    }
    return old ? old.value : work
  }
}

/** @param {number} limit */
function makeLimiter(limit) {
  let active = 0
  /** @type {(() => void)[]} */
  const waiting = []
  /** @template T @param {() => Promise<T>} task @returns {Promise<T>} */
  return async (task) => {
    if (active < limit) active++
    else await new Promise((resolve) => waiting.push(() => resolve(undefined)))
    try { return await task() } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

/**
 * @param {{ apiBase: string | undefined, directory: string, refuse?: (address: string) => boolean }} options
 */
export function makeFavicons({ apiBase, directory, refuse = isPrivate }) {
  const dispatcher = guardedAgent(refuse)
  const cached = makeCache(directory)
  const limited = makeLimiter(CONCURRENT_LOADS)
  if (!apiBase) console.warn('favicons: set TARANG_API_BASE to show feed icons')

  /** @param {string} url @param {string} accept @param {number} limit @param {boolean} truncate */
  async function get(url, accept, limit, truncate) {
    const response = await fetch(url, {
      dispatcher,
      signal: AbortSignal.timeout(TIMEOUT),
      headers: { 'Accept': accept, 'User-Agent': 'Mozilla/5.0 (compatible; feed reader)' }
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`${url} answered ${response.status}`)
    }
    return { url: response.url || url, body: await read(response.body, limit, truncate) }
  }

  /** @param {string} feedUrl */
  async function findWebsite(feedUrl) {
    const { url, body } = await get(feedUrl, 'application/rss+xml, application/atom+xml, application/json, */*;q=0.8', DOCUMENT_LIMIT, true)
    return feedWebsite(body.toString(), url) ?? null
  }

  /** @param {string} origin */
  async function findIcon(origin) {
    /** @type {string[]} */
    let candidates = []
    try {
      const page = await get(`${origin}/`, 'text/html', DOCUMENT_LIMIT, true)
      candidates = declaredIcons(page.body.toString(), page.url).slice(0, 5)
    } catch { /* Some sites refuse the page but serve /favicon.ico. */ }
    for (const candidate of new Set([...candidates, `${origin}/favicon.ico`])) {
      try {
        const { body } = await get(candidate, 'image/*', ICON_LIMIT, false)
        const type = imageType(body)
        if (type) return { type, body: body.toString('base64') }
      } catch { /* Try the next. */ }
    }
    return null
  }

  /** @param {{ url: string, display_url?: string | null }} feed */
  async function iconFor(feed) {
    const website = feed.display_url || await cached(`website ${feed.url}`, () => limited(() => findWebsite(feed.url)))
    const site = parseUrl(website || feed.url)
    if (!site || !/^https?:$/.test(site.protocol)) return null
    return cached(`icon ${site.origin}`, () => limited(() => findIcon(site.origin)))
  }

  /**
   * Answers a GET or HEAD for /favicon/<id>. Returns false for any other path.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  return async function favicon(req, res) {
    const id = /^\/favicon\/(\d+)$/.exec((req.url ?? '').split('?')[0] ?? '')?.[1]
    if (!id) return false
    /** @param {number} status */
    const fail = (status, cache = 'no-store') => {
      res.writeHead(status, { 'Cache-Control': cache, 'Content-Type': 'text/plain' }).end('no icon')
      return true
    }
    if (!apiBase) return fail(503)
    let feed
    try {
      const response = await fetch(`${apiBase}/tarang/v1/feed/${id}`, { signal: AbortSignal.timeout(TIMEOUT) })
      if (response.status === 404) return fail(404)
      if (!response.ok) throw new Error(`Tarang answered ${response.status}`)
      feed = /** @type {any} */ (await response.json()).feed
      if (typeof feed?.url !== 'string') throw new Error('Tarang sent no feed URL')
    } catch (error) {
      console.warn(`favicons: feed ${id}: ${error}`)
      return fail(502)
    }
    const icon = await iconFor(feed)
    // A day, not a week, so that editing a feed's website changes its icon soon.
    // Until the refetch completes the browser keeps showing the old one.
    const cache = 'public, max-age=86400, stale-while-revalidate=604800'
    if (!icon) return fail(404, cache)
    const body = Buffer.from(icon.body, 'base64')
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`
    const headers = {
      'Content-Type': icon.type,
      'Cache-Control': cache,
      'ETag': etag,
      'X-Content-Type-Options': 'nosniff',
      // An SVG opened as a page must not run as part of this origin.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    }
    if (req.headers['if-none-match'] === etag) res.writeHead(304, headers).end()
    else res.writeHead(200, { ...headers, 'Content-Length': body.length }).end(req.method === 'HEAD' ? undefined : body)
    return true
  }
}

/** Settings shared by serve.mjs and the development server. */
export function faviconsFromEnvironment(apiBase = process.env['TARANG_API_BASE']) {
  return makeFavicons({
    apiBase,
    directory: process.env['FAVICON_CACHE'] || join(import.meta.dirname, '.cache', 'favicons')
  })
}
