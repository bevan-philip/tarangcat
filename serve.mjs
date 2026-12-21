//
// Serve the application and its built assets. Not a dev server: it does
// not rebuild on change — run `node build.mjs --watch` alongside it.
//
//   node serve.mjs [port]
//

import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'

const port = Number(process.argv[2] ?? 8080)
const root = join(import.meta.dirname, 'dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
}

// Match src/app/routes.ts before decoding: a category may contain an encoded slash.
// Unknown paths (including missing assets and API endpoints) must not get HTML.
const appPath = /^\/(?:add|settings|starred|(?:edit|view)\/\d+|tag\/[^/]+)\/?$/

createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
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
    const contents = await readFile(filePath)
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' })
    res.end(contents)
  } catch {
    res.writeHead(404).end('not found')
  }
}).listen(port, () => {
  console.log(`serving dist/ at http://localhost:${port}`)
})
