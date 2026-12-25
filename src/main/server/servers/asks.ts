import type { ServerAct, ServersState, ServerTerminal, ServerWait } from '@shared/contract-servers'
import { plainDetail, serversErrorOf } from '@shared/servers/words'

/**
 * An agent's act that waits for his press, where he sees asks (docs/agents/servers.md "An act that waits"): the
 * thread's mark, its batch's board and the menu bar's masters by the thread's row (`agentAsks`), and one notice to his
 * phone and hub. Nothing here answers one: only `servers.waits.decide` does, with his proved press, so Away, which
 * allows a thread's other cards, never meets it.
 */
const VERB: Record<ServerAct, string> = { look: 'Look at', run: 'Run on', type: 'Type on', read: 'Read from', write: 'Change files on', transfer: 'Copy with', key: 'Install a key on', link: 'Link', web: 'Open a web app on' }

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
/** One line of a command or a path: no control character, no tag. */
const plain = (text: string, max: number): string => cut(text.replace(/[\p{Cc}\s<>]+/gu, ' ').trim(), max)
const on = (wait: ServerWait, state: Pick<ServersState, 'servers'>): string => {
  const names = wait.serverIds.map((id) => plain(state.servers.find((s) => s.id === id)?.name ?? 'a server', 60))
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ')
}

/** The notice: "Run on web-1: systemctl restart nginx". The card in the thread shows it whole. */
export const askLine = (wait: ServerWait, state: Pick<ServersState, 'servers'>): string => `${VERB[wait.act]} ${on(wait, state)}: ${plain(wait.exactly, 150)}`

/** How it ended, one line for the thread that asked. A server's own words in it are cut to one line. */
export function outcomeLine(push: { wait: ServerWait; allowed: boolean; error: string | null; result: unknown }, state: Pick<ServersState, 'servers'>): string {
  const what = `"${plain(push.wait.exactly, 120)}" on ${on(push.wait, state)} (${push.wait.id})`
  if (!push.allowed) return `The owner refused ${what}. Do not ask for the same again; go on without it.`
  if (push.error !== null) return `The owner allowed ${what}, and it did not run to its end: ${plain(plainDetail(serversErrorOf(push.error)?.words ?? push.error), 200)}.`
  const r = (push.result ?? {}) as { id?: unknown; state?: unknown; exit?: unknown }
  const id = typeof r.id === 'string' ? ` as ${plain(r.id, 64)}` : ''
  if (push.wait.act === 'run') return `The owner allowed ${what}. ${r.state === 'running' ? `It runs${id}.` : `It ended${id}${typeof r.exit === 'number' ? ` with exit code ${r.exit}` : ''}.`}`
  return `The owner allowed ${what}. It is done${id}.`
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

  constructor(private readonly deps: { raise(sessionId: string, line: string): void; mark(sessionIds: string[]): void }) {}

  /** The whole list as it stands. What waited before this Docket started was told by the last one: it marks, and rings nothing. */
  set(list: readonly Ask[]): void {
    const next = new Map(list.map((a) => [a.wait.id, a]))
    const fresh = this.first ? [] : list.filter((a) => !this.open.has(a.wait.id))
    this.first = false
    const moved = [...list.filter((a) => !this.open.has(a.wait.id)), ...[...this.open.values()].filter((a) => !next.has(a.wait.id))]
    this.open = next
    if (moved.length) this.deps.mark([...new Set(moved.map((a) => a.wait.sessionId))])
    for (const a of fresh) this.deps.raise(a.wait.sessionId, a.line)
  }
  /** Whether a root thread has one that waits (`SessionMeta.agentAsks`). A wait carries its root's id; asking the registry for it here would ask for the row this answers. */
  asks(rootId: string): boolean {
    for (const a of this.open.values()) if (a.wait.sessionId === rootId) return true
    return false
  }
}
