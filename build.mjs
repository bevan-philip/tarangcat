//
// Build: esbuild for the bundle, dart-sass for the stylesheet, content hashes on both
// and on the vendored images and fonts.
//
//   node build.mjs [--watch] [--dev]
//
// TARANG_API_BASE (env var) sets the backend origin baked into the bundle, e.g.
//   TARANG_API_BASE=http://127.0.0.1:3000 node build.mjs --dev
// Empty (the default) means same-origin — the right choice once this build is served
// from the same origin as Tarang itself.
//

import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

import esbuild from 'esbuild'
import * as sass from 'sass'

const here = dirname(fileURLToPath(import.meta.url))
const vendor = join(here, 'vendor', 'fraidycat')
const outDir = join(here, 'dist')
const assetsDir = join(outDir, 'assets')

const watch = process.argv.includes('--watch')
const dev = watch || process.argv.includes('--dev')
const apiBase = process.env.TARANG_API_BASE ?? ''

// main.ts imports the stylesheet so the dependency is visible in the source; dart-sass
// compiles it separately, so the bundler just needs it to disappear.
const stylesheetStub = {
  name: 'stylesheet-stub',
  setup(build) {
    build.onResolve({ filter: /\.s?css$/ }, (args) => ({ path: args.path, namespace: 'stylesheet-stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stylesheet-stub' }, () => ({ contents: '', loader: 'js' }))
  }
}

function hash(contents) {
  return createHash('sha256').update(contents).digest('hex').slice(0, 8).toUpperCase()
}

async function emit(name, contents) {
  const extension = extname(name)
  const stem = basename(name, extension)
  const filename = `${stem}-${hash(contents)}${extension}`
  await writeFile(join(assetsDir, filename), contents)
  return `/assets/${filename}`
}

//
// The vendored images, content-hashed and mapped by bare name, which is how the view
// refers to them (upstream got the same map from Parcel's glob imports).
//
async function emitImages() {
  const source = join(vendor, 'images')
  const manifest = { png: {}, svg: {}, webp: {} }
  await Promise.all((await readdir(source)).map(async (file) => {
    const extension = extname(file).slice(1)
    if (!(extension in manifest)) return
    manifest[extension][basename(file, extname(file))] = await emit(file, await readFile(join(source, file)))
  }))
  return manifest
}

//
// The fonts, content-hashed and mapped by the URL the stylesheet gives them: the vendored
// sheet uses ../fonts/*.woff2, the overrides /fonts/reader/*.woff2. The reader fonts'
// licences stay at /fonts/reader/.
//
async function emitFonts() {
  const sources = [[join(vendor, 'fonts'), '../fonts/'], [join(here, 'vendor', 'reader-fonts'), '/fonts/reader/']]
  const fonts = new Map()
  await mkdir(join(outDir, 'fonts', 'reader'), { recursive: true })
  await Promise.all(sources.map(async ([source, prefix]) => {
    for (const file of await readdir(source)) {
      if (extname(file) === '.woff2') fonts.set(prefix + file, await emit(file, await readFile(join(source, file))))
      else if (prefix === '/fonts/reader/') await cp(join(source, file), join(outDir, 'fonts', 'reader', file))
    }
  }))
  return fonts
}

async function buildStyles(fonts) {
  const result = sass.compile(join(here, 'src', 'styles', 'app.scss'), {
    style: dev ? 'expanded' : 'compressed',
    loadPaths: [join(here, 'src', 'styles')],
    // The vendored sheet is 2021-era Sass; its deprecation warnings are upstream's, not
    // ours, and we do not modify the file (VENDORED.md).
    silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'slash-div'],
    quietDeps: true
  })
  // Point every font at its hashed copy. A font the build doesn't know would 404.
  const css = result.css.replace(/url\((["']?)([^"')]+\.woff2)\1\)/g, (_, quote, url) => {
    const hashed = fonts.get(url)
    if (!hashed) throw new Error(`the stylesheet references ${url}, which is not a vendored font`)
    return `url(${quote}${hashed}${quote})`
  })
  return emit('app.css', css)
}

// Saved query results are dropped when this changes, so a deploy never decodes
// a list with a schema it no longer has.
async function sourceVersion() {
  const digest = createHash('sha256').update(await readFile(join(here, 'pnpm-lock.yaml')))
  const entries = await readdir(join(here, 'src'), { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath ?? entry.path, entry.name)).sort()
  for (const file of files) digest.update(file.slice(here.length)).update(await readFile(file))
  return digest.digest('hex').slice(0, 8)
}

async function buildScript(assetManifest) {
  const result = await esbuild.build({
    entryPoints: [join(here, 'src', 'main.ts')],
    bundle: true,
    format: 'esm',
    conditions: [dev ? 'development' : 'production'],
    target: ['safari15', 'chrome100', 'firefox100'],
    define: {
      __TARANGCAT_ASSETS__: JSON.stringify(assetManifest),
      __TARANG_API_BASE__: JSON.stringify(apiBase),
      __TARANGCAT_BUILD__: JSON.stringify(await sourceVersion()),
      'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production')
    },
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    write: false,
    logLevel: 'warning',
    nodePaths: [join(here, 'node_modules')],
    plugins: [stylesheetStub]
  })

  // With write:false and no outdir, esbuild returns a single <stdout> file.
  return emit('app.js', result.outputFiles[0].contents)
}

function indexHtml({ script, style, images, fonts }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>tarangcat</title>
  <meta name="description" content="Fraidycat's interface, fed from Tarang.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="color-scheme" content="light dark">

  <link rel="icon" type="image/png" sizes="32x32" href="${images.png['favicon-32']}">
  <link rel="icon" type="image/png" sizes="16x16" href="${images.png.favicon}">

  <link rel="stylesheet" href="${style}">
  <!-- The list's Latin text needs these. Without a preload they wait for the stylesheet. -->
  <link rel="preload" href="${fonts.get('../fonts/inria-400x.woff2')}" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="${fonts.get('../fonts/inria-700x.woff2')}" as="font" type="font/woff2" crossorigin>
</head>
<body>
  <div id="fraidy"></div>
  <script type="module" src="${script}"></script>
</body>
</html>
`
}

async function build() {
  await rm(outDir, { recursive: true, force: true })
  await mkdir(assetsDir, { recursive: true })

  const [images, fonts] = await Promise.all([emitImages(), emitFonts()])

  const [style, script] = await Promise.all([buildStyles(fonts), buildScript(images)])
  await writeFile(join(outDir, 'index.html'), indexHtml({ script, style, images, fonts }))

  console.log(`built ${script} and ${style}${apiBase ? ` (api: ${apiBase})` : ''}`)
}

await build()

if (watch) {
  const { watch: watchFiles } = await import('node:fs')
  const targets = [join(here, 'src'), join(vendor, 'css')]
  let queued = null
  for (const target of targets) {
    watchFiles(target, { recursive: true }, () => {
      clearTimeout(queued)
      queued = setTimeout(() => {
        build().catch((error) => console.error(error))
      }, 100)
    })
  }
  console.log('watching for changes')
}
