import { expect, it } from 'vitest'
import { importsAhead, staticImports } from './importsAhead'

it('names what a module loads as it loads, once each, and neither a package nor what it asks for later', () => {
  const code = [
    'import { a } from "./a";',
    "import b, { c } from '../b'",
    'import {\n  d,\n  e\n} from "@shared/d";',
    'import "./side";',
    'export { f } from "./f";',
    'export * from "./a";',
    'import { z } from "zod";',
    'const later = () => import("./later");',
    'export const g = "from \'./words\'";'
  ].join('\n')
  expect(staticImports(code)).toEqual(['./a', '../b', '@shared/d', './side', './f'])
})

it('asks the server for a module’s own imports in the mode it was read in, and lets one that fails be', async () => {
  const asked: [string, unknown][] = []
  const plugin = importsAhead() as unknown as { configureServer(s: unknown): void; transform(this: unknown, code: string, id: string, options?: { ssr?: boolean }): Promise<null> }
  plugin.configureServer({ transformRequest: async (id: string, options: unknown) => (asked.push([id, options]), id.endsWith('gone.ts') ? Promise.reject(new Error('no')) : null) })
  const context = { resolve: async (spec: string) => ({ id: spec.replace('./', '/src/'), external: false }) }
  expect(await plugin.transform.call(context, 'import "./a.ts"\nimport "./gone.ts"', '/src/top.ts', { ssr: true })).toBeNull()
  expect(await plugin.transform.call(context, 'import "./a.ts"', '/node_modules/x/index.ts', { ssr: true })).toBeNull()
  await new Promise((r) => setImmediate(r))
  expect(asked).toEqual([['/src/a.ts', { ssr: true }], ['/src/gone.ts', { ssr: true }]])
})
