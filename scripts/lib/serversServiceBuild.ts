import { build } from 'esbuild'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { asciiOnly } from './asciiOutput'

/**
 * The Servers service as one file (docs/agents/servers.md "The process"). Rollup would share its modules with index.js
 * in chunks/, so it has a build of its own: root on the box keeps this file alone, with no node_modules beside it, and
 * its hash says which code runs. Nothing of the version or of where it was built may stand in it, or every release
 * would look like a new service.
 */
export const SERVICE_ENTRY = 'src/main/serversServiceProcess.ts'
export const SERVICE_OUT = 'serversServiceProcess.js'
/** Electron, for the Keychain on a Mac and a PC, is asked for only where it runs; ssh2 does without the other. */
export const SERVICE_EXTERNAL = ['electron', 'cpu-features']

export async function bundleServersService(root = resolve('.')): Promise<{ code: string; inputs: string[] }> {
  const made = await build({
    absWorkingDir: root,
    entryPoints: [SERVICE_ENTRY],
    outfile: SERVICE_OUT,
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    minify: true,
    keepNames: true,
    charset: 'ascii',
    legalComments: 'none',
    logLevel: 'warning',
    alias: { '@shared': resolve(root, 'src/shared') },
    tsconfigRaw: '{}',
    external: SERVICE_EXTERNAL
  })
  const text = made.outputFiles[0].text
  return { code: asciiOnly(text)?.code ?? text, inputs: Object.keys(made.metafile.inputs).map((f) => resolve(root, f)) }
}

/** Puts it beside main's other entries, in a build and in `electron-vite dev`. */
export function serversService(): Plugin {
  let code = ''
  return {
    name: 'docket-servers-service',
    apply: 'build',
    async buildStart() {
      const made = await bundleServersService()
      code = made.code
      for (const file of made.inputs) this.addWatchFile(file)
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: SERVICE_OUT, source: code })
    }
  }
}
