//
// index.html is the entry point. Vite follows it to src/main.ts, the stylesheet it
// imports, and the fonts and images they reference, and content-hashes each one into
// dist/assets/.
//
// TARANG_API_BASE (env var) sets the backend origin baked into the bundle, e.g.
//   TARANG_API_BASE=http://127.0.0.1:3000 pnpm dev
// Empty (the default) means same-origin: the right choice once this build is served
// from the same origin as Tarang itself.
//

import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { defineConfig } from 'vite'

const here = import.meta.dirname

// Saved query results are dropped when this changes, so a deploy never decodes
// a list with a schema it no longer has.
async function sourceVersion() {
  const digest = createHash('sha256').update(await readFile(join(here, 'pnpm-lock.yaml')))
  const entries = await readdir(join(here, 'src'), { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath ?? entry.path, entry.name)).sort()
  for (const file of files) digest.update(file.slice(here.length)).update(await readFile(file))
  return digest.digest('hex').slice(0, 8)
}

/**
 * The reader fonts are bundled from the stylesheet; their licences are served at
 * /fonts/reader/ (vendor/reader-fonts/README.md).
 * @returns {import('vite').Plugin}
 */
function readerFontLicences() {
  const source = join(here, 'vendor', 'reader-fonts')
  return {
    name: 'tarangcat:reader-font-licences',
    apply: 'build',
    async generateBundle() {
      for (const file of await readdir(source)) {
        if (extname(file) === '.woff2') continue
        this.emitFile({ type: 'asset', fileName: `fonts/reader/${file}`, source: await readFile(join(source, file)) })
      }
    }
  }
}

export default defineConfig(/** @returns {Promise<import('vite').UserConfig>} */ async () => ({
  envPrefix: ['VITE_', 'TARANG_'],
  define: {
    __TARANGCAT_BUILD__: JSON.stringify(await sourceVersion())
  },
  css: {
    preprocessorOptions: {
      scss: {
        // The vendored sheet is 2021-era Sass; its deprecation warnings are upstream's,
        // not ours, and we do not modify the file (VENDORED.md).
        silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'slash-div'],
        quietDeps: true
      }
    }
  },
  build: {
    target: ['safari15', 'chrome100', 'firefox100'],
    // Keep every image and font a file of its own, cached for good, rather than
    // inlining the small ones into the stylesheet or bundle.
    assetsInlineLimit: 0,
    // One entry chunk: nothing to preload.
    modulePreload: { polyfill: false }
  },
  plugins: [readerFontLicences()]
}))
