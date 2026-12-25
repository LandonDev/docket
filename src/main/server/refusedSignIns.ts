import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * His own servers that refuse the sign-in Claude Code holds for them (docs/agents/add-ons.md "Workspace servers"). A
 * job's thread waits for the servers in its CLI's options before its first request, and one with a dead sign-in uses up
 * that wait each time: the CLI tries for 10 s to renew it. After three refusals in a row such a server is left out of
 * the options and joins once the first turn has begun (drivers/claude.ts). So every start still tries it, and none
 * waits for it.
 *
 * **Refused** is Claude Code's own word for a server, `needs-auth`, and no other: the server answered 401 or 403, or the
 * sign-in had run out and could not be renewed (a 400 at the refresh, one the CLI cannot read too). One that is slow, down
 * or answers with an error reads `pending` or `failed` and is never counted; nor does such a word end a row of refusals.
 * A sign-in host that itself answers 500 ends in `needs-auth` as well, and the CLI gives no reason with the word:
 * `APART_MS` is for that.
 *
 * What ends it: a good answer to any Claude thread, or a change of the server's entry or of its sign-in. No sign-in is
 * read or kept: of Claude Code's own file only the time this server's sign-in runs out, which every new one changes.
 */

const TIMES = 3
/** Two refusals this close are one: threads that start together, the 90 s in which the CLI repeats its last word without a try, a sign-in host that is away for minutes. */
const APART_MS = 10 * 60_000
const SETTING = 'threads.refusedSignIns'

type Servers = NonNullable<Options['mcpServers']>
/** `of`: which entry and sign-in was refused (`markOf`). */
interface Refused { times: number; at: number; of: string }
interface Kept { get(): string | null; set(value: string | null): void }

let kept: Kept | null = null
let refused = new Map<string, Refused>()

/** Set once at boot, over the settings table: the count outlives a restart. Null: nothing is counted. */
export function configureRefusedSignIns(store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void } | null): void {
  kept = store && { get: () => store.getSetting(SETTING), set: (value) => store.setSetting(SETTING, value) }
  try {
    refused = new Map(Object.entries(JSON.parse(kept?.get() ?? '{}') as Record<string, Refused>))
  } catch {
    refused = new Map()
  }
}
const keep = (): void => kept?.set(refused.size ? JSON.stringify(Object.fromEntries(refused)) : null)

/** The entry by a short digest, too short to give back a key in it, and when the sign-in for it runs out. */
function markOf(name: string, server: unknown, configDir: string): string {
  let until: unknown = null
  try {
    const { mcpOAuth } = JSON.parse(readFileSync(join(configDir, '.credentials.json'), 'utf8')) as { mcpOAuth?: Record<string, { serverName?: unknown; serverUrl?: unknown; expiresAt?: unknown }> }
    const url = (server as { url?: unknown }).url
    until = Object.values(mcpOAuth ?? {}).find((s) => s.serverName === name && s.serverUrl === url)?.expiresAt ?? null
  } catch {
    // none here: a Mac keeps them in its Keychain
  }
  return `${createHash('sha256').update(JSON.stringify(server)).digest('hex').slice(0, 8)}:${typeof until === 'number' ? until : 0}`
}

/** Whether its last word to a Claude thread was a refusal, the third in a row or later: the Servers page says so after a restart too. */
export const signInRefused = (name: string): boolean => (refused.get(name)?.times ?? 0) >= TIMES

/** It answered: whatever was counted is over. */
export function signInTaken(name: string): void {
  if (refused.delete(name)) keep()
}

/** Takes those that go on refusing out of the options, right before the CLI starts: they are handed over once it runs. */
export function takeRefused(options: Options, mine: readonly string[], configDir: string): Servers | null {
  const late: Servers = {}
  for (const name of mine) {
    const server = options.mcpServers?.[name]
    if (!server || !signInRefused(name)) continue
    if (refused.get(name)!.of === markOf(name, server, configDir)) late[name] = server
    else signInTaken(name)
  }
  if (!Object.keys(late).length) return null
  options.mcpServers = Object.fromEntries(Object.entries(options.mcpServers!).filter(([name]) => !Object.hasOwn(late, name)))
  return late
}

/** One CLI's words for the servers it was handed: each has its first settled word counted, once. */
export function countRefusals(servers: Servers, configDir: string, now = Date.now): (listed: unknown) => void {
  const settled = new Set<string>()
  return (listed) => {
    if (!kept || !Array.isArray(listed)) return
    for (const { name, status } of listed as { name: string; status: string }[]) {
      if (status === 'pending' || !Object.hasOwn(servers, name) || settled.has(name)) continue
      settled.add(name)
      if (status !== 'needs-auth') continue
      const of = markOf(name, servers[name], configDir)
      const was = refused.get(name)
      if (was?.of === of && now() - was.at < APART_MS) continue
      refused.set(name, { times: was?.of === of ? was.times + 1 : 1, at: now(), of })
      keep()
    }
  }
}
