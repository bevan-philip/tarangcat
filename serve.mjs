//
// Serve the application and its built assets. Not a dev server: it does
// not rebuild on change. For development, run `pnpm dev` (Vite) instead.
//
//   node serve.mjs [port]
//
// Set TARANG_API_BASE here too, not only when building, to show feed icons (favicons.mjs).
//

import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { faviconsFromEnvironment } from './favicons.mjs'

const port = Number(process.argv[2] ?? 8080)
const root = join(import.meta.dirname, 'dist')
const favicon = faviconsFromEnvironment()

/** @type {Record<string, string>} */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
}

// Text formats worth compressing; images and woff2 are already compressed.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg'])

// In preference order. zstd needs Node 22.15+; older runtimes fall back to Brotli.
const ENCODERS = [
  zlib.zstdCompress && {
    name: 'zstd',
    compress: promisify(zlib.zstdCompress),
    options: { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } }
  },
  {
    name: 'br',
    compress: promisify(zlib.brotliCompress),
    options: {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT
      }
    }
  }
].filter(Boolean)

/**
 * Pick the first encoder the client accepts, honouring q=0 and `*`.
 * @param {string | undefined} header
 */
function negotiate(header) {
  const accepted = new Map()
  for (const part of (header ?? '').split(',')) {
    const [coding, ...params] = part.trim().toLowerCase().split(';')
    if (!coding) continue
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
    accepted.set(coding, q ? Number(q.slice(2)) : 1)
  }
  return ENCODERS.find(({ name }) => (accepted.get(name) ?? accepted.get('*') ?? 0) > 0)
}

/** @type {Map<string, { revision: string, body: Promise<Buffer> }>} */
const compressed = new Map()
/**
 * Compress each file once per encoding and revision; dist/ is small and mostly immutable.
 * @param {string} filePath
 * @param {import('node:fs').Stats} info
 * @param {Buffer} contents
 * @param {typeof ENCODERS[number]} encoder
 */
function compressFile(filePath, info, contents, encoder) {
  const key = `${encoder.name}:${filePath}`
  const revision = `${info.mtimeMs}:${info.size}`
  const cached = compressed.get(key)
  if (cached?.revision === revision) return cached.body
  const body = encoder.compress(contents, encoder.options)
  compressed.set(key, { revision, body })
  body.catch(() => compressed.delete(key))
  return body
}

// Match src/app/routes.ts before decoding: a category may contain an encoded slash.
// Unknown paths (including missing assets and API endpoints) must not get HTML.
const appPath = /^\/(?:add|settings|starred|(?:edit|view)\/\d+|tag\/[^/]+)\/?$/

createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  if (await favicon(req, res)) return
  let path
  try {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    const decoded = decodeURIComponent(pathname)
    if (pathname === '/index.html') {
      res.writeHead(308, { Location: '/' }).end()
      return
    }
    path = pathname === '/' || appPath.test(pathname) ? '/index.html' : decoded
  } catch {
    res.writeHead(400).end('invalid URL')
    return
  }

  const filePath = join(root, path)
  if (!filePath.startsWith(root + sep)) {
    res.writeHead(403).end('forbidden')
    return
  }

  try {
    const info = await stat(filePath)
    if (!info.isFile()) throw new Error('not a file')
    const extension = extname(filePath)
    const etag = `W/"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`
    /** @type {import('node:http').OutgoingHttpHeaders} */
    const headers = {
      'Content-Type': MIME[extension] ?? 'application/octet-stream',
      // Build output under /assets/ is content-hashed. Everything else keeps
      // its name across builds, so revalidate it.
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      // Weak: the bytes differ between encodings of the same revision.
      'ETag': etag
    }
    if (COMPRESSIBLE.has(extension)) headers['Vary'] = 'Accept-Encoding'
    const validators = (req.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, ''))
    if (validators.includes('*') || validators.includes(etag.slice(2))) {
      res.writeHead(304, headers).end()
      return
    }
    /** @type {Buffer} */
    let body = await readFile(filePath)
    if (COMPRESSIBLE.has(extension)) {
      const encoder = negotiate(req.headers['accept-encoding'])
      if (encoder) {
        body = await compressFile(filePath, info, body, encoder)
        headers['Content-Encoding'] = encoder.name
      }
    }
    headers['Content-Length'] = body.length
    res.writeHead(200, headers)
    res.end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
}).listen(port, () => {
  console.log(`serving dist/ at http://localhost:${port}`)
})
