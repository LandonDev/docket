import type { Plugin, ViteDevServer } from 'vite'

/** What a module loads as it loads, once esbuild has taken its types off: `import … from 'x'`, `import 'x'`, `export … from 'x'`. */
export const staticImports = (code: string): string[] => [
  ...new Set([...code.matchAll(/^(?:import|export)\b(?:[^'";]*?\bfrom)?\s*["']([^"'\n]+)["']/gm)].map((m) => m[1]).filter((s) => /^[.@/]/.test(s)))
]

/**
 * Starts a module's own imports as soon as it is read. A test asks for the modules of a graph one at a time, each a
 * round trip between two processes that a busy computer makes wait its turn; the host's 1,200 took 34 s of which 6 were
 * work, and a test that boots a real server died in its 60 s hook. Read ahead, they are ready when they are asked for.
 */
export function importsAhead(): Plugin {
  let server: ViteDevServer | undefined
  return {
    name: 'imports-ahead',
    enforce: 'post',
    configureServer(s) {
      server = s
    },
    async transform(code, id, options) {
      if (!server || id.includes('/node_modules/') || !/\.tsx?$/.test(id)) return null
      for (const spec of staticImports(code))
        void this.resolve(spec, id)
          .then((to) => (to && !to.external && !to.id.includes('/node_modules/') ? server!.transformRequest(to.id, { ssr: options?.ssr }) : null))
          .catch(() => null) // the module that asks for it says what is wrong with it
      return null
    }
  }
}
