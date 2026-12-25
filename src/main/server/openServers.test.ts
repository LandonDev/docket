import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { UNANSWERED_WORKSPACE_WORK_SETTINGS } from '@shared/work'
import { configureOpenServers, lifeosServer, noteOwnServers, openServersFor, ownHoldAtStart, ownRulesAtStart, ownSendHeld, startedWithRepoHooks, ownServerGone, ownServerRefusal, ownServerRows, ownServersStale, sendNamed, SETTINGS_FRESH_MS, STALE_ASK_MS, type OpenServersDeps } from './openServers'
import { configureUserServers, UserServerRules } from './userServers'
import { isFarJob, jobById, markedJob, reposOfJob, type ScopeFacts } from './work/scope'
import { LINKED_SCOPE, linkedScopeOf } from './addons/scope'

/**
 * His own servers in a job's threads (openServers.ts), on fake facts: what is asked of the job's home at a call, what a
 * home that does not answer means, and which job a code thread a job's thread started belongs to. The list and the
 * switches over a real store are in work/outbox/workspaceServers.test.ts; the real CLIs in work/fence.proof.test.ts.
 */

let dir: string
const job = { id: 'ws-job', name: 'Job', kind: 'work', sector: 'cosmic' } as unknown as WorkspaceMeta
const standIn = { ...job, home: 'env_home' } as unknown as WorkspaceMeta
const thread = (over: Partial<SessionMeta> = {}): SessionMeta => ({ id: 't1', cwd: '/x', scope: 'work', workspaceId: 'ws-job', projectId: null, ...over }) as SessionMeta
const deps = (over: Partial<OpenServersDeps> = {}): OpenServersDeps => ({
  jobOf: () => job,
  settings: () => ({}),
  settingsNow: async () => ({}),
  workspacesOf: () => ['ws-job'],
  lifeosAddress: () => 'https://life.example/mcp',
  lifeosKeys: () => ['sector-key-12345'],
  ...over
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'open-servers-'))
  writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.example/mcp' }, local: { command: 'npx', args: ['-y', 'local-mcp'] } } }))
  configureUserServers(new UserServerRules({ claudeJson: () => join(dir, '.claude.json'), codexToml: () => join(dir, 'config.toml'), getSetting: () => null, setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
})
afterEach(() => {
  vi.useRealTimers()
  configureOpenServers(null)
  configureUserServers(null)
  rmSync(dir, { recursive: true, force: true })
})

describe('the hold on sends through his own servers', () => {
  it('is asked of the job at each call: its own row here, its home from a stand-in', async () => {
    const asked: string[] = []
    let hold = false
    configureOpenServers(deps({ jobOf: () => standIn, settingsNow: async (j) => (asked.push(j.home ?? 'here'), { holdOwnSends: hold }) }))
    expect(await ownSendHeld(thread(), 'send_message')).toBe(false)
    hold = true
    // his switch, turned on at the home after this thread started: the next call holds, with no restart
    expect(await ownSendHeld(thread(), 'send_message')).toBe(true)
    expect(asked).toEqual(['env_home', 'env_home'])
    // a read is never asked about
    expect(await ownSendHeld(thread(), 'search')).toBe(false)
    expect(asked).toHaveLength(2)
  })

  it('holds when the home gives no answer, when the job cannot be named and when the read fails', async () => {
    // what a stand-in reads when its home is out of reach (home/calls.ts `optionalSettings`)
    configureOpenServers(deps({ jobOf: () => standIn, settingsNow: async () => UNANSWERED_WORKSPACE_WORK_SETTINGS }))
    expect(UNANSWERED_WORKSPACE_WORK_SETTINGS).toMatchObject({ fenceServers: true, holdOwnSends: true })
    expect(await ownSendHeld(thread(), 'send_message')).toBe(true)
    configureOpenServers(deps({ jobOf: () => null }))
    expect(await ownSendHeld(thread(), 'send_message')).toBe(true)
    configureOpenServers(deps({ settingsNow: async () => Promise.reject(new Error('gone')) }))
    expect(await ownSendHeld(thread(), 'send_message')).toBe(true)
    configureOpenServers(null)
    expect(await ownSendHeld(thread(), 'send_message')).toBe(true)
  })

  it('reads a send from its name, however the name is cased', () => {
    for (const tool of ['send', 'send_message', 'sendMessage', 'postReply', 'tracker_comment_post', 'addComment', 'share', 'book_room', 'scheduleMessage', 'invite_user', 'publish', 'chat.send-message'.replace('.', '_'), 'notify_team', 'submitForm', 'email_draft', 'broadcast'])
      expect(sendNamed(tool), tool).toBe(true)
    for (const tool of ['search', 'list_posts', 'sender_get', 'bookmarks_list', 'tracker_get', 'shared_files', 'listMessages', 'get_comments', 'resend_stats'.replace('resend', 'resent')]) expect(sendNamed(tool), tool).toBe(false)
  })
})

describe('what a thread is handed', () => {
  it('fences a stand-in whose home gave no answer, and opens one whose home said so', () => {
    configureOpenServers(deps({ jobOf: () => standIn, settings: () => UNANSWERED_WORKSPACE_WORK_SETTINGS }))
    expect(openServersFor('claude', thread(), [])).toBeNull()
    configureOpenServers(deps({ jobOf: () => standIn, settings: () => ({}) }))
    // a headless computer starts no stdio server of his until his rule names a workspace: the address-only one is handed
    expect(Object.keys(openServersFor('claude', thread(), []) ?? {})).toEqual(['docs'])
  })

  it('fences a job with its own rules (Purdue) until he opens it, here and on a stand-in, whatever the older home says', async () => {
    const purdue = { ...job, sector: 'purdue' } as WorkspaceMeta
    for (const row of [purdue, { ...purdue, home: 'env_home' } as WorkspaceMeta]) {
      // nothing stored: what every other job reads as open
      configureOpenServers(deps({ jobOf: () => row }))
      expect(openServersFor('claude', thread(), [])).toBeNull()
      expect(openServersFor('codex', thread(), [])).toBeNull()
      expect(ownRulesAtStart(thread())).toBe(true)
      expect(await ownServerRefusal('claude', thread(), 'docs', [])).toMatch(/only its own servers/)
      // a thread that mounted it before this rule is refused at its next call
      expect(await ownServerGone(thread(), 'docs')).toMatch(/now use only its own servers/)
      // his press on that job opens it, and his fence closes it again
      configureOpenServers(deps({ jobOf: () => row, settings: () => ({ fenceServers: false }), settingsNow: async () => ({ fenceServers: false }) }))
      expect(Object.keys(openServersFor('claude', thread(), []) ?? {})).toEqual(['docs'])
      expect(ownRulesAtStart(thread())).toBe(false)
      expect(await ownServerGone(thread(), 'docs')).toBeNull()
      if (row.home) {
        expect(await ownServersStale('claude', thread())).toBe(false)
        configureOpenServers(deps({ jobOf: () => row }))
        expect(await ownServersStale('claude', thread())).toBe(true)
      }
    }
    // Every other job stands open with nothing stored, and a home that gives no answer leaves its settings folder as it was.
    configureOpenServers(deps({ settings: () => UNANSWERED_WORKSPACE_WORK_SETTINGS }))
    expect(ownRulesAtStart(thread())).toBe(false)
    // A thread whose job this computer cannot name keeps Purdue's rules by its mark; a job that cannot be read keeps them.
    configureOpenServers(deps({ jobOf: () => null }))
    expect([ownRulesAtStart(thread()), ownRulesAtStart(thread({ scope: 'code', linkFrom: { host: 'x', workspaceId: 'y', by: 'thread', projectSector: 'purdue' } } as never))]).toEqual([false, true])
    // The mark a Purdue thread leaves on a repo's thread names no sector: once the repo is unlinked, what this computer knows of the job decides (work/scope.ts `underOwnRules`).
    const marked = thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_here', workspaceId: 'ws-job', by: 'thread' } } as never)
    for (const own of [true, false]) {
      configureOpenServers(deps({ jobOf: () => null, ownRules: () => own }))
      expect(ownRulesAtStart(marked)).toBe(own)
    }
    configureOpenServers(deps({ settings: () => { throw new Error('gone') }, jobOf: () => purdue }))
    expect(ownRulesAtStart(thread())).toBe(true)
  })

  it('says in plain words why a server of his is absent when this computer cannot name the thread\'s job', async () => {
    configureOpenServers(deps({ jobOf: () => null }))
    const marked = thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_far', workspaceId: 'ws-job', by: 'thread' } } as never)
    expect(await ownServerRefusal('claude', marked, 'docs', [])).toMatch(/cannot name this thread's workspace/)
    // a Work Chat has no workspace to name: the fence's own words stand
    expect(await ownServerRefusal('claude', thread({ workspaceId: null }), 'docs', [])).toBeNull()
    expect(await ownServerRefusal('claude', marked, 'stranger', [])).toBeNull()
  })

  it('gives the reason that stands now on a stand-in: the home is asked, not the start\'s answer that has gone', async () => {
    let home: { fenceServers?: boolean; serversOff?: string[] } = { serversOff: ['own:docs'] }
    // outside a start a stand-in's own read is unanswered (fenced); the words come from the home's answer now
    configureOpenServers(deps({ jobOf: () => standIn, settings: () => UNANSWERED_WORKSPACE_WORK_SETTINGS, settingsNow: async () => home }))
    expect(await ownServerRefusal('claude', thread(), 'docs', [])).toBe("docs is switched off for this workspace's threads (Project settings, Servers).")
    configureOpenServers(deps({ jobOf: () => standIn, settings: () => UNANSWERED_WORKSPACE_WORK_SETTINGS, settingsNow: async () => home }))
    home = { fenceServers: true }
    expect(await ownServerRefusal('claude', thread(), 'docs', [])).toMatch(/only its own servers, or its home computer did not answer/)
  })

  it('refuses a server the thread still mounts once he switched it off or fenced the workspace, on every computer, within the time an answer is kept', async () => {
    vi.useFakeTimers()
    let home: { fenceServers?: boolean; serversOff?: string[] } = {}
    let asks = 0
    configureOpenServers(deps({ jobOf: () => standIn, settingsNow: async () => (asks++, home) }))
    expect(await ownServerGone(thread(), 'docs')).toBeNull()
    home = { serversOff: ['own:docs'] }
    // a burst of calls is one ask of the home
    expect(await ownServerGone(thread(), 'docs')).toBeNull()
    expect(asks).toBe(1)
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServerGone(thread(), 'docs')).toBe("docs was switched off for this workspace's threads (Project settings, Servers).")
    expect(await ownServerGone(thread(), 'local')).toBeNull()
    home = { fenceServers: true }
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServerGone(thread(), 'local')).toMatch(/now use only its own servers, or its home computer did not answer/)
    // a job that can no longer be named, and a read that fails, refuse
    configureOpenServers(deps({ jobOf: () => null }))
    expect(await ownServerGone(thread(), 'docs')).toMatch(/cannot name/)
    configureOpenServers(deps({ settingsNow: async () => Promise.reject(new Error('gone')) }))
    expect(await ownServerGone(thread(), 'docs')).toMatch(/could not be checked/)
  })

  it('keeps a server\'s state by name, and only for a server of his', () => {
    configureOpenServers(deps())
    noteOwnServers('claude', [{ name: 'docs', status: 'needs-auth' }, { name: 'app', status: 'needs-auth' }, { name: 'local', status: 'connected' }, 'junk'])
    // each row says which apps name it: a thread of another app has no such server
    expect(ownServerRows(job)).toEqual([{ name: 'docs', apps: ['claude'], failed: false, relay: null, on: true, held: null, signIn: 'all' }, { name: 'local', apps: ['claude'], failed: false, relay: null, on: true, held: 'settings', signIn: null }])
    // one that failed to start says so, until it next answers
    noteOwnServers('claude', [{ name: 'local', status: 'failed' }])
    expect(ownServerRows(job)[1]).toMatchObject({ name: 'local', failed: true })
    // one still connecting when the thread went on has said nothing new: the last word of each stands
    noteOwnServers('claude', [{ name: 'local', status: 'pending' }, { name: 'docs', status: 'pending' }])
    expect(ownServerRows(job)).toMatchObject([{ name: 'docs', signIn: 'all' }, { name: 'local', failed: true }])
    noteOwnServers('claude', [{ name: 'local', status: 'connected' }])
    // named by both apps, signed in for one: the row names the app that asks, and a later sign-in clears it
    writeFileSync(join(dir, 'config.toml'), '[mcp_servers.docs]\nurl = "https://docs.example/mcp"\n')
    noteOwnServers('claude', [{ name: 'docs', status: 'connected' }])
    noteOwnServers('codex', [{ name: 'docs', status: 'needs-auth' }])
    expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', apps: ['claude', 'codex'], signIn: 'codex' })
    noteOwnServers('codex', [{ name: 'docs', status: 'connected' }])
    expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', signIn: null })
    // one that failed in Codex alone says so, but not while his hold keeps it from every Codex thread
    for (const fenced of [false, true]) {
      noteOwnServers('codex', [{ name: 'docs', status: 'failed' }], fenced)
      expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', failed: true })
      configureOpenServers(deps({ settings: () => ({ holdOwnSends: true }) }))
      expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', failed: false })
      noteOwnServers('claude', [{ name: 'docs', status: 'failed' }])
      expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', failed: true })
      noteOwnServers('claude', [{ name: 'docs', status: 'connected' }])
      configureOpenServers(deps())
      noteOwnServers('codex', [{ name: 'docs', status: 'connected' }], fenced)
    }
    // a workspace's Codex thread runs under a home with none of his sign-ins: its ask is kept apart, and never reads as "he must sign in"
    noteOwnServers('codex', [{ name: 'docs', status: 'needs-auth' }], true)
    expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', signIn: 'codex-here' })
    noteOwnServers('codex', [{ name: 'docs', status: 'needs-auth' }])
    expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', signIn: 'codex' })
  })
})

describe('a thread whose job lives on another computer, when his switches change there', () => {
  it('is stale at its next turn, by what decided its servers at its start; the home\'s own threads are restarted by his press and never asked', async () => {
    vi.useFakeTimers()
    let home: { fenceServers?: boolean; serversOff?: string[]; holdOwnSends?: boolean } = {}
    const far = () => configureOpenServers(deps({ jobOf: () => standIn, settings: () => home, settingsNow: async () => home }))
    far()
    // never started here: nothing to compare
    expect(await ownServersStale('claude', thread())).toBe(false)
    expect(Object.keys(openServersFor('claude', thread(), []) ?? {})).toEqual(['docs'])
    expect(await ownServersStale('claude', thread())).toBe(false)
    // an add-on's switch is no server of his: not stale. One of his own, off: stale
    home = { serversOff: ['ad_x'] }
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServersStale('claude', thread())).toBe(false)
    home = { serversOff: ['ad_x', 'own:docs'] }
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServersStale('claude', thread())).toBe(true)
    // the restart records what stands now
    expect(openServersFor('claude', thread(), [])).toEqual({})
    expect(await ownServersStale('claude', thread())).toBe(false)
    // his hold: a Claude thread asks him at the call and needs no restart; a Codex thread has no hook and does
    const codex = thread({ id: 't-codex' })
    openServersFor('codex', codex, [])
    home = { ...home, holdOwnSends: true }
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServersStale('claude', thread())).toBe(false)
    expect(await ownServersStale('codex', codex)).toBe(true)
    // but a Claude thread that started with its repo's hooks loaded does: a held send never passes through them
    expect(ownHoldAtStart(thread())).toBe(true)
    startedWithRepoHooks(thread(), true)
    expect(await ownServersStale('claude', thread())).toBe(true)
    startedWithRepoHooks(thread(), false)
    expect(await ownServersStale('claude', thread())).toBe(false)
    // fenced, or a home that stops answering (it reads fenced): stale, and the restart hands over nothing
    home = { fenceServers: true }
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServersStale('claude', thread())).toBe(true)
    expect(openServersFor('claude', thread(), [])).toBeNull()
    expect(await ownServersStale('claude', thread())).toBe(false)
    // a job that can no longer be named: stale once, then settled
    configureOpenServers(deps({ jobOf: () => standIn, settings: () => ({}), settingsNow: async () => ({}) }))
    openServersFor('claude', thread(), [])
    configureOpenServers(deps({ jobOf: () => null }))
    expect(await ownServersStale('claude', thread())).toBe(true)
    expect(openServersFor('claude', thread(), [])).toBeNull()
    expect(await ownServersStale('claude', thread())).toBe(false)
    // a job of this computer: his press restarts its threads, and no turn asks
    let asked = 0
    configureOpenServers(deps({ settingsNow: async () => (asked++, { fenceServers: true }) }))
    openServersFor('claude', thread(), [])
    expect(await ownServersStale('claude', thread())).toBe(false)
    expect(asked).toBe(0)
  })

  it('reads closed once the home says the repo is no longer linked, as the thread\'s next start will: refused at the call, restarted once, then settled', async () => {
    vi.useFakeTimers()
    let linked = true
    const asked: string[] = []
    const marked = thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_here', workspaceId: 'ws-job', by: 'thread' } } as never)
    // the start: inside the home's settings while linked; outside them, so unanswered, once it is not (home/calls.ts `withMarkedJob`)
    const start = () => configureOpenServers(deps({ jobOf: () => standIn, settings: () => (linked ? {} : UNANSWERED_WORKSPACE_WORK_SETTINGS), settingsNow: async () => ({}), linkStands: async (s) => (asked.push(s.id), linked) }))
    start()
    expect(Object.keys(openServersFor('claude', marked, []) ?? {})).toEqual(['docs'])
    expect(await ownServersStale('claude', marked)).toBe(false)
    expect(await ownServerGone(marked, 'docs')).toBeNull()
    // unlinked at the home while the thread runs: its next call of his server is refused, and its next turn restarts it
    linked = false
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServerGone(marked, 'docs')).toMatch(/no longer available/)
    expect(await ownServersStale('claude', marked)).toBe(true)
    expect(openServersFor('claude', marked, [])).toBeNull()
    // and that restart is the last: what the start recorded is what the check reads, turn after turn
    for (let turn = 0; turn < 3; turn++) {
      vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
      expect(await ownServersStale('claude', marked)).toBe(false)
    }
    // a Codex thread the same, though its hold reads on while closed
    openServersFor('codex', { ...marked, id: 't-codex' }, [])
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServersStale('codex', { ...marked, id: 't-codex' })).toBe(false)
    // a job's own thread on the same stand-in is another key: it reads the home's settings, kept apart
    linked = true
    expect(await ownServerGone(thread(), 'docs')).toBeNull()
    expect(asked.length).toBeGreaterThan(0)
    // a project thread on a stand-in is asked the same way (scope.ts `linkStands` → repoOpen.ts `confirm`): closed once its home says unlinked
    const project = thread({ id: 't-project', scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_here', workspaceId: 'ws-job', by: 'thread', projectSector: 'cosmic' } } as never)
    linked = true
    start()
    openServersFor('claude', project, [])
    expect(await ownServerGone(project, 'docs')).toBeNull()
    linked = false
    vi.advanceTimersByTime(SETTINGS_FRESH_MS + 1)
    expect(await ownServerGone(project, 'docs')).toMatch(/no longer available/)
    expect(await ownServersStale('claude', project)).toBe(true)
    // a link check that fails reads as gone
    configureOpenServers(deps({ jobOf: () => standIn, settingsNow: async () => ({}), linkStands: async () => Promise.reject(new Error('home gone')) }))
    expect(await ownServerGone(marked, 'docs')).toMatch(/no longer available/)
  })

  it('holds no turn past the wait on a slow home', async () => {
    vi.useFakeTimers()
    configureOpenServers(deps({ jobOf: () => standIn, settingsNow: () => new Promise(() => {}) }))
    openServersFor('claude', thread(), [])
    const asked = ownServersStale('claude', thread())
    await vi.advanceTimersByTimeAsync(STALE_ASK_MS + 1)
    expect(await asked).toBe(false)
  })
})

describe('a local program of his that no thread here starts', () => {
  it('is left out of the thread, and the page and the refusal say which it is: not on this computer, or off in Settings', async () => {
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.example/mcp' }, local: { command: 'npx', args: ['local-mcp'] }, repl: { command: join(dir, 'not-here', 'repl') } } }))
    writeFileSync(join(dir, 'config.toml'), `[mcp_servers.repl]\ncommand = 'C:\\Apps\\repl.exe'\n`)
    const set = new Map<string, string>()
    const rules = new UserServerRules({ claudeJson: () => join(dir, '.claude.json'), codexToml: () => join(dir, 'config.toml'), getSetting: (k) => set.get(k) ?? null, setSetting: (k, v) => void set.set(k, v ?? ''), headless: true, workspaces: () => [], workspaceOf: () => null })
    configureUserServers(rules)
    configureOpenServers(deps())
    const held = () => Object.fromEntries(ownServerRows(job).map((row) => [row.name, row.held]))
    expect(held()).toEqual({ docs: null, local: 'settings', repl: 'missing' })
    expect(Object.keys(openServersFor('claude', thread(), []) ?? {})).toEqual(['docs'])
    expect(await ownServerRefusal('claude', thread(), 'local', [])).toBe("local is off on this computer for this workspace's threads. He turns it on in Settings, on this computer's page (Your MCP servers).")
    expect(await ownServerRefusal('claude', thread(), 'repl', [])).toBe('repl is not loaded here: its program is not on this computer.')
    // his press on this computer's page starts it in every thread; a program that is not here stays out whatever he set
    for (const name of ['local', 'repl']) rules.set(name, 'all')
    expect(held()).toEqual({ docs: null, local: null, repl: 'missing' })
    expect(Object.keys(openServersFor('claude', thread(), []) ?? {})).toEqual(['docs', 'local'])
  })
})

describe('his own LifeOS server, under any name', () => {
  const lifeos = (name: string, config: Record<string, unknown>): boolean => lifeosServer(name, config, 'https://life.example/mcp', ['sector-key-12345'])
  it('is known by its name, its address and its key, wherever in the entry they sit', () => {
    expect(lifeos('lifeos', {})).toBe(true)
    expect(lifeos('life-os-2', {})).toBe(true)
    expect(lifeos('notes', { url: 'https://LIFE.example./mcp' })).toBe(true)
    // an address inside a flag, a key behind a prefix or inside a flag
    expect(lifeos('proxy', { command: 'npx', args: ['mcp-remote', '--url=https://life.example/mcp'] })).toBe(true)
    expect(lifeos('proxy', { url: 'https://p.example', headers: { 'X-Upstream': 'Token sector-key-12345' } })).toBe(true)
    expect(lifeos('proxy', { command: 'x', args: ['--key=lob_abcdefgh1234'] })).toBe(true)
    expect(lifeos('proxy', { command: 'x', env: { K: 'lop_abcdefgh1234' } })).toBe(true)
    expect(lifeos('docs', { url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer docs-key' } })).toBe(false)
    expect(lifeos('globe', { url: 'https://global.example/mcp', args: ['lobby_room'] })).toBe(false)
  })
})

describe('a started thread\'s add-on scope', () => {
  it('names its repo and its own job, apart', () => {
    expect(linkedScopeOf(`${LINKED_SCOPE}ws-code|ws-job`)).toEqual({ workspace: 'ws-code', job: 'ws-job' })
    expect(linkedScopeOf(`${LINKED_SCOPE}ws-code|far:env_home:ws-there`)).toEqual({ workspace: 'ws-code', job: 'far:env_home:ws-there' })
    // a project thread's key is its job alone, and a started thread with no job named has none
    expect(linkedScopeOf(`${LINKED_SCOPE}ws-job`)).toEqual({ workspace: 'ws-job', job: null })
    expect(linkedScopeOf(`${LINKED_SCOPE}ws-code|`)).toEqual({ workspace: 'ws-code', job: null })
  })
})

describe('the job of a code thread a job\'s thread started', () => {
  const code = { id: 'ws-code', name: 'Site', kind: 'code' } as unknown as WorkspaceMeta
  const link = { id: 'l1', workHost: 'env_here', workWorkspaceId: 'ws-job', workName: 'Job', workSector: 'cosmic', codeHost: 'env_here', codeWorkspaceId: 'ws-code', codeName: 'Site', codeLinkId: null, madeAt: 1 }
  const facts = (workspaces: WorkspaceMeta[], links: unknown[] = []): ScopeFacts => ({ workspaces: () => workspaces, project: () => null, session: () => null, links: () => links as never, host: 'env_here' })
  const marked = (host: string): SessionMeta => thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host, workspaceId: 'ws-job', by: 'thread' } } as never)

  it('is the job its mark names while the link to its repo stands, here', () => {
    expect(markedJob(facts([job, code], [link]), marked('env_here'))?.id).toBe('ws-job')
    expect(reposOfJob(facts([job, code], [link]), job)).toEqual(['ws-code'])
    // the link gone: no job, and so the fence as it was
    expect(markedJob(facts([job, code]), marked('env_here'))).toBeNull()
  })

  it('is, for another computer\'s mark, the job this computer\'s copy of the link names: its stand-in here, else the job by that link alone', () => {
    const copy = { ...link, workHost: 'env_home', workWorkspaceId: 'ws-there' }
    const far = (workspaceId: string): SessionMeta => thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_home', workspaceId, by: 'thread' } } as never)
    // a stand-in of that job here (its row's id is this computer's own)
    expect(markedJob(facts([standIn, code], [copy]), far('ws-there'))?.id).toBe('ws-job')
    // no row of it here: the link copy names it, and everything read of it is its home's answer
    const named = markedJob(facts([code], [copy]), far('ws-there'))!
    expect(named).toMatchObject({ id: 'far:env_home:ws-there', home: 'env_home', sector: 'cosmic', kind: 'work' })
    expect(isFarJob(named) && named.far).toEqual(copy)
    // the scope's id finds it again, and never a repo or another computer's row of this one
    expect(jobById(facts([code], [copy]), named.id)).toMatchObject({ id: named.id, home: 'env_home' })
    expect(jobById(facts([code]), named.id)).toBeNull()
    expect(jobById(facts([standIn, code], [copy]), 'ws-job')?.home).toBe('env_home')
    expect(jobById(facts([standIn, code], [copy]), 'ws-code')).toBeNull()
    // his per-computer rule for a stdio server reads the repos linked to the job on every kind of row
    expect(reposOfJob(facts([code], [copy]), named)).toEqual(['ws-code'])
    expect(reposOfJob(facts([standIn, code], [copy]), standIn)).toEqual(['ws-code'])
    expect(reposOfJob(facts([standIn, code], [{ ...copy, workSector: 'life' }]), standIn)).toEqual([])
    // a mark this computer holds no copy of the link for, or for another repo, names no job
    expect(markedJob(facts([code]), far('ws-there'))).toBeNull()
    expect(markedJob(facts([code], [copy]), far('ws-other'))).toBeNull()
    expect(markedJob(facts([code], [{ ...copy, codeWorkspaceId: 'ws-else' }]), far('ws-there'))).toBeNull()
  })

  it('is the stand-in its mark names where this computer keeps no copy of the link', () => {
    expect(markedJob(facts([standIn, code]), marked('env_here'))?.home).toBe('env_home')
    // a thread of the job, a project thread and a reviewer are not this kind
    expect(markedJob(facts([standIn, code]), thread())).toBeNull()
    expect(markedJob(facts([standIn, code]), { ...marked('env_here'), agentType: 'reviewer' } as SessionMeta)).toBeNull()
    expect(markedJob(facts([standIn, code]), thread({ scope: 'code', workspaceId: 'ws-code', linkFrom: { host: 'env_here', workspaceId: 'ws-job', by: 'thread', projectSector: 'cosmic' } } as never))).toBeNull()
  })
})
