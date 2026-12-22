import { mkdtemp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = join(import.meta.dirname, '..')

/**
 * Compiles source modules for Node and imports them, sharing one copy of what they
 * have in common. Returns them by file name, and a function that removes the output.
 */
export async function compile(...sources) {
  // Under the project, so the output imports the same Effect runtime as the tests.
  const directory = await mkdtemp(join(root, '.tarangcat-test-'))
  const remove = () => rm(directory, { recursive: true, force: true })
  try {
    // A server build leaves the packages external and the API base unset (same-origin).
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      build: {
        ssr: true,
        outDir: directory,
        rolldownOptions: {
          input: Object.fromEntries(sources.map(source => [basename(source, '.ts'), join(root, 'src', source)])),
          output: { entryFileNames: '[name].mjs' }
        }
      }
    })
    const modules = {}
    for (const source of sources) {
      const name = basename(source, '.ts')
      modules[name] = await import(pathToFileURL(join(directory, `${name}.mjs`)).href)
    }
    return { modules, remove }
  } catch (error) {
    await remove()
    throw error
  }
}
