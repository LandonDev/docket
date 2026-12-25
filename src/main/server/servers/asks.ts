import type { RunsStarted, ServerRun, ServersState, ServerTerminal, ServerTransfer, ServerWait } from '@shared/contract-servers'
import { pieces } from '@shared/servers/oddText'
import { ACT_VERB, plainDetail, serversErrorOf, signInWords } from '@shared/servers/words'

/**
 * An agent's act that waits for his press, where he sees asks (docs/agents/servers.md "An act that waits"): the
 * thread's mark, its batch's board and the menu bar's masters by the thread's row (`agentAsks`), and one notice to his
 * phone and hub. Nothing here answers one: only `servers.waits.decide` does, with his proved press, so Away, which
 * allows a thread's other cards, never meets it.
 */
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
/** One line of a command or a path: no control character, no tag. */
const plain = (text: string, max: number): string => cut(text.replace(/[\p{Cc}\s<>]+/gu, ' ').trim(), max)
const named = (id: string, state: Pick<ServersState, 'servers'>): string => plain(state.servers.find((s) => s.id === id)?.name ?? 'a server', 60)
const on = (wait: ServerWait, state: Pick<ServersState, 'servers'>): string => {
  const names = wait.serverIds.map((id) => named(id, state))
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ')
}

/** The notice: "Run on web-1: systemctl restart nginx". The card in the thread shows it whole. */
export const askLine = (wait: ServerWait, state: Pick<ServersState, 'servers'>): string =>
  // these two name their server themselves
  `${ACT_VERB[wait.act]}${wait.act === 'owner' || wait.act === 'secret' ? '' : ` ${on(wait, state)}`}: ${plain(wordsOf(wait), 150)}`
/** Words a notice shows, at most (remote/notifier.ts). */
const NOTICE_CHARS = 200
/**
 * The wait a phone may answer from the notice alone: only one whose words the notice shows whole, as they are. A longer
 * one, one of several lines, one with a character that hides, and a password to type open the card.
 */
export const askOf = (a: Ask): string | undefined => {
  const { act, id, exactly } = a.wait
  return act !== 'secret' && a.line.length <= NOTICE_CHARS && a.line.endsWith(`: ${exactly}`) && !pieces(exactly).some((p) => p.odd) ? id : undefined
}
/**
 * A sign-in that a thread's act brought on and that waits for him, told where its asks are: his touch or his word is
 * given in the card (`servers.signIn.answer`), and nothing of it is kept.
 */
export function signInAsk(live: ServersState['live'][number], sessionId: string, state: Pick<ServersState, 'servers'>): Ask | null {
  if (!live.asks) return null
  const line = signInWords(live.asks, named(live.serverId, state))
  return { wait: { id: `${live.asks.id}:${sessionId}`.slice(0, 64), act: 'secret', serverIds: [live.serverId], exactly: line, sessionId, askedAt: live.since }, line }
}
/** What it asks, without a file's words. */
const wordsOf = (wait: ServerWait): string => (wait.act === 'write' ? wait.exactly.split('\n')[0] : wait.exactly)

/** How it ended, one line for the thread that asked. A server's own words in it are cut to one line. */
export function outcomeLine(push: { wait: ServerWait; allowed: boolean; error: string | null; result: unknown }, state: Pick<ServersState, 'servers'>): string {
  const { act } = push.wait
  const what = `"${plain(wordsOf(push.wait), 120)}"${push.wait.serverIds.length && act !== 'owner' && act !== 'secret' ? ` on ${on(push.wait, state)}` : ''} (${push.wait.id})`
  if (!push.allowed) return `The owner refused ${what}. Do not ask for the same again; go on without it.`
  if (push.error !== null) return `The owner allowed ${what}, and it did not run to its end: ${plain(plainDetail(serversErrorOf(push.error)?.words ?? push.error), 200)}.`
  if (act === 'secret') return `The owner typed what ${what} asked for. Go on; you never see it.`
  if (act === 'read') return `The owner allowed ${what}. Make the same call again now: the read runs for the next 10 minutes.`
  const each = push.result as RunsStarted | null
  if (act === 'run' && each?.set) return `The owner allowed ${what}. It started as ${plain(each.set, 64)}: server_run_read has what is there. ${WOKEN}`
  const r = (push.result ?? {}) as { id?: unknown; state?: unknown; exit?: unknown }
  const id = typeof r.id === 'string' ? ` as ${plain(r.id, 64)}` : ''
  if (act === 'run') return `The owner allowed ${what}. ${r.state === 'running' ? `It runs${id}. ${WOKEN}` : `It ended${id}${typeof r.exit === 'number' ? ` with exit code ${r.exit}` : ''}.${typeof r.id === 'string' ? ` Its output: server_run_read ${plain(r.id, 64)}.` : ''}`}`
  return `The owner allowed ${what}. It is done${id}.`
}

/** Said where a thread need not ask again and again. */
export const WOKEN = 'You will be woken when it ends.'

const runEnd = (r: ServerRun): string => (r.state === 'stopped' ? `was stopped${r.error ? `: ${plain(r.error, 160).replace(/\.$/, '')}` : ''}` : r.exit !== null ? `exit code ${r.exit}` : r.signal ? `ended by ${plain(r.signal, 20)}` : `failed: ${plain(r.error ?? 'no reason given', 160)}`)
const COPY_END: Record<string, string> = { done: 'is done', failed: 'failed', stopped: 'was stopped', clash: 'waits: a name is taken there. Answer it with server_transfer' }

/** What a thread stopped waiting for is over: one line that wakes it, and no word of the server's own output. */
export function endedLine(push: { runs: readonly ServerRun[]; transfer: ServerTransfer | null }, state: Pick<ServersState, 'servers'>): string {
  const { runs, transfer: t } = push
  if (t) return `Your copy ${t.id} ${COPY_END[t.state] ?? t.state}${t.state === 'clash' ? `: ${plain(t.clashes.join(', '), 200)}` : ''}${t.error ? ` (${plain(plainDetail(t.error), 200)})` : ''}.`
  const first = runs[0]
  if (runs.length === 1 && !first.set) return `Your command "${plain(first.command, 120)}" on ${named(first.serverId, state)} ended: ${runEnd(first)}. Its output: server_run_read ${first.id}.`
  const bad = runs.filter((r) => r.exit !== 0)
  const list = bad.slice(0, 8).map((r) => `${named(r.serverId, state)} (${runEnd(r)})`).join(', ')
  return `Your command "${plain(first.command, 120)}" ended on all ${runs.length} servers: ${bad.length ? `${runs.length - bad.length} with exit code 0, not on ${list}${bad.length > 8 ? ` and ${bad.length - 8} more` : ''}` : 'exit code 0 on each'}. Their output: server_run_read ${first.set}.`
}

/** He took a thread's terminal over and gives it back. */
export const handedLine = (t: Pick<ServerTerminal, 'id' | 'title' | 'serverId'>, state: Pick<ServersState, 'servers'>): string =>
  `The owner handed the terminal "${plain(t.title, 80)}" on ${plain(state.servers.find((s) => s.id === t.serverId)?.name ?? 'a server', 60)} (${t.id}) back to you. Read its screen before you type: he typed there.`

export interface Ask {
  wait: ServerWait
  line: string
}

/** The acts of this computer's own threads that wait. */
export class ServerAsks {
  private open = new Map<string, Ask>()
  private first = true

  constructor(private readonly deps: { raise(sessionId: string, line: string, ask?: string): void; mark(sessionIds: string[]): void }) {}

  /** The whole list as it stands. What waited before this Docket started was told by the last one: it marks, and rings nothing. */
  set(list: readonly Ask[]): void {
    const next = new Map(list.map((a) => [a.wait.id, a]))
    const fresh = this.first ? [] : list.filter((a) => !this.open.has(a.wait.id))
    this.first = false
    const moved = [...list.filter((a) => !this.open.has(a.wait.id)), ...[...this.open.values()].filter((a) => !next.has(a.wait.id))]
    this.open = next
    if (moved.length) this.deps.mark([...new Set(moved.map((a) => a.wait.sessionId))])
    for (const a of fresh) this.deps.raise(a.wait.sessionId, a.line, askOf(a))
  }
  /** Whether a root thread has one that waits (`SessionMeta.agentAsks`). A wait carries its root's id; asking the registry for it here would ask for the row this answers. */
  asks(rootId: string): boolean {
    for (const a of this.open.values()) if (a.wait.sessionId === rootId) return true
    return false
  }
}
