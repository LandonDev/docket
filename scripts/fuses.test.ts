import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The packaged app's fuses (electron-builder.yml, and the Windows config that extends it): no debugger opened from
 * outside the app. A thread's shell runs as the same user as the app; `--inspect`, SIGUSR1 or NODE_OPTIONS would give
 * it the main process, which holds the window's secret (docs/agents/remote-access.md "The local socket").
 */
const root = join(__dirname, '..')
const fusesOf = (file: string): Record<string, string> => {
  const text = readFileSync(join(root, file), 'utf8')
  const block = /^electronFuses:\n((?:[ \t]+\S.*\n)+)/m.exec(text)
  if (!block) return {}
  return Object.fromEntries([...block[1].matchAll(/^\s+(\w+):\s*(\S+)/gm)].map((m) => [m[1], m[2]]))
}

describe.each(['electron-builder.yml', 'build/electron-builder.win.yml'])('%s', (file) => {
  it('turns off running as Node, the inspector flags and signal, and NODE_OPTIONS', () => {
    expect(fusesOf(file)).toMatchObject({ runAsNode: 'false', enableNodeCliInspectArguments: 'false', enableNodeOptionsEnvironmentVariable: 'false' })
  })
})
