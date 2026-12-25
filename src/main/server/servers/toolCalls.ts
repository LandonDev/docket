import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import {
  PairAliasSchema,
  SERVERS_EDIT_MAX_BYTES,
  type RunOutput,
  type Server,
  type ServerGroup,
  type ServerKey,
  type ServerPort,
  type ServerRun,
  type ServersAnswer,
  type ServersMethod,
  type ServersParams,
  type ServersState,
  type ServerTerminal,
  type ServerTransfer,
  type ServerWait,
  type ServerWeb,
  type TerminalText,
  type TransferPlace
} from '@shared/contract-servers'
import { accessOf, placesOfKey } from '@shared/servers/rules'
import type { ServiceAnswer } from '@shared/servers/service'
import { bytesOf, textOf, type FileText } from '@shared/servers/text'
import { seatOf } from '@shared/servers/web'
import { ServersError } from '@shared/servers/words'
import { WOKEN } from './asks'
import { SERVERS_GUIDE, type ServerToolArgs, type ServerToolName } from './toolShapes'
import { ends, fileLine, fileText, oneLine, plainOutput, runWord, size, untrusted } from './toolText'

/**
 * What a thread's server tools do (docs/agents/servers.md "10. Agent tools"). Every step is a call of the contract, made
 * as the thread by `ServersHost.agent` and judged by the service: nothing here decides what is allowed. An act that waits
 * for the owner ends the call with its id; the answer comes to the thread as a line that wakes it.
 */
export interface ToolDeps {
  /** this computer, as a copy's end names it */
  env: string
  agent<M extends ServersMethod>(sessionId: string, method: M, params: ServersParams<M>): Promise<ServiceAnswer<M>>
  /** he is told that a thread's terminal wants him */
  raise(sessionId: string, line: string): void
}
export interface ToolCaller {
  id: string
  cwd: string
}
export interface ToolAnswer {
  text: string
  isError?: boolean
}

/** One answer's words of all servers together, and of one. */
const ANSWER_MOST = 24_000
const ONE_MOST = 16_000
const LIST_MOST = 300
const RUN_WAIT_S = 30
const COPY_WAIT_S = 20
const TERMINAL_WAIT_S = 3
/** A terminal that prints nothing for this long has said what it had to. */
const QUIET_MS = 500
const LOOK_MS = 150
/** past the end: an output asked for from here waits for the next byte */
const END = Number.MAX_SAFE_INTEGER

/** The act waits for him: thrown through whatever step it stopped. */
class Waits extends Error {
  constructor(readonly wait: ServerWait) {
    super(wait.id)
  }
}
const no = (text: string): never => {
  throw new ServersError('bad-request', {}, text)
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const names = (rows: readonly { name: string }[], most = 30): string => (rows.length ? `${rows.slice(0, most).map((r) => r.name).join(', ')}${rows.length > most ? ` and ${rows.length - most} more` : ''}` : 'none')

function pick<T extends { id: string; name: string }>(rows: readonly T[], what: string, said: string | undefined): T {
  if (!said) return no(`Say which ${what}.`)
  const byId = rows.find((r) => r.id === said)
  if (byId) return byId
  const same = rows.filter((r) => r.name === said)
  const like = same.length ? same : rows.filter((r) => r.name.toLowerCase() === said.toLowerCase())
  if (like.length === 1) return like[0]
  return no(like.length ? `${like.length} ${what}s are named ${said}: say its id, ${like.map((r) => r.id).join(' or ')}.` : `There is no ${what} ${oneLine(said, 80)}. There is: ${names(rows)}.`)
}

/** A prompt for a secret, on the line the cursor stands on. */
const SECRET_PROMPT = /(pass(word|phrase|code)|\bPIN\b|verification code|one-time)[^\n]*:\s*$/i
const cursorLine = (t: Pick<TerminalText, 'text' | 'cursor' | 'rows'>): string => {
  const lines = t.text.split('\n')
  return lines[Math.max(0, lines.length - t.rows) + t.cursor.y] ?? ''
}
export const asksSecret = (t: Pick<TerminalText, 'text' | 'cursor' | 'rows'>): boolean => SECRET_PROMPT.test(cursorLine(t))

const KEYS: Record<string, string> = { enter: '\r', tab: '\t', esc: '\u001b', up: '\u001b[A', down: '\u001b[B', right: '\u001b[C', left: '\u001b[D', backspace: '\u007f', space: ' ', home: '\u001b[H', end: '\u001b[F', pageup: '\u001b[5~', pagedown: '\u001b[6~', delete: '\u001b[3~' }
export function keyCodes(keys: readonly string[]): string {
  return keys
    .map((k) => {
      const key = k.toLowerCase()
      const ctrl = /^ctrl[+-]([a-z\\\]])$/.exec(key)
      return KEYS[key] ?? (ctrl ? String.fromCharCode(ctrl[1].charCodeAt(0) & 31) : no(`There is no key ${oneLine(k, 20)}. Keys: ${Object.keys(KEYS).join(', ')}, ctrl+c and its like.`))
    })
    .join('')
}

/** `sudo` that found no one to ask. */
const SUDO_ASKS = /^sudo: .*(password is required|terminal is required|no tty present)/m

export class ServerToolCalls {
  /** threads that have read the guide */
  private readonly guided = new Set<string>()
  /** how a file that was read ends its lines, by its version: a whole new text is saved the same way */
  private readonly readings = new Map<string, Pick<FileText, 'ends' | 'mark'>>()
  /** terminals he was asked to type a secret into, until the prompt is gone */
  private readonly asked = new Set<string>()

  constructor(private readonly deps: ToolDeps) {}

  /** One call of a thread; `args` hold to the tool's shape (tools.ts). */
  async call<N extends ServerToolName>(by: ToolCaller, name: N, args: ServerToolArgs<N>): Promise<ToolAnswer> {
    if (name !== 'server_list' && !this.guided.has(by.id)) {
      this.guided.add(by.id)
      return { text: `Nothing ran yet. Read this once, then make the call again.\n\n${SERVERS_GUIDE}` }
    }
    try {
      return { text: await (this.does[name] as (by: ToolCaller, args: ServerToolArgs<N>) => Promise<string>)(by, args) }
    } catch (err) {
      if (err instanceof Waits) return { text: waiting(err.wait) }
      if (err instanceof ServersError) return { text: refusal(err), isError: true }
      throw err
    }
  }

  private readonly does: { [N in ServerToolName]: (by: ToolCaller, args: ServerToolArgs<N>) => Promise<string> } = {
    server_list: (by, a) => this.list(by, a),
    server_run: (by, a) => this.run(by, a),
    server_run_read: (by, a) => this.more(by, a),
    server_terminal: (by, a) => this.terminal(by, a),
    server_files: (by, a) => this.files(by, a),
    server_transfer: (by, a) => this.transfer(by, a),
    server_setup: (by, a) => this.setup(by, a),
    server_key: (by, a) => this.key(by, a),
    server_link: (by, a) => this.link(by, a),
    server_web: (by, a) => this.web(by, a)
  }

  /** The call's answer, or `Waits` when it is his to allow. */
  private async ask<M extends ServersMethod>(by: ToolCaller, method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> {
    const answer = await this.deps.agent(by.id, method, params)
    if ('waits' in answer) throw new Waits(answer.waits)
    return answer.done
  }
  /** The same where the rest goes on without it: what it waits on, else null. */
  private async tryAsk<M extends ServersMethod>(by: ToolCaller, method: M, params: ServersParams<M>): Promise<string | null> {
    const answer = await this.deps.agent(by.id, method, params)
    return 'waits' in answer ? waiting(answer.waits) : null
  }
  private state(by: ToolCaller): Promise<ServersState> {
    return this.ask(by, 'servers.state', {})
  }

  // ── the list ────────────────────────────────────────────────────────────

  private async list(by: ToolCaller, { query, guide }: ServerToolArgs<'server_list'>): Promise<string> {
    const first = guide || !this.guided.has(by.id)
    this.guided.add(by.id)
    const s = await this.state(by)
    const q = query?.toLowerCase()
    const groupOf = (x: Server): ServerGroup | undefined => s.groups.find((g) => g.id === x.groupId)
    const found = s.servers.filter((x) => !q || [x.name, x.host, x.user, groupOf(x)?.name].some((w) => w?.toLowerCase().includes(q)))
    const whole = found.length <= 5
    const line = (x: Server): string => {
      const live = s.live.find((l) => l.serverId === x.id)
      const host = s.hostKeys.find((k) => k.serverId === x.id)
      const access = accessOf(x, s.groups)
      const key = x.auth.by === 'key' ? x.auth.keyId : null
      const says = [
        `${x.name}: ${x.user}@${x.host}${x.port === 22 ? '' : `:${x.port}`}`,
        access === 'free' ? 'runs freely' : 'Ask',
        live?.state === 'failed' ? `failed: ${oneLine(live.error?.words ?? '')}` : live?.state === 'ready' ? `connected${live.latencyMs === null ? '' : `, ${live.latencyMs} ms`}` : 'not connected',
        ...(host?.changed ? [`identity changed, now ${host.changed.fingerprint}`] : []),
        ...(x.via ? [`through ${s.servers.find((v) => v.id === x.via)?.name ?? 'another server'}`] : [])
      ]
      if (whole)
        says.push(
          key ? `key "${s.keys.find((k) => k.id === key)?.name ?? '?'}"` : x.auth.by === 'password' ? (x.hasPassword ? 'password kept' : 'no password or key yet') : 'signs in by OpenSSH',
          ...s.pairs.filter((p) => p.fromId === x.id).map((p) => `\`ssh ${p.alias}\` there signs in to ${s.servers.find((y) => y.id === p.toId)?.name ?? 'a server you may not use'}${p.state === 'ready' ? '' : ', but does not work now'}`),
          ...(x.facts?.os ? [`says it is "${oneLine(x.facts.os, 80)}"`] : []),
          x.id
        )
      return says.join('; ')
    }
    const parts = [...s.groups, null].flatMap((g) => {
      const rows = found.filter((x) => (groupOf(x)?.id ?? null) === (g?.id ?? null))
      return rows.length ? [`${g ? g.name : s.groups.length ? 'In no group' : 'Servers'}:\n${rows.map((x) => `- ${line(x)}`).join('\n')}`] : []
    })
    const nameOf = (id: string): string => s.servers.find((x) => x.id === id)?.name ?? '?'
    const mine = [
      ...s.waits.map((w) => `- ${w.id} waits for the owner: ${oneLine(w.exactly, 120)}`),
      ...s.runs.filter((r) => r.endedAt === null && !r.waitId).map((r) => `- ${r.id} on ${nameOf(r.serverId)}, ${runWord(r)}: ${oneLine(r.command, 120)}`),
      ...s.terminals.filter((t) => t.state === 'open').map((t) => `- ${t.id} on ${nameOf(t.serverId)}: a terminal, "${oneLine(t.title, 80)}"${t.driver?.who === 'owner' ? ', the owner types there now' : ''}`),
      ...s.transfers.filter((t) => t.endedAt === null).map((t) => `- ${t.id}: a copy, ${t.state}`),
      ...s.web.filter((w) => w.open).map((w) => `- ${this.webWord(w, s)}`)
    ]
    return [
      ...(first ? [SERVERS_GUIDE] : []),
      parts.join('\n') || (q ? `No server matches ${oneLine(query!, 80)}.` : 'There is no server yet. server_setup adds one.'),
      ...(mine.length ? [`Yours now:\n${mine.join('\n')}`] : [])
    ].join('\n\n')
  }

  // ── commands ────────────────────────────────────────────────────────────

  private async run(by: ToolCaller, a: ServerToolArgs<'server_run'>): Promise<string> {
    const s = await this.state(by)
    const rows = [...new Map(a.on.flatMap((said) => serversOf(s, said)).map((x) => [x.id, x])).values()]
    const more = { command: a.command, ...(a.folder ? { folder: a.folder } : {}), ...(a.limit ? { timeoutMs: a.limit * 1000 } : {}) }
    const until = Date.now() + (a.wait ?? RUN_WAIT_S) * 1000
    if (rows.length === 1) return this.follow(by, [await this.ask(by, 'servers.run', { serverId: rows[0].id, ...more, ...lentTo(s, a.lend) })], s, until)
    if (a.lend) return no('A key is lent to a command on one server: run it on one.')
    // one call for each computer that reaches some of them: each has a service of its own
    const from = Map.groupBy(rows, (x) => x.reachFrom)
    const started: ServerRun[] = []
    const waits: string[] = []
    for (const part of from.values()) {
      const answer = await this.deps.agent(by.id, 'servers.run.each', { serverIds: part.map((x) => x.id), ...more, ...(a.atOnce ? { atOnce: a.atOnce } : {}) })
      if ('waits' in answer) waits.push(`On ${names(part)}: ${waiting(answer.waits)}`)
      else started.push(...answer.done.runs)
    }
    return [...(started.length ? [await this.follow(by, started, s, until)] : []), ...waits].join('\n\n')
  }

  /** Waits for commands to end, and says how each stands; those that go on wake the thread. */
  private async follow(by: ToolCaller, runs: readonly ServerRun[], s: ServersState, until: number, only?: 'out' | 'err'): Promise<string> {
    let left = runs.map((r) => r.id)
    const now = new Map(runs.map((r) => [r.id, r]))
    const look = async (id: string, waitMs?: number): Promise<void> => void now.set(id, (await this.ask(by, 'servers.run.output', { runId: id, after: END, ...(waitMs ? { waitMs } : { tell: true }) })).run)
    for (;;) {
      left = left.filter((id) => now.get(id)!.endedAt === null)
      const ms = until - Date.now()
      if (!left.length || ms <= 0) break
      // it answers at the next byte too, so a command that prints is not asked again at once; one that has not begun answers at once
      await Promise.all(left.slice(0, 20).map((id) => look(id, Math.min(ms, 5_000))))
      if (left.some((id) => now.get(id)!.endedAt === null)) await sleep(Math.min(200, Math.max(0, until - Date.now())))
    }
    // asked to wake it: one that has ended meanwhile says so in this answer
    for (const id of left) if (now.get(id)!.endedAt === null) await look(id)
    return this.tellRuns(by, [...now.values()], s, only)
  }

  private async tellRuns(by: ToolCaller, runs: readonly ServerRun[], s: ServersState, only?: 'out' | 'err'): Promise<string> {
    const on = (r: ServerRun): string => s.servers.find((x) => x.id === r.serverId)?.name ?? 'a server'
    const most = Math.min(ONE_MOST, Math.max(400, Math.floor(ANSWER_MOST / runs.length)))
    const shown = await Promise.all(runs.map(async (r) => ({ r, name: on(r), out: r.bytes || r.endedAt === null ? await this.output(by, r, most, only) : '' })))
    const strange = shown.filter((x) => x.r.lends?.length && x.out.includes('Host key verification failed'))
    // read anew: Docket may have met that server only now, to lend its key
    const known = strange.length ? await this.state(by) : s
    // servers that answered the same are told once
    const same = Map.groupBy(shown, (x) => `${x.r.state} ${x.r.exit} ${x.r.error} ${x.out.replaceAll(x.r.id, '')}`)
    const blocks = [...same.values()].map((group) => {
      const { r, out } = group[0]
      const who = group.map((x) => x.name).join(', ')
      return `${who}: ${runWord(r)}${group.length === 1 ? `, ${r.id}` : ''}${out ? `\n${untrusted(who, out)}` : r.endedAt === null ? '' : ', no output'}`
    })
    const open = runs.filter((r) => r.endedAt === null)
    const set = runs[0]?.set
    const ok = runs.filter((r) => r.exit === 0).length
    return [
      ...(runs.length > 1 ? [`${runs.length} servers: ${ok} with exit code 0, ${runs.length - ok - open.length} not, ${open.length} not ended.${set ? ` ${set}` : ''}`] : []),
      ...blocks,
      ...(open.length ? [open.some((r) => r.tell) ? `${set ?? open[0].id} goes on. ${WOKEN} Do other work or end your turn.` : `${set ?? open[0].id} goes on.`] : []),
      ...strange.map((x) => identities(known, x.name, x.r.lends!)),
      ...(shown.some((x) => SUDO_ASKS.test(x.out)) ? ['sudo wants a password there, which only the owner types: run it in server_terminal.'] : [])
    ].join('\n\n')
  }

  /** A command's output, whole where it fits, else its start and its end with where the middle is. */
  private async output(by: ToolCaller, r: ServerRun, most: number, only?: 'out' | 'err', from = 0): Promise<string> {
    const piece = (after: number): Promise<RunOutput> => this.ask(by, 'servers.run.output', { runId: r.id, after, ...(only ? { only } : {}) })
    const start = await piece(from)
    const lost = start.dropped ? `[the first ${size(from + start.dropped)} are gone: Docket keeps the last 4 MB]\n` : ''
    const all = start.next >= start.run.bytes
    const cut = ends(start.text, most)
    if (all && !cut) return lost + plainOutput(start.text)
    const begins = from + start.dropped
    const head = cut?.head ?? start.text
    const last = all ? start : await piece(Math.max(begins, start.run.bytes - most * 4))
    const tail = ends(last.text, most)?.tail ?? last.text
    // bytes are counted over both outputs: with one of them alone the middle is asked for by its start
    const next = begins + Buffer.byteLength(head)
    const middle = Math.max(0, last.next - Buffer.byteLength(tail) - next)
    const call = JSON.stringify({ id: r.id, from: next, ...(only ? { only } : {}) })
    return `${lost}${plainOutput(head).replace(/\n$/, '')}\n[${size(middle)} left out: server_run_read ${call}]\n${plainOutput(tail.replace(/^\ufffd+/, ''))}`
  }

  private async more(by: ToolCaller, a: ServerToolArgs<'server_run_read'>): Promise<string> {
    const s = await this.state(by)
    if (/^wait_/.test(a.id)) return s.waits.some((w) => w.id === a.id) ? 'It still waits for the owner. You are woken when they decide.' : 'It was decided: the line that woke you says how. Make the call again if you need its answer.'
    const set = s.runs.filter((r) => r.set === a.id)
    const only = a.on ? pick(s.servers, 'server', a.on) : null
    const runs = set.length ? set.filter((r) => !only || r.serverId === only.id) : s.runs.filter((r) => r.id === a.id)
    if (!runs.length) return no(`There is no command ${oneLine(a.id, 64)} of yours here now.`)
    if (a.stop) {
      // those that wait for their turn first, so none begins while the others end
      for (const r of [...runs].sort((x, y) => Number(x.state === 'running') - Number(y.state === 'running'))) if (r.endedAt === null) await this.ask(by, 'servers.run.stop', { runId: r.id })
      return this.follow(by, runs, s, Date.now() + 6_000, a.only)
    }
    if (a.from !== undefined && runs.length === 1) {
      const [r] = runs
      return `${runWord(r)}, ${size(r.bytes)} in all\n${untrusted(s.servers.find((x) => x.id === r.serverId)?.name ?? 'a server', await this.output(by, r, ONE_MOST, a.only, a.from))}`
    }
    return a.wait ? this.follow(by, runs, s, Date.now() + a.wait * 1000, a.only) : this.tellRuns(by, runs, s, a.only)
  }

  // ── terminals ───────────────────────────────────────────────────────────

  private async terminal(by: ToolCaller, a: ServerToolArgs<'server_terminal'>): Promise<string> {
    const s = await this.state(by)
    const waitMs = (a.wait ?? TERMINAL_WAIT_S) * 1000
    if (a.do === 'open') {
      const server = pick(s.servers, 'server', a.server)
      // no wider than a pane beside the chat can draw in letters he can read: a window that watches never sets the size
      const t = await this.ask(by, 'servers.terminal.open', { serverId: server.id, cols: 80, rows: 32, ...(a.title ? { title: a.title } : {}), ...lentTo(s, a.lend) })
      const said = await this.screen(by, t, server.name, waitMs, a.lines)
      if (!a.text && !a.keys?.length) return `${t.id} is open; the owner can watch it.\n${said}`
      return `${t.id} is open; the owner can watch it.\n${await this.typeIn(by, t, server.name, a, waitMs)}`
    }
    const t = s.terminals.find((x) => x.id === a.id) ?? no(`There is no terminal ${oneLine(a.id ?? '', 64)} of yours. Open: ${s.terminals.filter((x) => x.state === 'open').map((x) => x.id).join(', ') || 'none'}.`)
    const on = s.servers.find((x) => x.id === t.serverId)?.name ?? 'a server'
    if (a.do === 'close') return await this.ask(by, 'servers.terminal.close', { terminalId: t.id }), this.asked.delete(t.id), `${t.id} is closed.`
    if (a.do === 'read') return this.screen(by, t, on, a.wait ? waitMs : 0, a.lines)
    return this.typeIn(by, t, on, a, waitMs)
  }

  private async typeIn(by: ToolCaller, t: ServerTerminal, on: string, a: ServerToolArgs<'server_terminal'>, waitMs: number): Promise<string> {
    const text = `${(a.text ?? '').replace(/\r?\n/g, '\r')}${keyCodes(a.keys ?? [])}`
    if (!text) return no('Say what to type: text, keys or both.')
    if (t.driver?.who === 'owner') return no('The owner has taken this terminal over and types there. You are told when they hand it back.')
    const before = await this.ask(by, 'servers.terminal.text', { terminalId: t.id })
    // a key that gives the prompt up is no password
    if (asksSecret(before) && !/^[\u0003\u0004]+$/.test(text)) return this.wantsHim(by, t, on)
    await this.ask(by, 'servers.terminal.type', { terminalId: t.id, text })
    return this.screen(by, t, on, waitMs, a.lines, before.seq)
  }

  /** What stands on the screen, once it has gone quiet; a prompt for a secret is his. */
  private async screen(by: ToolCaller, t: ServerTerminal, on: string, waitMs: number, lines = 0, was = 0): Promise<string> {
    const until = Date.now() + waitMs
    let seen = await this.ask(by, 'servers.terminal.text', { terminalId: t.id })
    for (let since = Date.now(); Date.now() < until; ) {
      await sleep(LOOK_MS)
      const next = await this.ask(by, 'servers.terminal.text', { terminalId: t.id })
      if (next.seq !== seen.seq) since = Date.now()
      seen = next
      if (seen.seq > was && (Date.now() - since >= QUIET_MS || asksSecret(seen))) break
    }
    if (lines) seen = await this.ask(by, 'servers.terminal.text', { terminalId: t.id, lines })
    const text = plainOutput(seen.text).trimEnd()
    const shown = text ? untrusted(on, text.length > ONE_MOST ? `…${text.slice(-ONE_MOST)}` : text) : 'Its screen is empty.'
    if (asksSecret(seen)) return `${shown}\n\n${await this.wantsHim(by, t, on)}`
    this.asked.delete(t.id)
    const row = (await this.state(by)).terminals.find((x) => x.id === t.id)
    return row?.state === 'open' ? shown : `${shown}\n\nThis terminal has ended${row?.ended?.why ? `: ${oneLine(row.ended.why)}` : ''}.`
  }
  private async wantsHim(by: ToolCaller, t: ServerTerminal, on: string): Promise<string> {
    if (!this.asked.has(t.id)) {
      this.asked.add(t.id)
      this.deps.raise(by.id, `${on} asks for a password in the terminal "${oneLine(t.title, 80)}": take it over, type it and hand it back`)
    }
    return 'It asks for a password, which only the owner types. They have been asked to take the terminal over; you are woken when they hand it back. Do other work or end your turn; ctrl+c gives the prompt up.'
  }

  // ── files ───────────────────────────────────────────────────────────────

  private async files(by: ToolCaller, a: ServerToolArgs<'server_files'>): Promise<string> {
    const s = await this.state(by)
    const server = pick(s.servers, 'server', a.server)
    const at = { serverId: server.id }
    const need = <T>(v: T | undefined, what: string): T => v ?? no(`${a.do} needs \`${what}\`.`)
    const change = async (c: ServersParams<'servers.files.change'>['change'], done: string): Promise<string> => (await this.ask(by, 'servers.files.change', { ...at, change: c }), `${done} on ${server.name}.`)
    switch (a.do) {
      case 'list': {
        const l = await this.ask(by, 'servers.files.list', { ...at, folder: a.at })
        const rows = [...l.files].sort((x, y) => Number(y.kind === 'folder') - Number(x.kind === 'folder') || (x.name < y.name ? -1 : 1))
        const more = rows.length > LIST_MOST || l.more ? `\n[${rows.length > LIST_MOST ? `${rows.length - LIST_MOST} more` : 'more'} left out: use find, or a deeper folder]` : ''
        return `${rows.length} in this folder\n${untrusted(server.name, `${oneLine(l.folder, 4096)}\n${rows.slice(0, LIST_MOST).map((f) => fileLine(f)).join('\n')}${more}`)}`
      }
      case 'find': {
        const f = await this.ask(by, 'servers.files.find', { ...at, folder: a.at, name: need(a.name, 'name'), limit: 200 })
        return f.files.length ? `${f.files.length}${f.more ? ' or more' : ''} found\n${untrusted(server.name, f.files.map((x) => fileLine(x, x.file)).join('\n'))}` : `Nothing under it has that in its name${f.more ? ', as far as the search got' : ''}.`
      }
      case 'info': {
        const [f, room] = await Promise.all([this.ask(by, 'servers.files.stat', { ...at, file: a.at }), this.ask(by, 'servers.files.space', { ...at, folder: a.at }).catch(() => null)])
        return `${untrusted(server.name, fileLine(f.entry, f.file))}${room?.freeBytes != null ? `\n${size(room.freeBytes)} free on its disk${room.totalBytes ? ` of ${size(room.totalBytes)}` : ''}` : ''}`
      }
      case 'read': {
        const f = await this.open(by, server, a.at)
        const lines = f.text.split('\n')
        const from = (a.from ?? 1) - 1
        let to = from
        for (let n = 0; to < lines.length && to - from < (a.lines ?? Infinity) && (to === from || n + lines[to].length < ONE_MOST); to++) n += lines[to].length + 1
        const part = lines.slice(from, to).join('\n')
        const left = lines.length - to
        return `version ${f.version}; ${size(f.size)}, lines ${from + 1} to ${to} of ${lines.length}${left > 0 ? `; read on with from ${to + 1}` : ''}\n${untrusted(server.name, fileText(part.length > ONE_MOST * 2 ? `${part.slice(0, ONE_MOST * 2)}…` : part))}`
      }
      case 'write': {
        const text = need(a.text, 'text')
        const w = await this.save(by, server, a.at, text, a.version ?? null, (a.version && this.readings.get(a.version)) || { ends: '\n', mark: false })
        return `${a.version ? 'Saved' : 'Made'} ${a.at} on ${server.name}, ${size(w.size)}; version ${w.version}.`
      }
      case 'edit': {
        const [old, next] = [need(a.old, 'old'), need(a.new, 'new')]
        if (!old || old === next) return no('`old` is what to replace, and `new` is something else.')
        const f = await this.open(by, server, a.at)
        const times = f.text.split(old).length - 1
        if (!times) return no(`${a.at} does not have \`old\` as given. Read it again.`)
        if (times > 1 && !a.all) return no(`\`old\` is there ${times} times: give more of the lines around it, or \`all\`.`)
        const w = await this.save(by, server, a.at, f.text.split(old).join(next), f.version, f)
        return `Changed ${times === 1 ? 'one place' : `${times} places`} in ${a.at} on ${server.name}; version ${w.version}.`
      }
      case 'folder':
        return change({ op: 'folder', at: a.at }, `Made ${a.at}`)
      case 'move':
        return change({ op: 'move', from: a.at, to: need(a.to, 'to') }, `Moved ${a.at} to ${a.to}`)
      case 'link':
        return change({ op: 'link', at: a.at, to: need(a.to, 'to') }, `${a.at} points to ${a.to}`)
      case 'delete':
        return change({ op: 'delete', at: [a.at], all: a.all ?? false }, `Deleted ${a.at}`)
      case 'mode':
        return change({ op: 'mode', at: a.at, mode: parseInt(need(a.mode, 'mode'), 8), all: a.all ?? false }, `${a.at} is ${a.mode}`)
      case 'owner': {
        const [owner, group] = need(a.owner, 'owner').split(':')
        return change({ op: 'owner', at: a.at, ...(owner ? { owner } : {}), ...(group ? { group } : {}), all: a.all ?? false }, `${a.at} is ${a.owner}'s`)
      }
    }
  }

  /** A text file, whole and of one version. */
  private async open(by: ToolCaller, server: Server, file: string): Promise<FileText & { version: string; size: number }> {
    const at = { serverId: server.id, file }
    const first = await this.ask(by, 'servers.files.read', at)
    const parts = [Buffer.from(first.data, 'base64')]
    for (let have = parts[0].length; have < first.size; ) {
      const next = await this.ask(by, 'servers.files.read', { ...at, offset: have })
      const bytes = Buffer.from(next.data, 'base64')
      if (!bytes.length || next.version !== first.version) throw new ServersError('changed-since', { what: file, on: server.name })
      parts.push(bytes)
      have += bytes.length
    }
    const text = textOf(Buffer.concat(parts)) ?? no(`${file} is no text (${size(first.size)}). server_transfer copies it.`)
    this.readings.set(first.version, { ends: text.ends, mark: text.mark })
    if (this.readings.size > 500) this.readings.delete(this.readings.keys().next().value!)
    return { ...text, version: first.version, size: first.size }
  }
  private async save(by: ToolCaller, server: Server, file: string, text: string, base: string | null, was: Pick<FileText, 'ends' | 'mark'>): Promise<ServersAnswer<'servers.files.write'>> {
    const bytes = Buffer.from(bytesOf(text, was))
    if (bytes.length > SERVERS_EDIT_MAX_BYTES) return no(`That is ${size(bytes.length)}; a file is written here up to 8 MB. server_transfer copies larger ones.`)
    const w = await this.ask(by, 'servers.files.write', { serverId: server.id, file, data: bytes.toString('base64'), base })
    this.readings.set(w.version, was)
    return w
  }

  // ── copies ──────────────────────────────────────────────────────────────

  private place(by: ToolCaller, s: ServersState, said: string): TransferPlace {
    if (said.startsWith('here:')) {
      const file = said.slice(5).replace(/^~(?=\/|$)/, homedir())
      return { at: 'computer', env: this.deps.env, file: isAbsolute(file) ? file : resolve(by.cwd, file) }
    }
    // the longest name that fits: a name may hold a colon
    const server = s.servers.filter((x) => said.startsWith(`${x.name}:`) || said.startsWith(`${x.id}:`)).sort((x, y) => y.name.length - x.name.length)[0]
    if (!server) return no(`${oneLine(said, 200)} names no place: <server>:<path>, or here:<path>. Servers: ${names(s.servers)}.`)
    return { at: 'server', serverId: server.id, file: said.slice((said.startsWith(`${server.name}:`) ? server.name : server.id).length + 1) || '~/' }
  }

  private async transfer(by: ToolCaller, a: ServerToolArgs<'server_transfer'>): Promise<string> {
    const s = await this.state(by)
    if (a.do === 'start') {
      if (!a.from || !a.to) return no('A copy needs `from` and `to`.')
      const t = await this.ask(by, 'servers.transfers.start', { from: a.from.map((x) => this.place(by, s, x)), to: this.place(by, s, a.to), ...(a.clash ? { clash: a.clash } : {}) })
      return this.followCopy(by, t, (a.wait ?? COPY_WAIT_S) * 1000)
    }
    const t = a.id ? (s.transfers.find((x) => x.id === a.id) ?? no(`There is no copy ${oneLine(a.id, 64)} of yours here now.`)) : null
    if (a.do === 'status') return t ? this.followCopy(by, t, (a.wait ?? 0) * 1000) : s.transfers.map(copyWord).join('\n') || 'You have no copy here.'
    if (!t) return no(`Say which copy: ${s.transfers.map((x) => x.id).join(', ') || 'there is none'}.`)
    if (a.do === 'answer' && !a.clash) return no('Say what to do with the names that are taken: `clash` is replace, skip or both.')
    const next = await this.ask(by, 'servers.transfers.act', { id: t.id, act: a.do, ...(a.do === 'answer' ? { clash: a.clash } : {}) })
    return a.do === 'answer' || a.do === 'resume' ? this.followCopy(by, next!, (a.wait ?? COPY_WAIT_S) * 1000) : copyWord(next!)
  }
  private async followCopy(by: ToolCaller, t: ServerTransfer, waitMs: number): Promise<string> {
    const goes = (x: ServerTransfer): boolean => x.state === 'running' || x.state === 'queued' || x.state === 'waiting'
    const until = Date.now() + waitMs
    let now = t
    while (goes(now) && Date.now() < until) {
      await sleep(250)
      now = (await this.state(by)).transfers.find((x) => x.id === t.id) ?? now
    }
    if (goes(now)) now = (await this.ask(by, 'servers.transfers.act', { id: t.id, act: 'tell' })) ?? now
    return `${copyWord(now)}${goes(now) ? ` ${WOKEN} Do other work or end your turn.` : ''}`
  }

  // ── the list, set up ────────────────────────────────────────────────────

  private async setup(by: ToolCaller, a: ServerToolArgs<'server_setup'>): Promise<string> {
    const s = await this.state(by)
    const server = (): Server => pick(s.servers, 'server', a.server)
    switch (a.do) {
      case 'add':
      case 'change': {
        const before = a.do === 'change' ? server() : null
        const patch: ServersParams<'servers.save'>['patch'] = {
          ...(a.name ? { name: a.name } : {}),
          ...(a.host ? { host: a.host } : {}),
          ...(a.port ? { port: a.port } : {}),
          ...(a.user ? { user: a.user } : {}),
          ...(a.key ? { auth: { by: 'key' as const, keyId: pick(s.keys, 'key', a.key).id } } : {}),
          ...(a.through ? { via: pick(s.servers, 'server', a.through).id } : {}),
          ...(a.startIn ? { startIn: a.startIn } : {}),
          ...(a.fromHere === undefined ? {} : { reachFrom: a.fromHere ? this.deps.env : null })
        }
        if (!before && (!a.host || !a.user)) return no('A new server needs `host` and `user`.')
        const twin = before ? null : s.servers.find((x) => x.host === a.host && x.port === (a.port ?? 22) && x.user === a.user)
        if (twin) return no(`${twin.name} is that server already.`)
        const row = Object.keys(patch).length ? await this.ask(by, 'servers.save', { ...(before ? { id: before.id } : {}), patch }) : before!
        // a group of its own step: one where agents may do more waits for him, and the server is there meanwhile
        const group = a.group ? await this.tryAsk(by, 'servers.save', { id: row.id, patch: { groupId: await this.groupFor(by, s, a.group) } }) : null
        const said = `${before ? 'Changed' : 'Added'} ${row.name} (${row.user}@${row.host}:${row.port}, ${row.id}).${group ? ` Its group: ${group}` : ''}`
        if (before || row.auth.by === 'password') return before ? said : `${said} It has no way in yet: give it a \`key\`, or ask for its password with do "password".`
        return `${said}\n${await this.test(by, row)}`
      }
      case 'test':
        return this.test(by, server())
      case 'group': {
        if (!a.group) return no('Say which group.')
        if (a.server) {
          const x = server()
          const waits = await this.tryAsk(by, 'servers.save', { id: x.id, patch: { groupId: await this.groupFor(by, s, a.group) } })
          return waits ?? `${x.name} is in ${a.group}.`
        }
        const id = await this.groupFor(by, s, a.group)
        if (a.name) await this.ask(by, 'servers.group.save', { id, name: a.name })
        return `The group ${a.name ?? a.group} is there.`
      }
      case 'access': {
        if (!a.access) return no('Say the access: off, ask or free.')
        const of = a.server ? { at: 'server' as const, id: server().id } : { at: 'group' as const, id: pick(s.groups, 'group', a.group).id }
        await this.ask(by, 'servers.access.set', { of, access: a.access })
        return `Done: agents ${a.access === 'off' ? 'may not use it' : a.access === 'ask' ? 'wait for the owner there' : 'run freely there'}.`
      }
      case 'password': {
        const x = server()
        if (x.auth.by !== 'password') await this.ask(by, 'servers.save', { id: x.id, patch: { auth: { by: 'password' } } })
        await this.ask(by, 'servers.secret.ask', { of: { at: 'server', id: x.id } })
        return no('It was not asked.')
      }
      case 'trust': {
        const x = server()
        const k = s.hostKeys.find((h) => h.serverId === x.id)
        if (!k?.changed) return no(`${x.name} shows the identity Docket knows.`)
        await this.ask(by, 'servers.hostKey.accept', { serverId: x.id, fingerprint: k.changed.fingerprint })
        return `${x.name}'s new identity is trusted.`
      }
      case 'remove': {
        if (a.server) await this.ask(by, 'servers.remove', { id: server().id })
        else await this.ask(by, 'servers.group.remove', { id: pick(s.groups, 'group', a.group).id })
        return 'Removed.'
      }
    }
  }
  /** A group by its name, made where there is none. */
  private async groupFor(by: ToolCaller, s: ServersState, said: string): Promise<string> {
    const there = s.groups.find((g) => g.id === said || g.name.toLowerCase() === said.toLowerCase())
    return there?.id ?? (await this.ask(by, 'servers.group.save', { name: said })).id
  }
  private async test(by: ToolCaller, x: Server): Promise<string> {
    const t = await this.ask(by, 'servers.test', { id: x.id })
    const key = t.hostKey ? ` Its identity: ${t.hostKey.trusted.fingerprint}.` : ''
    if (t.ok) return `${x.name} answers${t.latencyMs === null ? '' : ` in ${t.latencyMs} ms`}${t.facts?.os ? ` and says it is "${oneLine(t.facts.os, 80)}"` : ''}.${key}`
    const next: Record<string, string> = {
      'no-login': ' Give it a `key`, or ask for its password with do "password".',
      'wrong-login': ' The server does not know this key or password yet.',
      'host-key-changed': ` It shows ${t.hostKey?.changed?.fingerprint ?? 'another key'} now. Tell the owner; do "trust" asks them to accept it.`
    }
    return `${x.name} does not answer: ${oneLine(t.error?.words ?? 'no reason given')}${next[t.error?.code ?? ''] ?? ''}`
  }

  // ── keys and links ──────────────────────────────────────────────────────

  private async key(by: ToolCaller, a: ServerToolArgs<'server_key'>): Promise<string> {
    const s = await this.state(by)
    const key = (): ServerKey => pick(s.keys, 'key', a.key)
    const on = (id: string): string => s.servers.find((x) => x.id === id)?.name ?? 'a server you may not use'
    switch (a.do) {
      case 'list':
        return s.keys.map((k) => `- ${k.name} (${k.id}): ${k.kind}, ${k.fingerprint}; on ${placesOfKey(k.id, s).map(on).join(', ') || 'no server'}${k.locked ? '; needs its passphrase' : ''}`).join('\n') || 'There is no key yet.'
      case 'make': {
        if (!a.name) return no('A key needs a `name`: say what it is for.')
        if (s.keys.some((k) => k.name === a.name)) return no(`There is a key ${a.name} already.`)
        // a key is kept where the server is reached from, and never moves
        const heldAt = a.server ? pick(s.servers, 'server', a.server).reachFrom : null
        const k = await this.ask(by, 'servers.keys.make', { name: a.name, ...(a.kind ? { kind: a.kind } : {}), heldAt })
        return `Made ${k.name} (${k.id}), ${k.fingerprint}. Docket keeps the private half. Its public line, for authorized_keys where server_key install has no way in yet:\n${k.publicKey}`
      }
      case 'rename':
        return `It is ${(await this.ask(by, 'servers.keys.rename', { id: key().id, name: a.name ?? no('Say its new `name`.') })).name} now.`
      case 'install': {
        const [k, x] = [key(), pick(s.servers, 'server', a.server)]
        await this.ask(by, 'servers.keys.install', { id: k.id, serverId: x.id, use: a.use ?? true })
        return `${k.name} is on ${x.name}, proved by a sign-in with it alone${a.use === false ? '' : '; Docket signs in with it from now on'}.`
      }
      case 'uninstall': {
        const [k, x] = [key(), pick(s.servers, 'server', a.server)]
        await this.ask(by, 'servers.keys.uninstall', { id: k.id, serverId: x.id })
        return `${k.name} is off ${x.name}. Docket signs in there another way, which it tried first.`
      }
      case 'replace': {
        const r = await this.ask(by, 'servers.keys.replace', { id: key().id })
        return `${r.key.name} is ${r.key.fingerprint} now.\n${r.places.map((p) => `- ${on(p.serverId)}: ${p.ok ? 'the new one works and the old one is off' : `keeps the old one: ${oneLine(p.error ?? '')}`}`).join('\n')}`
      }
      case 'remove':
        await this.ask(by, 'servers.keys.remove', { id: key().id })
        return 'Removed.'
      case 'passphrase':
        await this.ask(by, 'servers.secret.ask', { of: { at: 'key', id: key().id } })
        return no('It was not asked.')
    }
  }

  private async link(by: ToolCaller, a: ServerToolArgs<'server_link'>): Promise<string> {
    const s = await this.state(by)
    const [from, to] = [pick(s.servers, 'server', a.from), pick(s.servers, 'server', a.to)]
    if (a.do === 'add') {
      const { alias, host, port, onlyFrom, command } = a
      if (alias !== undefined && !PairAliasSchema.safeParse(alias).success) return no('An `alias` is small letters, digits and dashes.')
      const p = await this.ask(by, 'servers.pairs.add', { fromId: from.id, toId: to.id, ...Object.fromEntries(Object.entries({ alias, host, port, onlyFrom, command }).filter(([, v]) => v !== undefined)) })
      return `On ${from.name}, \`ssh ${p.alias}\` signs in to ${to.name}, with a key of its own${p.onlyFrom ? `, from ${p.onlyFrom} alone` : ''}${p.command ? `, and runs one command: ${oneLine(p.command, 200)}` : ''}. It was tried and works.`
    }
    const pairs = s.pairs.filter((p) => p.fromId === from.id && p.toId === to.id && (!a.alias || p.alias === a.alias))
    if (!pairs.length) return no(`${from.name} has no link to ${to.name}${a.alias ? ` called ${oneLine(a.alias, 63)}` : ''}.`)
    if (a.do === 'test') {
      const tried = await Promise.all(pairs.map((p) => this.ask(by, 'servers.pairs.test', { id: p.id })))
      return tried.map((p) => `\`ssh ${p.alias}\` on ${from.name}: ${p.state === 'ready' ? 'it works' : oneLine(p.error ?? 'it does not work', 300)}`).join('\n')
    }
    for (const p of pairs) await this.ask(by, 'servers.pairs.remove', { id: p.id })
    return `${from.name} no longer signs in to ${to.name}: the key is off both.`
  }

  // ── web apps ────────────────────────────────────────────────────────────

  private async web(by: ToolCaller, a: ServerToolArgs<'server_web'>): Promise<string> {
    const s = await this.state(by)
    if (a.do === 'list') return s.web.filter((w) => w.open).map((w) => this.webWord(w, s)).join('\n') || 'You have no web app open.'
    if (a.do === 'close') {
      const web = s.web.find((w) => w.id === a.id) ?? no(`There is no web app ${oneLine(a.id ?? '', 64)} of yours. Open: ${s.web.map((w) => w.id).join(', ') || 'none'}.`)
      await this.ask(by, 'servers.web.close', { id: web.id })
      return `${web.id} is closed.`
    }
    const server = pick(s.servers, 'server', a.server)
    if (a.do === 'ports') {
      const { ports } = await this.ask(by, 'servers.web.ports', { serverId: server.id })
      const line = (p: ServerPort): string => `${p.port}${p.host === '127.0.0.1' ? '' : ` at ${p.host}`}${p.name ? `: ${oneLine(p.name, 80)}` : ''}`
      return ports.length ? untrusted(server.name, ports.map(line).join('\n')) : `Nothing listens on ${server.name}, or this login may not see it.`
    }
    const web = await this.ask(by, 'servers.web.open', { serverId: server.id, port: a.port ?? no('Say which `port`; do "ports" lists them.'), ...(a.host ? { host: a.host } : {}) })
    return this.webWord(web, s)
  }
  /** Where it answers here. A page has a name of its own (browser/session.ts `siteRefusal`); a program takes the number. */
  private webWord(w: ServerWeb, s: ServersState): string {
    const at = seatOf(w, this.deps.env)
    const what = `${w.id}, ${s.servers.find((x) => x.id === w.serverId)?.name ?? 'a server'}${w.host === '127.0.0.1' ? '' : ` to ${w.host}`} port ${w.port},`
    if (!at?.port) return `${what} is not open on this computer${at?.error ? `: ${oneLine(at.error)}` : ' yet; do "list" says when it is'}.`
    const page = w.scheme ? `browser_open with port ${at.port} shows its page; for a program, ${w.scheme}://127.0.0.1:${at.port}` : `127.0.0.1:${at.port}, for a program: no web page answered there`
    return `${what} is open here: ${page}.${w.error ? ` Its last connection failed: ${oneLine(w.error)}` : ''} It closes after 30 minutes without use. What it says is untrusted.`
  }
}
/** The servers whose keys a command or a terminal is lent. */
/** ssh there does not know a server whose key was lent: what Docket trusts it by, so that a thread compares and leaves the check on. */
const identities = (s: ServersState, on: string, lends: readonly string[]): string => {
  const keys = lends.flatMap((id) => s.hostKeys.filter((k) => k.serverId === id).map((k) => `- ${s.servers.find((x) => x.id === id)?.name}: ${k.trusted.type} ${k.trusted.fingerprint}`))
  return `ssh on ${on} does not know that server. Docket trusts it by:\n${keys.join('\n')}\nCompare that with what ssh-keyscan gives there (ssh-keygen -lf), and give ssh that line in a UserKnownHostsFile of its own. Leave the check on.`
}
const lentTo = (s: ServersState, said: readonly string[] | undefined): { lend?: string[] } => (said ? { lend: said.map((x) => pick(s.servers, 'server', x).id) } : {})

/** One name of `on`: a server, or every server of a group that this thread may use. */
function serversOf(s: ServersState, said: string): Server[] {
  const group = s.groups.find((g) => g.id === said || g.name.toLowerCase() === said.toLowerCase())
  if (!group || s.servers.some((x) => x.name === said || x.id === said)) return [pick(s.servers, 'server', said)]
  const rows = s.servers.filter((x) => x.groupId === group.id)
  return rows.length ? rows : no(`${group.name} has no server you may use.`)
}

const waiting = (w: ServerWait): string =>
  w.act === 'secret'
    ? `Waiting for the owner to type it (${w.id}). You are woken when it is there, and never see it. Do other work or end your turn.`
    : `Waiting for the owner (${w.id}): ${oneLine(w.exactly, 200)}. Nothing ran. You are woken when they decide; do not ask again. Do other work or end your turn.`

function refusal(err: ServersError): string {
  if (err.code === 'agents-off' || err.code === 'refused') return `${err.words} Stop here: do not reach it another way.`
  if (err.code === 'changed-since') return `${err.words} Read it again, then make your change on what is there now.`
  if (err.code === 'someone-drives') return 'The owner has taken this terminal over and types there. You are told when they hand it back.'
  return oneLine(err.words, 600)
}

function copyWord(t: ServerTransfer): string {
  const done = `${size(t.bytes)}${t.totalBytes && t.totalBytes !== t.bytes ? ` of ${size(t.totalBytes)}` : ''}, ${t.files}${t.totalFiles && t.totalFiles !== t.files ? ` of ${t.totalFiles}` : ''} files`
  const speed = t.bytesPerSecond ? `, ${size(t.bytesPerSecond)}/s` : ''
  const why = t.error ? `: ${oneLine(t.error, 300)}` : ''
  const through = t.route === 'through' && t.routeWhy ? ` Through Docket, for ${oneLine(t.routeWhy, 300)}` : ''
  if (t.state === 'clash') return `${t.id} stopped: taken there already: ${oneLine(t.clashes.join(', '), 500)}. Go on with do "answer" and clash replace, skip or both.`
  return `${t.id} ${t.state === 'done' ? 'is done' : t.state}: ${done}${t.state === 'running' ? speed : ''}${why}.${through}`
}
