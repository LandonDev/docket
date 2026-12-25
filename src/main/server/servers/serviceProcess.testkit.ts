import { buildSync } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { SERVICE_DIR_ENV, SERVICE_FLAG, SERVICE_SOCKET_ENV } from '@shared/servers/service'
import { plainNode } from '../../../../scripts/lib/plainNode'
import type { ServiceRuntime } from './link'
import { servicePlace } from './place'

/**
 * A Servers service in a process of its own, for tests: the fake behind the real door, started, killed and replaced as
 * the real one is. `code` stands for the file it runs, `protocol` for one too old.
 */
const SOURCE = `
import { FakeServers, sampleServers } from '@shared/servers/fake'
import { openDoor } from './src/main/servers/door'
const fake = new FakeServers({ state: sampleServers(), build: process.env.FAKE_BUILD, features: ['code:' + process.env.FAKE_CODE], ids: process.pid + '_', onEnd: () => process.exit(0) })
if (process.env.FAKE_PROTOCOL) { const w = fake.welcome.bind(fake); const p = Number(process.env.FAKE_PROTOCOL); fake.welcome = () => ({ ...w(), protocol: p, protocolMin: p }) }
process.on('SIGTERM', () => process.exit(0))
void openDoor(fake, process.env.${SERVICE_SOCKET_ENV}!)
setTimeout(() => process.exit(0), 120_000)
`
export function serviceProcesses(): {
  dir: string
  runtime(o?: { code?: string; carried?: string; protocol?: number }): ServiceRuntime & { launches(): number }
  pid(): number
  stop(): void
} {
  const root = mkdtempSync(join(tmpdir(), 'dks-'))
  const file = join(root, 'service.cjs')
  const repo = resolve(import.meta.dirname, '../../../..')
  buildSync({ stdin: { contents: SOURCE, resolveDir: repo, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: file, alias: { '@shared': join(repo, 'src/shared') }, logLevel: 'error' })
  const place = servicePlace({ platform: process.platform, headless: false, hisData: false, userData: root })
  const pidFile = join(root, 'pid')
  const pid = (): number => Number(readFileSync(pidFile, 'utf8'))
  const kill = (): boolean => {
    try {
      return process.kill(pid(), 'SIGKILL')
    } catch {
      return false
    }
  }
  return {
    dir: root,
    pid,
    runtime: (o = {}) => {
      let launches = 0
      const env = { ...process.env, [SERVICE_DIR_ENV]: place.dir, [SERVICE_SOCKET_ENV]: place.socket, FAKE_CODE: o.code ?? 'one', FAKE_BUILD: '1.0.1', ...(o.protocol ? { FAKE_PROTOCOL: String(o.protocol) } : {}) }
      return {
        place,
        carried: () => `code:${o.carried ?? o.code ?? 'one'}`,
        launch: () => {
          launches++
          // the folder is the launcher's to make, as launch.ts does
          mkdirSync(place.dir, { recursive: true, mode: 0o700 })
          const child = spawn(plainNode(), [file, SERVICE_FLAG], { detached: true, stdio: 'ignore', env })
          child.unref()
          writeFileSync(pidFile, String(child.pid))
        },
        kill,
        launches: () => launches
      }
    },
    stop: () => {
      kill()
      rmSync(root, { recursive: true, force: true })
    }
  }
}
