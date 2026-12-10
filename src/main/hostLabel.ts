import { execFile } from 'node:child_process'
import { hostname } from 'node:os'
import { shortHostName } from '@shared/hostNames'
import { afterLaunch, readLaunchFact, writeLaunchFact } from './server/launchFacts'

/**
 * What this computer calls itself to clients and peers, its one name (docs/agents/several-computers.md "One name per
 * computer"): the setting `host.name` he chose, else macOS's Computer Name ("Landon's MacBook Pro"), else the hostname
 * without the network's domain ("Mac.attlocal.net" → "Mac", src/shared/hostNames.ts). The hello, `/api/hello`,
 * peer.register, presence, notices and the hub all say it; every window, the box and the phone show it.
 */

/** The setting he writes from any window (`host.name.set`); absent means the default. */
export const HOST_NAME_KEY = 'host.name'
export const HOST_NAME_MAX = 64

/** The rule, kept pure for tests: his choice, else the system's name, else the short hostname. */
export function hostNameOf(input: { chosen: string | null; system: string | null; hostname: string }): string {
  return input.chosen?.trim() || input.system?.trim() || shortHostName(input.hostname)
}

let chosen: string | null = null
let system: string | null = null
const listeners = new Set<(name: string) => void>()

export function hostLabel(): string {
  return hostNameOf({ chosen, system, hostname: hostname() })
}

/** What the name falls back to when he chooses none: the Computer Name, else the short hostname. */
export function defaultHostLabel(): string {
  return hostNameOf({ chosen: null, system, hostname: hostname() })
}

/** His choice as stored, or null. */
export function chosenHostName(): string | null {
  return chosen
}

/** Hears the name move (his choice, or the Computer Name read at boot), to say it again to whoever keeps it. */
export function onHostLabel(listener: (name: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function changed(before: string): void {
  const now = hostLabel()
  if (now === before) return
  for (const listener of listeners) listener(now)
}

/** His choice, from the store at start and from `host.name.set`; blank or null clears it. */
export function setChosenHostName(name: string | null): void {
  const before = hostLabel()
  chosen = name?.trim() ? name.trim().slice(0, HOST_NAME_MAX) : null
  changed(before)
}

/** `scutil --get ComputerName` on a Mac; nothing elsewhere, or when it fails. */
export function readSystemName(platform: NodeJS.Platform = process.platform, run = scutil): Promise<string | null> {
  if (platform !== 'darwin') return Promise.resolve(null)
  return run().then(
    (out) => out.trim() || null,
    () => null
  )
}

const scutil = (): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 3_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })

/**
 * The Computer Name at start: the one the last launch read (launchFacts.ts) at once, then scutil's once the launch
 * has settled, so no child runs in its first second. Until either answers the hostname stands in.
 */
export async function loadSystemName(
  read: () => Promise<string | null> = () => readSystemName(),
  later: (fn: () => void) => void = afterLaunch
): Promise<void> {
  const kept = readLaunchFact<string>(SYSTEM_NAME_FACT, 1)
  if (kept) settle(kept)
  await new Promise<void>((done) => (kept ? later(done) : done()))
  const name = await read()
  settle(name)
  writeLaunchFact(SYSTEM_NAME_FACT, 1, name)
}

const SYSTEM_NAME_FACT = 'computer-name'

function settle(name: string | null): void {
  const before = hostLabel()
  system = name
  changed(before)
}

/** For tests. */
export function resetHostLabelForTests(state: { chosen?: string | null; system?: string | null } = {}): void {
  chosen = state.chosen ?? null
  system = state.system ?? null
  listeners.clear()
}
