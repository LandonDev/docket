import type { ChildProcessWithoutNullStreams, spawn as nodeSpawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { spawnLowered } from './childPriority'
import { harnessEnv, resolveBinary } from './drivers/binaries'

/**
 * The host's Codex CLI renews its own sign-in
 * (docs/agents/provider-traffic.md "A refused Codex sign-in renews itself").
 *
 * OpenAI may refuse an access token days before its own expiry (a change of
 * plan did, 2026-12-11: 401 `token_expired`). For the account the CLI is
 * signed in to, the CLI owns the grant's rotation, so Docket never presents
 * its refresh token (two refreshers on one rotating token family get the
 * grant revoked). But only a Codex turn made the CLI renew, and with the
 * account reading expired and full no turn would start: it could never
 * recover by itself.
 *
 * So aliax-core asks (`Hooks.renewLive`, wired in src/main/aliax.ts) and this
 * runs the CLI's own renewal with no model request: a short-lived
 * `codex app-server` on the person's own Codex home, `initialize`, then
 * `account/read {refreshToken: true}`, which rewrites auth.json. The child is
 * lowered like any tool, bounded by a timer, and ended as soon as it has
 * answered. Core spaces the asks (one in flight and one per ten minutes an
 * account) and reads the live file again; a renewal that changed nothing
 * leaves the account expired, as before.
 */

export const CODEX_RENEW_TIMEOUT_MS = 30_000
const CLIENT_INFO = { name: 'temp-code', title: 'temp-code', version: '0.1.0' }

export interface CodexRenewDeps {
  /** The Codex binary on this host; null when it has none. */
  binary?: () => Promise<string | null>
  env?: () => Promise<NodeJS.ProcessEnv>
  spawn?: typeof nodeSpawn
  timeoutMs?: number
  log?: (line: string) => void
}

interface Frame {
  id?: number
  result?: unknown
  error?: { message?: string } | null
}

/**
 * Ask the host's Codex CLI to renew its sign-in. True when `account/read`
 * answered with an account (the CLI ran its refresh); false when there is no
 * CLI, it is not signed in, it refused, or it did not answer in time. Never
 * throws, never logs a token or an account.
 */
export async function renewCodexSignIn(deps: CodexRenewDeps = {}): Promise<boolean> {
  const log = deps.log ?? ((line: string) => console.log(`[accounts] ${line}`))
  const bin = await (deps.binary ?? (() => resolveBinary('codex')))().catch(() => null)
  if (!bin) {
    log('codex: no CLI on this host to renew the sign-in')
    return false
  }
  // The person's own Codex home, never a thread's: the sign-in to renew is the one the CLI itself holds.
  const env = await (deps.env ?? harnessEnv)()
  const spawn = deps.spawn ?? spawnLowered('tool')
  return new Promise<boolean>((resolve) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(bin, ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }) as ChildProcessWithoutNullStreams
    } catch (e) {
      log(`codex: the CLI did not start to renew the sign-in: ${(e as Error).message}`)
      resolve(false)
      return
    }
    let done = false
    const finish = (ok: boolean, why: string): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      log(`codex: ${ok ? 'the CLI renewed its sign-in' : `the CLI did not renew its sign-in (${why})`}`)
      child.stdin.on('error', () => {})
      child.kill()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false, 'no answer in time'), deps.timeoutMs ?? CODEX_RENEW_TIMEOUT_MS)
    timer.unref?.()
    const send = (frame: Record<string, unknown>): void => {
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
      } catch {
        finish(false, 'its pipe closed')
      }
    }
    // An unread pipe stalls a chatty child; its words are not kept.
    child.stderr.resume()
    child.stdin.on('error', () => finish(false, 'its pipe closed'))
    createInterface({ input: child.stdout }).on('line', (line) => {
      let frame: Frame
      try {
        frame = JSON.parse(line) as Frame
      } catch {
        return
      }
      if (frame.id === 1) {
        if (frame.error) return finish(false, 'initialize refused')
        send({ method: 'initialized' })
        send({ id: 2, method: 'account/read', params: { refreshToken: true } })
      } else if (frame.id === 2) {
        // The answer carries the account; only whether there is one is read. A CLI with no sign-in answers with none
        // and no error (seen on 0.170.0): nothing was renewed.
        if (frame.error) return finish(false, 'the refresh was refused')
        const account = (frame.result as { account?: unknown } | null | undefined)?.account
        finish(account !== null && account !== undefined, 'it is not signed in')
      }
    })
    child.on('error', () => finish(false, 'it did not start'))
    child.on('exit', () => finish(false, 'it exited first'))
    send({ id: 1, method: 'initialize', params: { clientInfo: CLIENT_INFO } })
  })
}
