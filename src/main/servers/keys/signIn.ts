import { BaseAgent, createAgent, type AnyAuthMethod, type AuthenticationType, type AuthHandlerMiddleware, type ParsedKey } from 'ssh2'
import type { Server } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { SecretStore, ServiceCtx } from '../parts'
import { KeyTextError, openKey } from './material'
import { markUsed } from './rows'

/**
 * How the service signs in to a server: its key, then the computer's SSH agent where one runs, then its password
 * (docs/agents/servers.md "2. Keys"). The engine hands `loginSteps` to ssh2 as its `authHandler`; each secret is read
 * only when its turn comes, so a password typed for one sign-in is not spent by a server that took the key.
 */
export interface Login {
  authHandler: AuthHandlerMiddleware
  /** after `ready` */
  done(): void
  /** ssh2's error as ours when it is about the login, else null: the network's and the host key's are the caller's */
  failure(err: unknown): ServersError | null
}

/** Keys that needed a passphrase, open in memory as an SSH agent holds them: opening one takes hundreds of milliseconds each time. */
const opened = new WeakMap<SecretStore, Map<string, ParsedKey>>()
export const forgetOpened = (secrets: SecretStore, keyId: string): void => void opened.get(secrets)?.delete(keyId)

/** A key the service holds, ready to sign. */
export function openStoredKey(svc: Pick<ServiceCtx, 'secrets' | 'state'>, keyId: string): ParsedKey {
  const had = opened.get(svc.secrets)?.get(keyId)
  if (had) return had
  const name = svc.state().keys.find((k) => k.id === keyId)?.name ?? 'The key'
  const text = svc.secrets.get(`key:${keyId}`)
  if (!text) throw new ServersError('not-found', { what: 'such key' })
  const phrase = svc.secrets.get(`passphrase:${keyId}`)
  try {
    const key = openKey(text, phrase)
    if (phrase) opened.set(svc.secrets, (opened.get(svc.secrets) ?? new Map<string, ParsedKey>()).set(keyId, key))
    return key
  } catch (err) {
    if (err instanceof KeyTextError && (err.fault === 'locked' || err.fault === 'wrong-passphrase')) throw new ServersError('key-locked', { what: name })
    throw new ServersError('failed', { what: name, detail: 'its text cannot be read' })
  } finally {
    text.fill(0)
    phrase?.fill(0)
  }
}

/** Where the computer's own agent listens. The box's service user has none. */
export const agentPath = (): string | null => process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : null)
/** A server ends a sign-in after six tries by default; an agent full of keys must leave room for the password. */
const AGENT_KEYS = 3

class FirstKeys extends BaseAgent {
  constructor(
    private readonly from: BaseAgent,
    private readonly keys: ParsedKey[]
  ) {
    super()
  }
  getIdentities(cb: (err?: Error | null, keys?: ParsedKey[]) => void): void {
    cb(null, this.keys)
  }
  sign(...args: unknown[]): void {
    ;(this.from.sign as (...a: unknown[]) => void)(...args)
  }
}
/** The agent with its first keys, or null: one that is gone or empty is no error, only no way in. */
const agentAt = (path: string): Promise<BaseAgent | null> =>
  new Promise((resolve) => {
    const late = setTimeout(() => resolve(null), 3000)
    const done = (agent: BaseAgent | null): void => (clearTimeout(late), resolve(agent))
    try {
      const agent = createAgent(path)
      agent.getIdentities((err, keys) => done(err || !keys?.length ? null : new FirstKeys(agent, (keys as ParsedKey[]).slice(0, AGENT_KEYS))))
    } catch {
      done(null)
    }
  })

/**
 * The ways in to `server`, in order. `without`: leave this key out, the agent's copy of it too, to learn whether
 * another way works before it goes.
 */
export function loginSteps(svc: ServiceCtx, server: Server, o: { without?: string; agent?: string | null } = {}): Login {
  const username = server.user
  const gone = o.without ? svc.state().keys.find((k) => k.id === o.without)?.publicKey.split(' ')[1] : undefined
  let blocked: ServersError | null = null
  let password: Buffer | null | undefined
  const guarded = <T>(fn: () => T): T | null => {
    try {
      return fn()
    } catch (err) {
      if (!(err instanceof ServersError)) throw err
      blocked ??= err
      return null
    }
  }
  const typed = (): Buffer | null => (password === undefined ? (password = guarded(() => svc.secrets.get(`server:${server.id}`))) : password)
  const steps: { by: 'key' | 'agent' | 'password'; needs: AuthenticationType; auth(): AnyAuthMethod | null | Promise<AnyAuthMethod | null> }[] = []

  const keyId = server.auth.by === 'key' && server.auth.keyId !== o.without ? server.auth.keyId : null
  if (keyId)
    steps.push({
      by: 'key',
      needs: 'publickey',
      auth: () => {
        const key = guarded(() => openStoredKey(svc, keyId))
        return key && { type: 'publickey', username, key }
      }
    })
  const path = o.agent === undefined ? agentPath() : o.agent
  if (path)
    steps.push({
      by: 'agent',
      needs: 'publickey',
      auth: async () => {
        const agent = await agentAt(path)
        if (!agent) return null
        if (!gone) return { type: 'agent', username, agent }
        const keys = await new Promise<ParsedKey[]>((resolve) => agent.getIdentities((_, list) => resolve((list as ParsedKey[]) ?? [])))
        const left = keys.filter((k) => k.getPublicSSH().toString('base64') !== gone)
        return left.length ? { type: 'agent', username, agent: new FirstKeys(agent, left) } : null
      }
    })
  steps.push(
    { by: 'password', needs: 'password', auth: () => (typed() ? { type: 'password', username, password: typed() as unknown as string } : null) },
    {
      // the same password, for a server that asks for it as a question
      by: 'password',
      needs: 'keyboard-interactive',
      auth: () =>
        typed() && {
          type: 'keyboard-interactive',
          username,
          prompt: (_name, _words, _lang, prompts, finish) => {
            const answer = asked || prompts.length !== 1 || prompts[0].echo ? [] : [typed()!.toString('utf8')]
            asked = true
            finish(answer)
          }
        }
    }
  )
  let asked = false
  let at = 0
  let tried = false
  let last: 'key' | 'agent' | 'password' | null = null
  const wipe = (): void => {
    password?.fill(0)
    password = null
  }
  const next = async (left: AuthenticationType[] | null, send: (auth: AnyAuthMethod | AuthenticationType) => void): Promise<void> => {
    while (at < steps.length) {
      const step = steps[at++]
      // before the first try the server has not said what it takes; a question is asked only where it says so
      if (left ? !left.includes(step.needs) : step.needs === 'keyboard-interactive') continue
      const auth = await step.auth()
      if (!auth) continue
      tried = true
      last = step.by
      return send(auth)
    }
    send(false as unknown as AuthenticationType)
  }
  return {
    authHandler: (left, _partial, send) => void next(left, send).catch(() => send(false as unknown as AuthenticationType)),
    done: () => {
      wipe()
      if (last === 'key' && keyId) markUsed(svc, keyId)
    },
    failure: (err) => {
      const e = err as { level?: string; message?: string }
      if (e?.level !== 'client-authentication' && !/too many authentication failures/i.test(e?.message ?? '')) return null
      wipe()
      return blocked ?? new ServersError(tried ? 'wrong-login' : 'no-login', { on: server.name })
    }
  }
}

/** One key and nothing else: the proof that it opens the server by itself. */
export function onlyKey(server: Server, key: ParsedKey): Login {
  let sent = false
  return {
    authHandler: (_left, _partial, send) => {
      if (sent) return send(false as unknown as AuthenticationType)
      sent = true
      send({ type: 'publickey', username: server.user, key })
    },
    done: () => {},
    failure: (err) => ((err as { level?: string })?.level === 'client-authentication' ? new ServersError('wrong-login', { on: server.name }) : null)
  }
}
