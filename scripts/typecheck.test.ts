import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NATIVE } from './lib/tscSeed'
import { infoDirOf, projectsAsked, tscEnv, typecheckCommands } from './typecheck'

const TSC = `node_modules/${NATIVE}/bin/tsc`

describe('typecheck', () => {
  it('runs both tsc projects incremental, each with its own build info in the given dir, and both Swift checks', () => {
    const cmds = typecheckCommands('/g/temp-code-tsc')
    expect(cmds.filter((c) => c[1] === TSC).map((c) => [c[4], c[c.indexOf('--tsBuildInfoFile') + 1]])).toEqual([
      ['tsconfig.node.json', '/g/temp-code-tsc/node.tsbuildinfo'],
      ['tsconfig.web.json', '/g/temp-code-tsc/web.tsbuildinfo']
    ])
    for (const c of cmds.filter((c) => c[1] === TSC)) expect(c).toEqual(expect.arrayContaining(['--noEmit', '--incremental']))
    expect(cmds.map((c) => c.join(' '))).toEqual(expect.arrayContaining(['bun scripts/gen-swift-contract.ts --check', 'bun scripts/gen-swift-computer.ts --check']))
  })

  it('runs one project alone on the same build info, with no Swift check, when asked', () => {
    expect(typecheckCommands('/g/temp-code-tsc', ['web']).map((c) => c.join(' '))).toEqual(['bun node_modules/typescript-native/bin/tsc --noEmit -p tsconfig.web.json --composite false --incremental --tsBuildInfoFile /g/temp-code-tsc/web.tsbuildinfo'])
    expect(typecheckCommands('/g/temp-code-tsc', ['web', 'node']).map((c) => c[4])).toEqual(['tsconfig.node.json', 'tsconfig.web.json'])
  })

  it('reads the projects asked for from the command line, and refuses any other word', () => {
    expect(projectsAsked([])).toEqual([])
    expect(projectsAsked(['web'])).toEqual(['web'])
    expect(projectsAsked(['web', 'node'])).toEqual(['node', 'web'])
    expect(() => projectsAsked(['--watch'])).toThrow(/node or web/)
  })

  it('is what the single-project scripts run', () => {
    const scripts = (JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts['typecheck:node']).toBe('bun scripts/typecheck.ts node')
    expect(scripts['typecheck:web']).toBe('bun scripts/typecheck.ts web')
    expect(scripts.ready).toBe('bun scripts/ready.ts')
    expect(scripts['build:changed']).toBe('bun scripts/build-changed.ts')
  })

  it('keeps the build info in the checkout’s git dir, or under node_modules/.cache outside git', () => {
    expect(infoDirOf('/r/.git/worktrees/w', '/w')).toBe('/r/.git/worktrees/w/temp-code-tsc')
    expect(infoDirOf(null, '/w')).toBe('/w/node_modules/.cache/temp-code-tsc')
  })

  it('checks the same projects with 5.x where the native compiler is not installed yet', () => {
    expect(typecheckCommands('/g/temp-code-tsc', ['web'], 'typescript').map((c) => c.join(' '))).toEqual(['bunx tsc --noEmit -p tsconfig.web.json --composite false --incremental --tsBuildInfoFile /g/temp-code-tsc/web.tsbuildinfo'])
    expect(typecheckCommands('/g', [], 'typescript')).toHaveLength(4)
  })

  it("gives a 5.x tsc node's heap at the build's 8 GB, keeping other options and a heap already set", () => {
    expect(tscEnv({ PATH: '/bin' }).NODE_OPTIONS).toBe('--max-old-space-size=8192')
    expect(tscEnv({ NODE_OPTIONS: '--enable-source-maps' }).NODE_OPTIONS).toBe('--enable-source-maps --max-old-space-size=8192')
    expect(tscEnv({ NODE_OPTIONS: '--max-old-space-size=12000' }).NODE_OPTIONS).toBe('--max-old-space-size=12000')
    expect(tscEnv({ NODE_OPTIONS: '--max_old_space_size=6000' }).NODE_OPTIONS).toBe('--max_old_space_size=6000')
  })

  it('names the native compiler at one exact version, out of the shipped app, and 5.x for what reads its API', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> }
    expect(pkg.devDependencies[NATIVE]).toMatch(/^npm:typescript@7\.\d+\.\d+$/)
    expect(pkg.devDependencies.typescript).toMatch(/^\^5\./)
    expect(Object.keys(pkg.dependencies).filter((name) => name.startsWith('typescript') || name.startsWith('@typescript/'))).toEqual([])
  })

  it('has a build of the native compiler in bun.lock for every computer that checks: macOS arm64, Linux x64, Windows x64', () => {
    const lock = readFileSync(resolve(__dirname, '../bun.lock'), 'utf8')
    for (const platform of ['darwin-arm64', 'linux-x64', 'win32-x64']) expect(lock).toContain(`"@typescript/typescript-${platform}": ["@typescript/typescript-${platform}@7.`)
  })
})
