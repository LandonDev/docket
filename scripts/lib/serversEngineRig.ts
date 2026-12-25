/**
 * The real Servers engine over throwaway SSH servers, for its tests and measurements (docs/agents/servers.md "The
 * engine"): a folder of its own, keys kept as the box keeps them but for the user who runs the test, and every call
 * judged as it will be.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { Server, ServerActor, ServersAnswer, ServersMethod, ServersParams, ServersState } from '../../src/shared/contract-servers'
import type { ServicePush } from '../../src/shared/servers/service'
import { ServersEngine, type EngineOptions } from '../../src/main/servers/engine/service'
import { boxProtection, openSecretStore } from '../../src/main/servers/keys/secretStore'
import type { TestSshd } from './testSshd'

export const HIM: ServerActor = { who: 'owner', via: 'window' }
export const thread = (sessionId: string): ServerActor => ({ who: 'agent', sessionId })

export interface EngineRig {
  dir: string
  engine: ServersEngine
  said: ServicePush[]
  state(): ServersState
  call<M extends ServersMethod>(method: M, params: ServersParams<M>, by?: ServerActor): Promise<ServersAnswer<M>>
  /** the call as a thread makes it: done, or waiting */
  ask<M extends ServersMethod>(method: M, params: ServersParams<M>, by: ServerActor): ReturnType<ServersEngine['call']>
  /** a row for a test server, signed in to with the key it made */
  add(name: string, sshd: Pick<TestSshd, 'port' | 'user' | 'userKey'>, patch?: ServersParams<'servers.save'>['patch']): Promise<Server>
  /** ends this service and starts another in the same folder */
  restart(options?: Partial<EngineOptions>): Promise<void>
  stop(): Promise<void>
}

export async function until<T>(what: () => T | undefined | null | false, ms = 20_000): Promise<T> {
  for (const from = Date.now(); ; ) {
    const got = what()
    if (got) return got
    if (Date.now() - from > ms) throw new Error(`it never came: ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

export function engineRig(options: Partial<EngineOptions> = {}): EngineRig {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'docket-servers-'))
  const said: ServicePush[] = []
  const keys = new Map<string, string>()
  const make = (more: Partial<EngineOptions> = {}): ServersEngine => {
    const e = new ServersEngine({ dir, build: 'test', secrets: (at) => openSecretStore({ ...at, protection: boxProtection(at.dir, userInfo().username) }), ...options, ...more })
    e.onPush((p) => said.push(p))
    return e
  }
  let engine = make()
  const rig: EngineRig = {
    dir,
    get engine() {
      return engine
    },
    said,
    state: () => engine.state(),
    call: async (method, params, by = HIM) => {
      const answer = await engine.call({ method, params, by })
      if ('waits' in answer) throw new Error(`it waits: ${answer.waits.exactly}`)
      return answer.done
    },
    ask: (method, params, by) => engine.call({ method, params, by } as never),
    add: async (name, sshd, patch = {}) => {
      const keyId = keys.get(sshd.userKey) ?? (await rig.call('servers.keys.import', { name: `key of ${name}`, privateKey: sshd.userKey })).id
      keys.set(sshd.userKey, keyId)
      return rig.call('servers.save', { patch: { name, host: '127.0.0.1', port: sshd.port, user: sshd.user, auth: { by: 'key', keyId }, ...patch } })
    },
    restart: async (more) => {
      await engine.stop()
      engine = make(more)
    },
    stop: async () => {
      await engine.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return rig
}
