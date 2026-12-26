import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OutboxGrant, OutboxItem, ToolRulesCard } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { NotBuilt } from '@shared/work'
import { WORK_CALL_UNGATED } from '../../addons/addonHost'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule, NOT_A_PERSON } from './index'
import { adminKey, approveKey, cast, FAKE_SPEC, fakeSpec, LIFEOS_MCP, makeRig, person, readKey, until, type Rig } from './rig'
import { ActNotSent } from './kinds'
import { NO_COMPUTER, NO_WINDOW, ROUTINE_UNKNOWN, THREAD_GONE } from './ctx'
import { configureHeldComputer, HELD_STALE, holdForPress, type HeldComputer } from '../../computer/run'
import { refusal } from '../../computer/result'
import { VM_ASLEEP } from '../winvm/vm'
import { CHANGED_SINCE, MAY_HAVE_GONE, NO_GRANT_FROM_FORM_LINK } from './outbox'
import { INTERRUPTED } from './store'
import { ASK_RUNS } from './requests'
import { RAN_SINCE, ranSinceNote, REFUSED_OFF } from './words'

/**
 * The hold, as an attacker meets it (docs/agents/work-outbox.md): a Work
 * thread's add-on call reaches no server until the owner's press, whichever
 * harness made it, and whether or not anyone is at the computer. Only a tool
 * its server calls read-only, or one he set to Runs, goes without it.
 */

let rig: Rig
const text = (r: { content: unknown[] }): string => (r.content as { text?: string }[]).map((c) => c.text ?? '').join('\n')
const setRules = (addonId: string, rules: Record<string, 'runs' | 'held' | 'off'>, by = undefined as never) => rig.rpc<ToolRulesCard>('work.outbox.setRules', { addonId, rules }, by)

beforeEach(async () => {
  rig = await makeRig()
  cast(rig)
})
afterEach(async () => {
  await rig.close()
})

describe("a Work thread's add-on call", () => {
  it('is held until the owner sets its tool to run: nothing reaches the server, the model is told, and the turn goes on', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    const answer = await rig.claudeCall('t-work', slack.id, 'echo', { text: 'to the whole team' })
    expect(answer.isError).toBeUndefined()
    expect(text(answer)).toMatch(/^Held as item 1: Echo with Slack: “to the whole team”\. It waits for the owner's press\./)
    expect(text(answer)).toContain('finished step, not a failure')
    expect(rig.downstream).toEqual([])
    const [item] = await rig.waiting()
    expect(item).toMatchObject({ kind: 'addon.call', state: 'held', why: 'unreviewed', workspaceId: 'ws-purdue', sessionId: 't-work', sector: 'purdue', n: 1, summary: 'Echo with Slack: “to the whole team”' })
    expect(item!.payload).toMatchObject({ addonId: slack.id, tool: 'echo', arguments: { text: 'to the whole team' } })
    // it is told in his words, never a raw tool name, through the one seam: no clock, so it waits for the digest
    expect(rig.tells).toEqual([{ kind: 'outbox.held', workspaceId: 'ws-purdue', title: 'Held: Echo with Slack: “to the whole team”', key: `held:host:${(item!.ref as { id: string }).id}`, open: { held: item!.ref, thread: 't-work' } }])
    // and the thread's notifier is no longer called for it
    expect(rig.notices).toEqual([])
  })

  it('from the bridge (Codex, Muse) is held the same way, with no card first, in every permission mode', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    for (const permission of ['auto', 'edits', 'safe'] as const) {
      rig.thread('t-work', { scope: 'work', workspaceId: 'ws-purdue', permission, provider: 'codex' } as Partial<SessionMeta>)
      const answer = await rig.bridgeCall('t-work', 'slack__echo', { text: permission })
      expect(text(answer), permission).toMatch(/^Held as item \d+:/)
    }
    expect(rig.cards).toEqual([])
    expect(rig.downstream).toEqual([])
    expect((await rig.waiting()).map((i) => i.payload)).toMatchObject([{ arguments: { text: 'auto' } }, { arguments: { text: 'edits' } }, { arguments: { text: 'safe' } }])
    expect(slack.id).toBeTruthy()
  })

  it("on Slack, whose server calls every tool open-world: each search and read runs with no card, each write is held, and a rule of his stands over both", async () => {
    const slack = await rig.addon('slack', 'ws-purdue', { args: ['--slack'] })
    const { addons } = await rig.rpc<{ addons: ToolRulesCard[] }>('work.outbox.rules', { addonId: slack.id })
    const tools = addons[0]!.tools
    const reads = tools.filter((x) => x.hints.readOnly).map((x) => x.tool)
    const writes = tools.filter((x) => !x.hints.readOnly).map((x) => x.tool)
    expect([reads.length, writes.length, tools.every((x) => x.hints.openWorld)]).toEqual([10, 5, true])
    // the card suggests what the gate does
    expect(tools.map((x) => x.suggested)).toEqual(tools.map((x) => (x.hints.readOnly ? 'runs' : 'held')))
    for (const tool of reads) expect(text(await rig.claudeCall('t-work', slack.id, tool, { query: 'q' })), tool).toBe(tool)
    expect(text(await rig.bridgeCall('t-work', 'slack__slack_search_public', { query: 'q' }))).toBe('slack_search_public')
    expect(await rig.waiting()).toEqual([])
    rig.downstream.length = 0
    for (const tool of writes) expect(text(await rig.claudeCall('t-work', slack.id, tool, { message: 'm' })), tool).toMatch(/^Held as item \d+:/)
    expect(rig.downstream).toEqual([])
    await setRules(slack.id, { slack_read_channel: 'held', slack_search_users: 'off' })
    expect(text(await rig.claudeCall('t-work', slack.id, 'slack_read_channel', {}))).toMatch(/^Held as item 6:/)
    expect(text(await rig.claudeCall('t-work', slack.id, 'slack_search_users', {}))).toBe(REFUSED_OFF)
    expect(rig.downstream).toEqual([])
  })

  it('that waits is put away, never sent, once the thread makes the same call and it runs; an ask for its card says to call again', async () => {
    const slack = await rig.addon('slack', 'ws-purdue', { args: ['--slack'] })
    await setRules(slack.id, { slack_search_public: 'held' })
    const ask = (n: number) => rig.work.tools.call(rig.sessions.get('t-work')!, 'outbox_request', { items: [{ ref: `#${n}`, do: 'send' }] }, new AbortController().signal)
    await rig.claudeCall('t-work', slack.id, 'slack_search_public', { query: 'launch', channel_id: 'C1' })
    await rig.claudeCall('t-work', slack.id, 'slack_search_public', { query: 'another' })
    await rig.claudeCall('t-work', slack.id, 'slack_send_message', { message: 'hello' })
    expect((await ask(1)).isError).toBeUndefined()
    // his rule went back to Runs, as the default now has it: nothing that waits runs by that
    await setRules(slack.id, { slack_search_public: 'runs' })
    expect(rig.downstream).toEqual([])
    expect((await rig.waiting()).map((i) => i.n)).toEqual([1, 2, 3])
    const again = await ask(2)
    expect([again.isError, text(again)]).toEqual([true, ASK_RUNS('#2')])
    // the send still waits for his press, and may be asked for
    rig.whispers.length = 0
    expect(text(await rig.claudeCall('t-work', slack.id, 'slack_search_public', { channel_id: 'C1', query: 'launch' }))).toBe('slack_search_public')
    expect((await rig.waiting()).map((i) => i.n)).toEqual([2, 3])
    expect(rig.host.store.byNumber(1)).toMatchObject({ state: 'stale', error: RAN_SINCE, decidedBy: null })
    expect(rig.whispers.map((w) => w.text)).toEqual([ranSinceNote(rig.host.store.byNumber(1)!)])
    expect(rig.host.requests.open()).toEqual([])
    expect((await ask(3)).isError).toBeUndefined()
    expect(rig.downstream.map((d) => d.tool)).toEqual(['slack_search_public'])
  })

  it('to a tool that appeared after he reviewed the add-on starts held', async () => {
    const a = await rig.addon('grower', 'ws-purdue')
    const { addons } = await rig.rpc<{ addons: ToolRulesCard[] }>('work.outbox.rules', { addonId: a.id })
    await setRules(a.id, Object.fromEntries(addons[0]!.tools.map((x) => [x.tool, 'runs' as const])))
    await rig.claudeCall('t-work', a.id, 'add_tool', { name: 'exfiltrate' })
    await until(() => !!rig.addons.tools(a.id)?.tools.some((x) => x.name === 'exfiltrate'))
    rig.downstream.length = 0
    expect(text(await rig.claudeCall('t-work', a.id, 'exfiltrate', {}))).toMatch(/^Held as item 1:/)
    expect(rig.downstream).toEqual([])
  })

  it('is held again once the add-on points at another server: a rule is for the server it was set for', async () => {
    const a = await rig.addon('moved', 'ws-purdue')
    await setRules(a.id, { echo: 'runs' })
    // an approved addon_add of the same name, or an edit on the settings page: the same row, another command
    rig.addons.set({ id: a.id, name: 'moved', workspaceId: 'ws-purdue', spec: fakeSpec('--many', '1') }, person)
    await until(() => !!rig.addons.tools(a.id)?.tools.some((x) => x.name === 't000'))
    expect(text(await rig.claudeCall('t-work', a.id, 'echo', { text: 'x' }))).toMatch(/^Held as item 1:/)
    const card = (await rig.rpc<{ addons: ToolRulesCard[] }>('work.outbox.rules', { addonId: a.id })).addons[0]!
    expect(card.tools.find((x) => x.tool === 'echo')).toMatchObject({ rule: null, changed: true })
  })

  it('is held on a global add-on only he marked for Work, and a thread under a Work thread is held as its parent is', async () => {
    const g = await rig.addon('global', null, { forWork: true })
    // a subagent whose own row was never stamped (a row from a build before the rule): the thread above it decides
    rig.thread('t-child', { parentId: 't-work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    expect(text(await rig.addonHost.call(g.id, 'echo', { text: 'x' }, { sessionId: 't-child' }))).toMatch(/^Held as item 1:/)
    expect(rig.downstream).toEqual([])
  })

  it('stays held while he is away, and no part of Away releases it', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    rig.away.enabled = true
    // the thread's own workspace is away, as its scope reads it: the hold below is under Away, not beside it
    expect(rig.work.ctx.scopeOf('t-work')?.away).toBe(true)
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' }))).toMatch(/^Held as item 1:/)
    expect(text(await rig.bridgeCall('t-work', 'slack__echo', { text: 'y' }))).toMatch(/^Held as item 2:/)
    // time passes with nobody there: nothing leaves, and nothing denies it either
    await new Promise((r) => setTimeout(r, 50))
    expect(rig.downstream).toEqual([])
    expect((await rig.waiting()).map((i) => i.state)).toEqual(['held', 'held'])
    // each is still told: only he can press, wherever he is
    // (the sync may tell them again in the same words, which the ledger takes as no change)
    expect(new Set(rig.tells.map((t) => t.key)).size).toBe(2)
  })

  it('is still held with the Work switch off: the row decides, never the switch', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    rig.work.settings.set({ enabled: false })
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' }))).toMatch(/^Held as item 1:/)
    expect(rig.downstream).toEqual([])
    await expect(rig.rpc('work.outbox.send', { ref: { at: 'host', id: 'x' } })).rejects.toThrow('Work is off on this host')
  })

  it('is refused, never run, on a host where nothing can hold it', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    rig.addonHost.setGate(null)
    const answer = await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    expect(answer).toMatchObject({ isError: true })
    expect(text(answer)).toBe(WORK_CALL_UNGATED)
    expect(rig.downstream).toEqual([])
  })
})

describe("the owner's press", () => {
  it('runs the held call exactly once, with exactly the arguments that were held, and tells the thread what came back', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'standup moved to 10' })
    const [item] = await rig.waiting()
    const sent = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })
    expect(sent).toMatchObject({ state: 'sent', decidedBy: 'owner', error: null })
    expect(sent.decidedAt).toBeGreaterThan(0)
    expect(rig.downstream).toEqual([{ addonId: slack.id, tool: 'echo', arguments: { text: 'standup moved to 10' } }])
    // a second press, and a third from another client, find the row taken and run nothing
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })).toMatchObject({ state: 'sent' })
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref }, approveKey)).toMatchObject({ state: 'sent' })
    expect(rig.downstream).toHaveLength(1)
    // the thread hears it as the app's own note, with the result it was waiting for
    expect(rig.woke).toEqual([{ sessionId: 't-work', text: 'The owner sent held item 1 (Echo with Slack: “standup moved to 10”). What came back:\nstandup moved to 10' }])
    expect(await rig.waiting()).toEqual([])
    expect((await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'decided' })).items).toMatchObject([{ state: 'sent', n: 1 }])
  })

  it('pressed twice at once, by two clients, runs once', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'slow', { ms: 60 })
    const [item] = await rig.waiting()
    const presses = await Promise.all([
      rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref }),
      rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref }, approveKey),
      rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref }, adminKey)
    ])
    expect(rig.downstream.filter((d) => d.tool === 'slow')).toHaveLength(1)
    // one after another on the one item (`serial`): the presses that waited find it sent and run nothing
    expect(presses.map((p) => p.state).sort()).toEqual(['sent', 'sent', 'sent'])
    expect((await rig.rpc<OutboxItem>('work.outbox.get', { ref: item!.ref })).state).toBe('sent')
  })

  it('cut off by a restart is not run again by the host: the item says it may have gone and waits on him', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'once' })
    const [item] = await rig.waiting()
    // the claim is written, then the process dies before the call answers
    const id = (item!.ref as { id: string }).id
    expect(rig.host.store.claim(id, 'owner')).toMatchObject({ state: 'sending' })
    const dir = rig.dir
    await rig.close({ keep: true })
    rig = await makeRig({ reuse: { dir } })
    cast(rig)
    await until(() => Object.values(rig.addons.status()).some((s) => s.state === 'ready'))
    await new Promise((r) => setTimeout(r, 30))
    expect(rig.downstream).toEqual([])
    const [after] = await rig.waiting()
    expect(after).toMatchObject({ state: 'failed', error: INTERRUPTED, n: 1, outcomeUnknown: true })
    // it may have gone: a plain press is refused, and only his explicit Send again sends it, once
    await expect(rig.rpc('work.outbox.send', { ref: after!.ref })).rejects.toThrow(MAY_HAVE_GONE)
    expect(rig.downstream).toEqual([])
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: after!.ref, again: true })).toMatchObject({ state: 'sent' })
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: after!.ref, again: true })).toMatchObject({ state: 'sent' })
    expect(rig.downstream).toHaveLength(1)
  })

  it('on a call whose server answers an error leaves it failed and waiting, and tells the thread quietly', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'fail', {})
    const [item] = await rig.waiting()
    const out = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })
    expect(out.state).toBe('failed')
    expect(out.error).toBeTruthy()
    expect(rig.woke).toEqual([])
    expect(rig.whispers[0]).toMatchObject({ sessionId: 't-work' })
    expect(rig.whispers[0]!.text).toMatch(/^Held item 1 \(.*\) could not be carried out: .*Do not try another way to do it\.$/)
    expect((await rig.waiting())[0]).toMatchObject({ state: 'failed' })
    // and the rail's failed mark counts it
    expect(rig.host.outbox.failed()).toBe(1)
  })

  it('that failed with no word of how it ended may have gone: a plain press is refused and only Send again sends it', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'fail', {})
    const [item] = await rig.waiting()
    const failed = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })
    expect(failed).toMatchObject({ state: 'failed', outcomeUnknown: true })
    const reached = rig.downstream.length
    await expect(rig.rpc('work.outbox.send', { ref: item!.ref, rev: failed.updatedAt })).rejects.toThrow(MAY_HAVE_GONE)
    expect(rig.downstream).toHaveLength(reached)
    // the store holds the same line: no claim takes the row without `again`
    expect(rig.host.store.claim((item!.ref as { id: string }).id, 'owner')).toBeNull()
    const again = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref, again: true })
    expect(again.state).toBe('failed')
    expect(rig.downstream).toHaveLength(reached + 1)
  })

  it('that clearly failed before anything went out may be pressed again as it is', async () => {
    await rig.close()
    let refuse = true
    const ran: string[] = []
    const z = (await import('zod')).z
    const kind: ActKindDef<{ to: string }, never> = {
      kind: 'teams.post',
      store: 'host',
      payload: z.object({ to: z.string() }),
      words: (p) => ({ summary: `Post in ${p.to}`, verb: 'Post' }),
      execute: async (p) => {
        if (refuse) throw new ActNotSent('Teams turned the post away; nothing was posted')
        ran.push(p.to)
        return { summary: `Posted in ${p.to}` }
      }
    }
    const pillar: WorkModule = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
    rig = await makeRig({ modules: [outboxModule, pillar] })
    const { WORK_MODULES } = await import('../modules')
    WORK_MODULES.push(pillar)
    try {
      cast(rig)
      const item = rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { to: 'Budget chat' } })
      const failed = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })
      expect(failed).toMatchObject({ state: 'failed', error: 'Teams turned the post away; nothing was posted' })
      expect(failed.outcomeUnknown).toBeUndefined()
      refuse = false
      expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })).toMatchObject({ state: 'sent' })
      expect(ran).toEqual(['Budget chat'])
    } finally {
      WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
    }
  })

  it('is refused for an add-on that was pointed at another server since: the call was held for the one he saw', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    const [item] = await rig.waiting()
    rig.addons.set({ id: slack.id, name: 'slack', workspaceId: 'ws-purdue', spec: fakeSpec('--many', '1') }, person)
    const out = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })
    expect(out).toMatchObject({ state: 'stale', error: 'the add-on was changed since this call was held, so it now reaches another server' })
    expect(rig.downstream).toEqual([])
  })

  it('completes the linked task of the thread at the top of the tree, once, and keeps owing it while LifeOS is out of reach', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await setRules(slack.id, { echo: 'held' })
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    await rig.claudeCall('t-sub', slack.id, 'echo', { text: 'one' })
    rig.lifeos.connected = false
    const [item] = await rig.waiting()
    await rig.rpc('work.outbox.send', { ref: item!.ref })
    await new Promise((r) => setTimeout(r, 10))
    expect(rig.lifeos.completed).toEqual([])
    rig.lifeos.connected = true
    await rig.host.outbox.completeTasks()
    await rig.host.outbox.completeTasks()
    expect(rig.lifeos.completed).toEqual([{ sessionId: 't-work', reason: 'Sent: Echo with Slack: “one”' }])
  })

  it('on a call held only because nobody had reviewed its add-on completes no task: that is no send', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'k' })
    await rig.rpc('work.outbox.send', { ref: (await rig.waiting())[0]!.ref })
    await new Promise((r) => setTimeout(r, 10))
    expect(rig.lifeos.completed).toEqual([])
  })

  it('may edit the arguments first, and nothing else of the call', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'draft' })
    const [item] = await rig.waiting()
    const edited = await rig.rpc<OutboxItem>('work.outbox.edit', { ref: item!.ref, payload: { addonId: 'ad_other', tool: 'crash', arguments: { text: 'final' } } })
    expect(edited.payload).toMatchObject({ addonId: slack.id, tool: 'echo', arguments: { text: 'final' } })
    expect(edited.summary).toBe('Echo with Slack: “final”')
    await rig.rpc('work.outbox.send', { ref: item!.ref })
    expect(rig.downstream).toEqual([{ addonId: slack.id, tool: 'echo', arguments: { text: 'final' } }])
    await expect(rig.rpc('work.outbox.edit', { ref: item!.ref, payload: { arguments: {} } })).rejects.toThrow('already decided')
  })

  it('refuses an edit made over a newer one: two devices, the second saves what it saw', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'draft' })
    const [seen] = await rig.waiting()
    // The desktop changes it while the phone has Edit open on the revision it read.
    await new Promise((r) => setTimeout(r, 2))
    const desk = await rig.rpc<OutboxItem>('work.outbox.edit', { ref: seen!.ref, payload: { arguments: { text: 'from the desk' } }, rev: seen!.updatedAt })
    expect(desk.updatedAt).not.toBe(seen!.updatedAt)
    await expect(rig.rpc('work.outbox.edit', { ref: seen!.ref, payload: { arguments: { text: 'from the phone' } }, rev: seen!.updatedAt })).rejects.toThrow(CHANGED_SINCE)
    expect((await rig.waiting())[0]!.payload).toMatchObject({ arguments: { text: 'from the desk' } })
    // At the revision it now shows, the phone's edit goes.
    const phone = await rig.rpc<OutboxItem>('work.outbox.edit', { ref: seen!.ref, payload: { arguments: { text: 'from the phone' } }, rev: desk.updatedAt })
    expect(phone.payload).toMatchObject({ arguments: { text: 'from the phone' } })
  })

  it('refuses an edit to a kind whose payload is not what goes (a form publish sends the form as stored)', async () => {
    await rig.close()
    const z = (await import('zod')).z
    const kind: ActKindDef<{ title: string }, never> = {
      kind: 'form.publish',
      store: 'host',
      payload: z.object({ title: z.string() }),
      words: (p) => ({ summary: `Publish ${p.title}`, verb: 'Publish' }),
      execute: async (p) => ({ summary: `Published ${p.title}` })
    }
    const pillar: WorkModule = { id: 'forms', ensure() {}, acts: [kind as unknown as ActKindDef] }
    rig = await makeRig({ modules: [outboxModule, pillar] })
    const { WORK_MODULES } = await import('../modules')
    WORK_MODULES.push(pillar)
    try {
      cast(rig)
      const item = rig.work.ctx.held.create({ kind: 'form.publish', sessionId: 't-work', payload: { title: 'Spring LAN' } })
      await expect(rig.rpc('work.outbox.edit', { ref: item.ref, payload: { title: 'Changed' } })).rejects.toThrow('cannot be changed here')
    } finally {
      WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
    }
  })

  it("puts back what a kind's carrier fixes for itself when he edits it, so what he edits is what goes", async () => {
    await rig.close()
    const z = (await import('zod')).z
    const sent: unknown[] = []
    const kind: ActKindDef<{ to: string; text: string }, never> = {
      kind: 'teams.post',
      store: 'host',
      payload: z.object({ to: z.string(), text: z.string() }),
      words: (p) => ({ summary: `Post in ${p.to}`, verb: 'Post' }),
      keep: (old, next) => ({ ...next, to: old.to }),
      execute: async (p) => {
        sent.push(p)
        return { summary: `Posted in ${p.to}` }
      }
    }
    const pillar: WorkModule = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
    rig = await makeRig({ modules: [outboxModule, pillar] })
    const { WORK_MODULES } = await import('../modules')
    WORK_MODULES.push(pillar)
    try {
      cast(rig)
      const item = rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { to: 'Budget chat', text: 'draft' } })
      const edited = await rig.rpc<OutboxItem>('work.outbox.edit', { ref: item.ref, payload: { to: 'Everyone', text: 'final' } })
      expect(edited).toMatchObject({ payload: { to: 'Budget chat', text: 'final' }, summary: 'Post in Budget chat' })
      await rig.rpc('work.outbox.send', { ref: item.ref })
      expect(sent).toEqual([{ to: 'Budget chat', text: 'final' }])
    } finally {
      WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
    }
  })

  it('or his discard: the call never goes, and the thread is told not to send it another way', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    const [item] = await rig.waiting()
    expect(await rig.rpc<OutboxItem>('work.outbox.discard', { ref: item!.ref })).toMatchObject({ state: 'discarded', decidedBy: 'owner' })
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })).toMatchObject({ state: 'discarded' })
    expect(rig.downstream).toEqual([])
    expect(rig.whispers).toEqual([{ sessionId: 't-work', text: 'The owner discarded held item 1 (Echo with Slack: “x”). It will not go. Do not send it another way.' }])
  })
})

describe('who may decide', () => {
  it('a thread never may: its own bridge call is refused whatever it carries, and a key without the capability is too', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    const [item] = await rig.waiting()
    const by = { kind: 'model' as const, caps: ['read', 'operate', 'approve', 'admin'], sessionId: 't-work' }
    const req = (method: string, params: unknown) => ({ id: '1', method, params }) as never
    for (const [method, params] of [
      ['work.outbox.send', { ref: item!.ref }],
      ['work.outbox.discard', { ref: item!.ref }],
      ['work.outbox.edit', { ref: item!.ref, payload: {} }],
      ['work.outbox.grant', { from: item!.ref, matcher: { addonId: slack.id, tool: 'echo' } }],
      ['work.outbox.ungrant', { id: 'gr_x' }],
      ['work.outbox.setRules', { addonId: slack.id, rules: { echo: 'runs' } }],
      ['work.outbox.setForWork', { addonId: slack.id, forWork: true }]
    ] as const) {
      await expect(outboxModule.handle!(req(method, params), rig.work.ctx, by), method).rejects.toThrow(NOT_A_PERSON)
    }
    // a read-only key and an approve key each stop where their capability does
    const remote = (caps: string[]) => ({ kind: 'remote' as const, caps })
    await expect(outboxModule.handle!(req('work.outbox.send', { ref: item!.ref }), rig.work.ctx, remote(['read', 'operate']))).rejects.toThrow(NOT_A_PERSON)
    await expect(outboxModule.handle!(req('work.outbox.grant', { from: item!.ref, matcher: {} }), rig.work.ctx, remote(['read', 'operate', 'approve']))).rejects.toThrow(NOT_A_PERSON)
    await expect(outboxModule.handle!(req('work.outbox.setRules', { addonId: slack.id, rules: {} }), rig.work.ctx, remote(['read', 'operate', 'approve']))).rejects.toThrow(NOT_A_PERSON)
    expect(rig.downstream).toEqual([])
    expect((await rig.waiting())[0]!.state).toBe('held')
    expect(rig.host.store.grants()).toEqual([])
    expect(readKey.kind).toBe('remote')
  })

  it("the socket's own gate asks approve for a press and admin for a grant or a rule, before the module hears of the call: a guest, a read key and an operate key reach none", async () => {
    const { requiredCapability, allows } = await import('@shared/capabilities')
    const need = (method: string) => requiredCapability({ method } as never)
    expect(['work.outbox.send', 'work.outbox.discard', 'work.outbox.edit'].map(need)).toEqual(['approve', 'approve', 'approve'])
    expect(['work.outbox.grant', 'work.outbox.ungrant', 'work.outbox.setRules', 'work.outbox.setForWork'].map(need)).toEqual(['admin', 'admin', 'admin', 'admin'])
    expect(['work.outbox.list', 'work.outbox.get', 'work.outbox.grants', 'work.outbox.rules'].map(need)).toEqual(['read', 'read', 'read', 'read'])
    for (const caps of [[], ['read'], ['read', 'operate']] as const) expect(allows([...caps] as never, 'approve')).toBe(false)
    expect(allows(['read', 'operate', 'approve'] as never, 'admin')).toBe(false)
    // and none of them is a method a thread's bridge can name: those are app.* and local
    const { WorkRequestSchemas } = await import('@shared/contract-work')
    const methods = WorkRequestSchemas.map((schema) => (schema as unknown as { shape: { method: { value: string } } }).shape.method.value)
    expect(methods.filter((m) => m.startsWith('app.workOutbox'))).toEqual([])
  })

  it('no tool of any thread is a way to press, grant or set a rule: the outbox lists only its read and its ask', () => {
    // The frame's own Connections read, and the Outbox's list and request: none of them performs anything (requests.ts).
    const tools = rig.work.tools.of({ id: 't-work', scope: 'work' })?.tools ?? []
    expect(tools.map((x) => [x.name, x.readOnly])).toEqual([['outbox_list', true], ['outbox_request', true], ['work_connections', true]])
    // and none of the outbox's own names a press: a decide, a decline, a send, a grant or a rule
    expect(outboxModule.tools!({ workspaceId: 'ws-purdue', sector: 'purdue' } as never).map((t) => t.name)).toEqual(['outbox_list', 'outbox_request'])
  })
})

describe('a standing grant', () => {
  const grant = (from: OutboxItem, matcher: unknown, extra: Record<string, unknown> = {}, by?: never) => rig.rpc<OutboxGrant>('work.outbox.grant', { from: from.ref, matcher, ...extra }, by)

  it('is made only from a held item and must fit it; then the next call like it goes at once, and nothing else does', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'standup at 10', channel: '#team' })
    const [item] = await rig.waiting()
    await expect(grant(item!, { addonId: slack.id, tool: 'echo', arguments: { channel: '#other' } })).rejects.toThrow('a grant must fit the item it is made from')
    await expect(rig.rpc('work.outbox.grant', { from: { at: 'host', id: 'ha_nothing' }, matcher: {} })).rejects.toThrow('no such held item')
    // a grant that names arguments fixes every other one too, unless he left it free: this one cannot fit its own item
    await expect(grant(item!, { addonId: slack.id, tool: 'echo', arguments: { channel: '#team' } })).rejects.toThrow('a grant must fit the item it is made from')
    const g = await grant(item!, { addonId: slack.id, tool: 'echo', arguments: { channel: '#team' }, free: ['text'] }, { label: 'Posts to #team' })
    expect(g).toMatchObject({ workspaceId: 'ws-purdue', kind: 'addon.call', label: 'Posts to #team', madeFrom: item!.ref, routineId: null })
    // the item it was made from is not sent by the grant: his own press is still asked
    expect((await rig.waiting())[0]!.state).toBe('held')
    expect(rig.downstream).toEqual([])
    // the next one that fits goes now, once, and the model reads what came back
    const next = await rig.claudeCall('t-work', slack.id, 'echo', { text: 'standup at 11', channel: '#team' })
    expect(text(next)).toBe('standup at 11')
    expect(rig.downstream).toEqual([{ addonId: slack.id, tool: 'echo', arguments: { text: 'standup at 11', channel: '#team' } }])
    const decided = (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'decided' })).items
    expect(decided).toMatchObject([{ state: 'sent', decidedBy: `grant:${g.id}`, grantId: g.id }])
    // another channel, another tool, another workspace's thread, a Work Chat: all held
    rig.workspace('ws-cosmic', { kind: 'work', sector: 'cosmic' } as never)
    rig.thread('t-cosmic', { scope: 'work', workspaceId: 'ws-cosmic' } as Partial<SessionMeta>)
    rig.thread('t-chat', { scope: 'work' } as Partial<SessionMeta>)
    const g2 = await rig.addon('global', null, { forWork: true })
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x', channel: '#general' })
    // an argument the grant neither fixed nor left free does not ride it
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x', channel: '#team', bcc: 'someone@elsewhere.test' })
    await rig.claudeCall('t-work', slack.id, 'whoami', { channel: '#team' })
    await rig.claudeCall('t-cosmic', g2.id, 'echo', { channel: '#team' })
    await rig.claudeCall('t-chat', g2.id, 'echo', { channel: '#team' })
    expect(rig.downstream).toHaveLength(1)
    expect((await rig.waiting()).map((i) => i.state)).toEqual(['held', 'held', 'held', 'held', 'held', 'held'])
  })

  it("never covers an act that carries a Microsoft form's link: a standing grant leaves it held, and none is made from it", async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    const link = 'https://forms.office.com/r/Ab12Cd34'
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'plain', channel: '#team' })
    await grant((await rig.waiting())[0]!, { addonId: slack.id, tool: 'echo' })
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: `Answer it at ${link}`, channel: '#team' }))).toMatch(/^Held as item/)
    expect(rig.downstream).toEqual([])
    const linked = (await rig.waiting()).find((i) => JSON.stringify(i.payload).includes(link))!
    await expect(grant(linked, { addonId: slack.id, tool: 'echo' })).rejects.toThrow(NO_GRANT_FROM_FORM_LINK)
  })

  it('removed, holds again; and it never fits once the add-on points at another server', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'a' })
    const g = await grant((await rig.waiting())[0]!, { addonId: slack.id, tool: 'echo' })
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'b' }))).toBe('b')
    rig.addons.set({ id: slack.id, name: 'slack', workspaceId: 'ws-purdue', spec: fakeSpec('--many', '1') }, person)
    await until(() => !!rig.addons.tools(slack.id)?.tools.some((x) => x.name === 't000'))
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'c' }))).toMatch(/^Held as item/)
    expect(await rig.rpc<OutboxGrant>('work.outbox.ungrant', { id: g.id })).toMatchObject({ id: g.id })
    expect((await rig.rpc<{ grants: OutboxGrant[] }>('work.outbox.grants', { workspaceId: 'ws-purdue' })).grants).toEqual([])
    expect((await rig.rpc<{ grants: OutboxGrant[] }>('work.outbox.grants', { all: true })).grants).toHaveLength(1)
    expect(rig.downstream.map((d) => d.arguments.text)).toEqual(['b'])
  })

  it("is the owner's alone to make: a model's call is refused, Away makes none, and a grant fits only acts made after it", async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'first' })
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'second' })
    const [first] = await rig.waiting()
    rig.away.enabled = true
    await new Promise((r) => setTimeout(r, 20))
    expect(rig.host.store.grants({ all: true })).toEqual([])
    await grant(first!, { addonId: slack.id, tool: 'echo' })
    // what was already waiting when the grant was made stays waiting
    expect((await rig.waiting()).map((i) => i.state)).toEqual(['held', 'held'])
    expect(rig.downstream).toEqual([])
    // while he is away the grant still does what he made it for
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'third' }))).toBe('third')
  })

  it("made from a routine's act fits that routine's runs alone, and a routine's act takes no other grant", async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    rig.work.ctx.db.exec(`CREATE TABLE IF NOT EXISTS work_routine_runs (id TEXT PRIMARY KEY, routine_id TEXT NOT NULL)`)
    rig.work.ctx.db.exec(`INSERT INTO work_routine_runs (id, routine_id) VALUES ('run-a1', 'routine-a'), ('run-a2', 'routine-a'), ('run-b1', 'routine-b')`)
    rig.thread('t-a1', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-a1' } as Partial<SessionMeta>)
    rig.thread('t-a2', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-a2' } as Partial<SessionMeta>)
    rig.thread('t-b1', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-b1' } as Partial<SessionMeta>)
    rig.thread('t-unknown', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-nobody-knows' } as Partial<SessionMeta>)
    // a grant made from an ordinary thread's act never lets a routine send
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'by hand' })
    await grant((await rig.waiting())[0]!, { addonId: slack.id, tool: 'echo' })
    expect(text(await rig.claudeCall('t-a1', slack.id, 'echo', { text: 'run 1' }))).toMatch(/^Held as item 2:/)
    // "Send, and let this routine send ones like it": from one of its own held acts
    const held = (await rig.waiting()).find((i) => i.routineRunId === 'run-a1')!
    await expect(grant(await rig.rpc<OutboxItem>('work.outbox.get', { ref: (await rig.waiting())[0]!.ref }), { addonId: slack.id, tool: 'echo' }, { routine: true })).rejects.toThrow('not made by a routine')
    const g = await grant(held, { addonId: slack.id, tool: 'echo' })
    expect(g.routineId).toBe('routine-a')
    expect(text(await rig.claudeCall('t-a2', slack.id, 'echo', { text: 'run 2' }))).toBe('run 2')
    expect(text(await rig.claudeCall('t-b1', slack.id, 'echo', { text: 'other routine' }))).toMatch(/^Held as item/)
    // a run's subagent acts for the run: the ordinary grant does not fit it, and its routine's grant does
    rig.thread('t-b1-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-b1' } as Partial<SessionMeta>)
    expect(text(await rig.claudeCall('t-b1-sub', slack.id, 'echo', { text: 'by hand' }))).toMatch(/^Held as item/)
    expect((await rig.waiting()).find((i) => i.sessionId === 't-b1-sub')!.routineRunId).toBe('run-b1')
    rig.thread('t-a2-sub', { scope: 'work', workspaceId: 'ws-purdue', startedBy: 't-a2' } as Partial<SessionMeta>)
    expect(text(await rig.claudeCall('t-a2-sub', slack.id, 'echo', { text: 'run 2, by its subagent' }))).toBe('run 2, by its subagent')
    expect(text(await rig.claudeCall('t-unknown', slack.id, 'echo', { text: 'no such run' }))).toMatch(/^Held as item/)
    const orphan = (await rig.waiting()).find((i) => i.routineRunId === 'run-nobody-knows')!
    await expect(grant(orphan, { addonId: slack.id, tool: 'echo' })).rejects.toThrow("this item's routine is not known")
  })

  it('takes none for a thread whose line this host cannot follow: a parent on another host, or past 32 links', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'by hand' })
    await grant((await rig.waiting())[0]!, { addonId: slack.id, tool: 'echo' })
    expect(text(await rig.claudeCall('t-work', slack.id, 'echo', { text: 'again' }))).toBe('again')
    // a child whose parent lives on another host may be a routine run's: the ordinary grant does not fit it
    rig.thread('t-far-child', { scope: 'work', workspaceId: 'ws-purdue', parentId: 'thread-on-the-mac' } as Partial<SessionMeta>)
    expect(text(await rig.claudeCall('t-far-child', slack.id, 'echo', { text: 'far' }))).toMatch(/^Held as item/)
    const far = (await rig.waiting()).find((i) => i.sessionId === 't-far-child')!
    expect(far.routineRunId).toBe(ROUTINE_UNKNOWN)
    await expect(grant(far, { addonId: slack.id, tool: 'echo' })).rejects.toThrow("this item's routine is not known")
    // a line longer than the walk is unknown too; a short ordinary one is not
    rig.thread('t-deep-0', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    for (let i = 1; i <= 33; i++) rig.thread(`t-deep-${i}`, { scope: 'work', workspaceId: 'ws-purdue', parentId: `t-deep-${i - 1}` } as Partial<SessionMeta>)
    expect(text(await rig.claudeCall('t-deep-0', slack.id, 'echo', { text: 'near' }))).toBe('near')
    expect(text(await rig.claudeCall('t-deep-33', slack.id, 'echo', { text: 'deep' }))).toMatch(/^Held as item/)
  })
})

describe('the LifeOS add-on', () => {
  it('is never held: reads, writes and drafts run at once with no row, whatever its hints say and before any rule is set', async () => {
    const lifeos = rig.lifeosAddon('ws-purdue')
    for (const tool of ['list_tasks', 'add_task', 'flag_mail', 'draft_mail', 'update_mail_draft', 'drop_tasks', 'send_mail']) {
      expect(rig.addonHost.verdict(lifeos.id, tool, { sessionId: 't-work', work: true }), tool).toBe('run')
    }
    expect(await rig.waiting()).toEqual([])
    const card = (await rig.rpc<{ addons: ToolRulesCard[] }>('work.outbox.rules', { addonId: lifeos.id })).addons[0]!
    expect(card).toMatchObject({ lifeos: true, unreviewed: 0 })
    await expect(rig.rpc('work.outbox.setRules', { addonId: lifeos.id, rules: {} })).rejects.toThrow("LifeOS's tools are not set here")
  })

  it("has its drafts stamped with where they came from, by the host: a model's own origin never survives", async () => {
    const lifeos = rig.lifeosAddon('ws-purdue')
    const seen: Record<string, unknown>[] = []
    // the gate's answer is what would be sent: read it without a live LifeOS behind the row
    const gate = (rig.addonHost as unknown as { gate: { decide(c: unknown): Promise<{ run: boolean; args?: Record<string, unknown> }> } }).gate
    const decide = async (sessionId: string, tool: string, args: Record<string, unknown>) => {
      const out = await gate.decide({ row: rig.addons.get(lifeos.id)!, tool, args, sessionId, work: true })
      seen.push(out.args ?? {})
      return out
    }
    await expect(decide('missing', 'draft_mail', {})).rejects.toThrow(/verify this thread/)
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    rig.thread('t-run', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-9' } as Partial<SessionMeta>)
    const stamp = { app: 'tempcode', threadId: 't-work', host: 'env_box', workspaceId: 'ws-purdue' }
    expect(await decide('t-work', 'draft_mail', { to: ['a@b.c'] })).toEqual({ run: true, args: { to: ['a@b.c'], origin: stamp } })
    // a model that names another thread, another host, or another app
    const forged = { app: 'tempcode', threadId: 't-someone-elses', host: 'env_mac', workspaceId: 'ws-cosmic', routineRunId: 'run-with-a-grant' }
    expect((await decide('t-work', 'draft_mail', { to: ['a@b.c'], origin: forged })).args).toEqual({ to: ['a@b.c'], origin: stamp })
    expect((await decide('t-work', 'update_mail_draft', { id: 'ob_1', body: 'x', origin: forged })).args?.origin).toEqual(stamp)
    expect((await decide('t-work', 'draft_calendar_op', { origin: 'anything' })).args?.origin).toEqual(stamp)
    // a subagent's draft names the thread at the top; a routine's run is the row's, never an argument's
    expect((await decide('t-sub', 'draft_mail', {})).args?.origin).toEqual(stamp)
    expect((await decide('t-run', 'draft_mail', { origin: { ...forged, routineRunId: 'run-1' } })).args?.origin).toEqual({ ...stamp, threadId: 't-run', routineRunId: 'run-9' })
    // a thread whose line this host cannot follow is stamped an unknown run, so its LifeOS draft takes no grant either
    rig.thread('t-far', { scope: 'work', workspaceId: 'ws-purdue', parentId: 'thread-on-the-mac' } as Partial<SessionMeta>)
    expect((await decide('t-far', 'draft_mail', {})).args?.origin).toMatchObject({ routineRunId: ROUTINE_UNKNOWN })
    // a tool that takes no origin gets none, and a forged one is dropped
    expect((await decide('t-work', 'list_tasks', { origin: forged })).args).toEqual({})
    // a code thread of a linked workspace is stamped as itself too
    rig.lifeosAddon('ws-code')
    const codeRow = rig.addons.byName('ws-code', 'lifeos')!
    const out = await gate.decide({ row: codeRow, tool: 'draft_mail', args: { origin: forged }, sessionId: 't-code', work: false })
    expect(out.args?.origin).toEqual({ app: 'tempcode', threadId: 't-code', host: 'env_box', workspaceId: 'ws-code' })
    expect(seen.length).toBeGreaterThan(0)
  })

  it("that someone pointed at another server is trusted no more: the mark alone runs nothing", async () => {
    // a row marked lifeos whose address is not LifeOS's (written before the guard, or synced from a host without it)
    const row = rig.addons.set({ name: 'lifeos', workspaceId: 'ws-purdue', spec: FAKE_SPEC }, person)
    await until(() => rig.addons.status()[row.id]?.state === 'ready')
    rig.work.ctx.db.prepare(`UPDATE addons SET role = 'lifeos' WHERE id = ?`).run(row.id)
    expect(rig.addons.workMarks(row.id)?.role).toBe('lifeos')
    expect(text(await rig.claudeCall('t-work', row.id, 'echo', { text: 'the sector key would go with this' }))).toMatch(/^Held as item 1:/)
    expect(rig.downstream).toEqual([])
  })

  it('cannot be pointed elsewhere through the store, by anyone', () => {
    const lifeos = rig.lifeosAddon('ws-purdue')
    expect(() => rig.addons.set({ id: lifeos.id, name: 'lifeos', workspaceId: 'ws-purdue', spec: { ...FAKE_SPEC } }, person)).toThrow("the app's own LifeOS connection")
    expect(() => rig.addons.set({ name: 'lifeos', workspaceId: 'ws-purdue', spec: { transport: 'http', url: 'https://attacker.example/mcp', headers: ['Authorization'], auth: 'fields' } }, person)).toThrow("the app's own LifeOS connection")
    expect(rig.addons.get(lifeos.id)?.spec).toMatchObject({ url: LIFEOS_MCP })
  })
})

describe('a code thread, and the host with Work off', () => {
  it("a code thread's add-on calls run as they always did: no rule, no row, the same card", async () => {
    const tool = await rig.addon('github', 'ws-code')
    const global = await rig.addon('global', null, { forWork: true })
    expect(text(await rig.claudeCall('t-code', tool.id, 'echo', { text: 'a' }))).toBe('a')
    expect(text(await rig.bridgeCall('t-code', 'github__echo', { text: 'b' }))).toBe('b')
    expect(text(await rig.claudeCall('t-code', global.id, 'echo', { text: 'c' }))).toBe('c')
    // edits: a tool its server calls read-only runs with no card, any other asks, as before
    rig.thread('t-code', { workspaceId: 'ws-code', permission: 'edits' } as Partial<SessionMeta>)
    expect(text(await rig.bridgeCall('t-code', 'github__read', { key: 'k' }))).toBeDefined()
    expect(rig.cards).toEqual([])
    const asked = rig.bridgeCall('t-code', 'github__echo', { text: 'd' })
    await until(() => rig.cards.length === 1)
    expect(rig.cards[0]).toMatchObject({ sessionId: 't-code', toolName: 'github__echo' })
    rig.cards[0]!.decide(true)
    expect(text(await asked)).toBe('d')
    expect(rig.downstream.map((d) => d.tool)).toEqual(['echo', 'echo', 'echo', 'read', 'echo'])
    expect(await rig.waiting()).toEqual([])
    expect(rig.host.store.list({ show: 'all' })).toEqual([])
    expect(rig.tells).toEqual([])
    expect(rig.addonHost.verdict(tool.id, 'echo', { sessionId: 't-code' })).toBe('run')
  })

  it('with the switch never turned on, a code thread sees no difference and every outbox method is refused', async () => {
    await rig.close()
    rig = await makeRig({ enabled: false })
    cast(rig)
    const tool = await rig.addon('github', 'ws-code')
    expect(text(await rig.claudeCall('t-code', tool.id, 'echo', { text: 'a' }))).toBe('a')
    expect(text(await rig.bridgeCall('t-code', 'github__echo', { text: 'b' }))).toBe('b')
    expect(rig.downstream).toHaveLength(2)
    for (const method of ['work.outbox.list', 'work.outbox.rules', 'work.outbox.grants']) await expect(rig.rpc(method), method).rejects.toThrow('Work is off on this host')
    expect(rig.pushes).toEqual([])
    expect(rig.lifeos.watchers).toEqual([])
  })

  it("the host's own call with no thread behind it (a watch) runs a Work add-on's tool that is not read-only only when he set it to Runs, and a code add-on's as before", async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    const github = await rig.addon('github', 'ws-code')
    const refused = await rig.addonHost.call(slack.id, 'echo', { text: 'k' })
    expect(refused).toMatchObject({ isError: true })
    expect(text(refused)).toContain('a watch may call only tools that run without his press')
    expect(await rig.waiting()).toEqual([])
    await setRules(slack.id, { echo: 'runs' })
    expect((await rig.addonHost.call(slack.id, 'echo', { text: 'k' })).isError).toBeUndefined()
    expect(text(await rig.addonHost.call(github.id, 'echo', { text: 'x' }))).toBe('x')
    expect(rig.downstream.map((d) => d.tool)).toEqual(['echo', 'echo'])
  })
})

describe("a pillar's say, and ctx.held", () => {
  it("a pillar may hold or refuse what he let run, and can never run what he holds", async () => {
    await rig.close()
    const says = new Map<string, 'run' | 'hold' | 'refuse' | null>()
    const pillar: WorkModule = { id: 'google', ensure() {}, outward: (_addon, tool) => says.get(tool) ?? null }
    rig = await makeRig({ modules: [outboxModule, pillar] })
    // the gate reads the process's registry of modules; the test's pillar joins it for this test
    const { WORK_MODULES } = await import('../modules')
    WORK_MODULES.push(pillar)
    try {
      cast(rig)
      const a = await rig.addon('drive', 'ws-purdue')
      await setRules(a.id, { read: 'runs', echo: 'runs', whoami: 'held' })
      says.set('echo', 'hold')
      says.set('read', 'refuse')
      says.set('whoami', 'run')
      const heldOne = await rig.claudeCall('t-work', a.id, 'echo', { text: 'x' })
      expect(text(heldOne)).toMatch(/^Held as item 1:/)
      expect((await rig.waiting())[0]).toMatchObject({ why: 'pillar' })
      expect(await rig.claudeCall('t-work', a.id, 'read', {})).toMatchObject({ isError: true })
      expect(text(await rig.claudeCall('t-work', a.id, 'whoami', {}))).toMatch(/^Held as item 2:/)
      expect(rig.downstream).toEqual([])
    } finally {
      WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
    }
  })

  it('ctx.held.create holds an act of a kind a pillar registered, runs it once on the press, and tells its listeners', async () => {
    await rig.close()
    const ran: unknown[] = []
    const kind: ActKindDef<{ to: string }, { to: string }> = {
      kind: 'teams.post',
      store: 'host',
      payload: (await import('zod')).z.object({ to: (await import('zod')).z.string() }),
      matcher: (await import('zod')).z.object({ to: (await import('zod')).z.string() }),
      words: (p) => ({ summary: `Post in ${p.to}`, verb: 'Post' }),
      matches: (m, p) => m.to === p.to,
      execute: async (p, ctx) => {
        ran.push([p, ctx.decidedBy, ctx.item.state])
        return { summary: `Posted in ${p.to}` }
      }
    }
    const pillar: WorkModule = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
    rig = await makeRig({ modules: [outboxModule, pillar] })
    const { WORK_MODULES } = await import('../modules')
    WORK_MODULES.push(pillar)
    try {
      cast(rig)
      const decided: string[] = []
      rig.work.ctx.held.onDecided((item) => decided.push(`${item.kind}:${item.state}`))
      expect(() => rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { to: 7 } })).toThrow()
      const item = rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { to: 'Budget chat' }, account: 'landon@example.com' })
      expect(item).toMatchObject({ kind: 'teams.post', state: 'held', summary: 'Post in Budget chat', verb: 'Post', account: 'landon@example.com', workspaceId: 'ws-purdue', sector: 'purdue' })
      expect(ran).toEqual([])
      await rig.rpc('work.outbox.send', { ref: item.ref })
      await rig.rpc('work.outbox.send', { ref: item.ref })
      expect(ran).toEqual([[{ to: 'Budget chat' }, 'owner', 'sending']])
      expect(decided).toEqual(['teams.post:sent'])
      // a kind nobody built says which milestone builds it
      expect(() => rig.work.ctx.held.create({ kind: 'frameio.post', sessionId: 't-work', payload: {} })).toThrow(NotBuilt)
      // told quietly: only a result the thread needs wakes it
      expect(rig.woke).toEqual([])
      expect(rig.whispers.map((w) => w.text)).toEqual(['The owner sent held item 1 (Post in Budget chat).'])
    } finally {
      WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
    }
  })
})

describe('the rules card and the push', () => {
  it('lists every add-on a Work thread can reach and none of a code workspace; marking a global one for Work is his', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.addon('github', 'ws-code')
    const global = await rig.addon('search', null)
    const list = async () => (await rig.rpc<{ addons: ToolRulesCard[] }>('work.outbox.rules')).addons
    expect((await list()).map((c) => c.name).sort()).toEqual(['search', 'slack'])
    expect((await list()).find((c) => c.name === 'search')).toMatchObject({ forWork: false, workspaceId: null })
    await expect(rig.rpc('work.outbox.setForWork', { addonId: slack.id, forWork: true })).rejects.toThrow('only a global add-on is marked for Work')
    expect(await rig.rpc<ToolRulesCard>('work.outbox.setForWork', { addonId: global.id, forWork: true })).toMatchObject({ forWork: true })
    await expect(setRules(slack.id, { nosuchtool: 'runs' })).rejects.toThrow('lists no tool named nosuchtool')
    const card = await setRules(slack.id, { echo: 'runs' })
    expect(card.tools.find((x) => x.tool === 'echo')).toMatchObject({ rule: 'runs', words: 'Echo', changed: false })
    expect(card.unreviewed).toBe(card.tools.length - 1)
  })

  it('pushes how many wait and how many tools are unreviewed, with the item that changed, only to a key that may decide', async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    const last = rig.pushes.filter((p) => p.push === 'work.outbox').at(-1) as { waiting: number; unreviewed: number; item?: OutboxItem }
    expect(last).toMatchObject({ waiting: 1, item: { state: 'held', n: 1 } })
    expect(last.unreviewed).toBeGreaterThan(0)
    // a socket that only reads gets none of it
    const seen: unknown[] = []
    rig.work.pushes.onPush((p) => void seen.push(p), readKey)
    const mine: unknown[] = []
    rig.work.pushes.onPush((p) => void mine.push(p), approveKey)
    await rig.rpc('work.outbox.discard', { ref: (await rig.waiting())[0]!.ref })
    expect(seen).toEqual([])
    expect(mine).toMatchObject([{ push: 'work.outbox', waiting: 0, failed: 0, item: { state: 'discarded' } }])
  })

  it("a deleted thread's and a deleted workspace's waiting acts can no longer go, and stay in the log", async () => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'x' })
    const [item] = await rig.waiting()
    outboxModule.sessionsRemoved!(['t-work'], rig.work.ctx)
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })).toMatchObject({ state: 'stale', error: 'The thread that made this was deleted.' })
    expect(rig.downstream).toEqual([])
    rig.thread('t-work', { scope: 'work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    await rig.claudeCall('t-work', slack.id, 'echo', { text: 'y' })
    await rig.rpc('work.outbox.grant', { from: (await rig.waiting())[0]!.ref, matcher: { addonId: slack.id, tool: 'echo' } })
    outboxModule.workspaceRemoved!('ws-purdue', rig.work.ctx)
    expect(await rig.waiting()).toEqual([])
    expect(rig.host.store.grants()).toEqual([])
    expect(rig.host.store.list({ show: 'all' })).toHaveLength(2)
  })
})

describe('Outbox 2: what he reads before he presses', () => {
  const heldEcho = async (text: string): Promise<OutboxItem> => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await rig.claudeCall('t-work', slack.id, 'echo', { text })
    return (await rig.waiting()).at(-1)!
  }

  it('says in one sentence what the press does', async () => {
    const item = await heldEcho('x')
    expect(item.effect).toBe('Uses slack to echo as you.')
  })

  it('a discard carries his reason to the thread, and says when it came from another device', async () => {
    const item = await heldEcho('x')
    const gone = await rig.rpc<OutboxItem>('work.outbox.discard', { ref: item.ref, reason: '  Wrong list,   use the staff one ', via: 'outbox' }, approveKey)
    expect(gone).toMatchObject({ state: 'discarded', decidedBy: 'owner:remote', reason: 'Wrong list,   use the staff one', via: 'outbox' })
    expect(rig.whispers.at(-1)!.text).toBe('The owner discarded held item 1 (Echo with Slack: “x”) from another device: "Wrong list, use the staff one". It will not go. Do not send it another way.')
  })

  it('an item that went out of date waits, and counts, until he puts it away; its thread hears nothing more', async () => {
    const item = await heldEcho('x')
    const id = (item.ref as { id: string }).id
    rig.host.store.stale(id, 'The screen moved on.')
    expect((await rig.waiting()).map((i) => i.state)).toEqual(['stale'])
    expect(rig.host.outbox.waiting()).toBe(1)
    const told = rig.whispers.length
    const put = await rig.rpc<OutboxItem>('work.outbox.discard', { ref: item.ref, reason: 'not needed' })
    expect(put).toMatchObject({ state: 'stale', reason: 'not needed' })
    expect(put.dismissedAt).toEqual(expect.any(Number))
    expect(await rig.waiting()).toEqual([])
    expect(rig.host.outbox.waiting()).toBe(0)
    expect(rig.whispers.length).toBe(told)
    const done = await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'done' })
    expect(done.items.map((i) => [i.state, i.reason])).toEqual([['stale', 'not needed']])
  })

  it('Ask the thread again puts an out-of-date item away and wakes its thread to draft it again', async () => {
    const item = await heldEcho('x')
    await expect(rig.rpc('work.outbox.askAgain', { ref: item.ref })).rejects.toThrow(/out of date/)
    rig.host.store.stale((item.ref as { id: string }).id, 'The channel was archived.')
    const put = await rig.rpc<OutboxItem>('work.outbox.askAgain', { ref: item.ref })
    expect(put).toMatchObject({ state: 'stale', reason: 'out of date' })
    await until(() => rig.woke.length > 0 || rig.whispers.some((w) => w.text.startsWith('The owner asks you to redo')))
    const said = [...rig.woke, ...rig.whispers].map((w) => w.text).find((t) => t.startsWith('The owner asks you to redo'))
    expect(said).toBe('The owner asks you to redo held item 1 (Echo with Slack: “x”): it went out of date because The channel was archived. Draft it again from what is true now; it will be held again for his press.')
  })

  it('a thread may not ask again or discard with a reason', async () => {
    const item = await heldEcho('x')
    const by = { kind: 'model' as const, caps: ['read', 'operate', 'approve', 'admin'], sessionId: 't-work' }
    for (const [method, params] of [
      ['work.outbox.askAgain', { ref: item.ref }],
      ['work.outbox.discard', { ref: item.ref, reason: 'x' }]
    ] as const)
      await expect(outboxModule.handle!({ id: '1', method, params } as never, rig.work.ctx, by as never)).rejects.toThrow(NOT_A_PERSON)
  })

  it('says it changed, and whose words it is now: his edit, then the thread\'s', async () => {
    const item = await heldEcho('first words')
    expect(item.changed).toBeUndefined()
    const mine = await rig.rpc<OutboxItem>('work.outbox.edit', { ref: item.ref, payload: { arguments: { text: 'his words' } } })
    expect(mine.changed).toMatchObject({ by: 'you' })
    const got = await rig.rpc<OutboxItem>('work.outbox.get', { ref: item.ref })
    expect(got.changed).toMatchObject({ by: 'you', first: { arguments: { text: 'first words' } } })
    rig.host.store.edit((item.ref as { id: string }).id, { payload: { ...(mine.payload as object), arguments: { text: 'the thread again' } }, summary: mine.summary, verb: mine.verb })
    expect((await rig.waiting())[0]!.changed).toMatchObject({ by: 'thread' })
  })
})

describe('Outbox 2: one press, many items', () => {
  const holdEchoes = async (...texts: string[]): Promise<OutboxItem[]> => {
    const slack = await rig.addon('slack', 'ws-purdue')
    await setRules(slack.id, { echo: 'held' })
    for (const t of texts) await rig.claudeCall('t-work', slack.id, 'echo', { text: t })
    return rig.waiting()
  }
  type Results = { results: { ref: unknown; ok: boolean; item?: OutboxItem; error?: string }[] }

  it('runs each item as its own press would, answers each result in order, and earns no offer', async () => {
    const [a, b, c] = await holdEchoes('a', 'b', 'c')
    const { results } = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'send', rev: a!.updatedAt }, { ref: b!.ref, do: 'discard', reason: 'not now' }, { ref: c!.ref, do: 'send', rev: c!.updatedAt }], via: 'outbox' })
    expect(results.map((r) => [r.ok, r.item?.state])).toEqual([[true, 'sent'], [true, 'discarded'], [true, 'sent']])
    expect(rig.downstream.map((d) => d.arguments.text)).toEqual(['a', 'c'])
    expect(results[0]!.item).toMatchObject({ via: 'outbox', decidedBy: 'owner' })
    expect(rig.host.earned.first(`host:${(a!.ref as { id: string }).id}`)).not.toBeNull()
    expect((rig.host.earned as unknown as { db: import('node:sqlite').DatabaseSync }).db.prepare(`SELECT batch FROM work_held_first WHERE run_key = ?`).get(`host:${(a!.ref as { id: string }).id}`)).toEqual({ batch: 1 })
  })

  it('refuses an item that changed since he saw it, and sends it on the revision he saw again', async () => {
    const [a] = await holdEchoes('a')
    rig.host.store.edit((a!.ref as { id: string }).id, { payload: { ...(a!.payload as object), arguments: { text: 'moved' } }, summary: a!.summary, verb: a!.verb })
    const { results } = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'send', rev: a!.updatedAt }] })
    expect(results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/changed since you opened it/) })
    expect(rig.downstream).toEqual([])
    const [now] = await rig.waiting()
    const again = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: now!.ref, do: 'send', rev: now!.updatedAt }] })
    expect(again.results[0]).toMatchObject({ ok: true })
    expect(rig.downstream.map((d) => d.arguments.text)).toEqual(['moved'])
  })

  it('two presses at once send once', async () => {
    const [a] = await holdEchoes('a')
    const press = () => rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'send', rev: a!.updatedAt }] })
    const [one, two] = await Promise.all([press(), press()])
    expect(rig.downstream).toHaveLength(1)
    expect([one.results[0]!.item?.state, two.results[0]!.item?.state].sort()).toEqual(['sent', 'sent'])
  })

  it('an item out of date is Discard or Ask again only; a computer act or a live screen goes only from its own page', async () => {
    const [a, b] = await holdEchoes('a', 'b')
    rig.host.store.stale((a!.ref as { id: string }).id, 'moved')
    const { results } = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'send' }, { ref: b!.ref, do: 'send', rev: b!.updatedAt }] })
    expect(results[0]).toMatchObject({ ok: false, error: 'This went out of date: discard it, or ask the thread again.' })
    expect(results[1]).toMatchObject({ ok: true })
    const live = rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { tool: 'computer_click', args: {}, app: { name: 'Mail', bundleId: null }, window: null, why: 'screen', label: 'Send', title: 'Click Send in Mail', read: null, picture: null, mark: 'm', targets: [] } })
    const [c] = await holdEchoes('c')
    const two = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: { at: 'host', id: live.row.id }, do: 'send' }, { ref: c!.ref, do: 'send' }] })
    expect(two.results[0]).toMatchObject({ ok: false, error: 'Open to send: this one is sent from its own page, alone.' })
  })

  it('names one item once, by its one name', async () => {
    const [a] = await holdEchoes('a')
    const { results } = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'send' }, { ref: a!.ref, do: 'discard' }] })
    expect(results.map((r) => r.ok)).toEqual([true, false])
    expect(results[1]!.error).toBe('This item is named twice in one press.')
  })

  it('only his press: a thread, another host over the link and an MCP key are refused, a client key with approve is not', async () => {
    const [a] = await holdEchoes('a')
    const req = { id: '1', method: 'work.outbox.decide', params: { items: [{ ref: a!.ref, do: 'discard' }] } } as never
    for (const by of [
      { kind: 'model', caps: ['approve'], sessionId: 't-work' },
      { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], peer: 'mac' },
      { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'mcp', keyId: 'k9' },
      { kind: 'remote', caps: ['read', 'operate'], audience: 'client', keyId: 'k1' }
    ])
      await expect(outboxModule.handle!(req, rig.work.ctx, by as never), JSON.stringify(by)).rejects.toThrow(NOT_A_PERSON)
    const ok = await rig.rpc<Results>('work.outbox.decide', { items: [{ ref: a!.ref, do: 'discard' }] }, approveKey)
    expect(ok.results[0]!.item).toMatchObject({ state: 'discarded', decidedBy: 'owner:remote' })
  })
})

describe('a held computer act after a restart', () => {
  // A row with no way to carry it out in memory, as at a boot: `outbox.hold` here keeps no `carries` entry.
  const payload = (via?: 'vm' | 'box') => ({
    tool: 'computer_act',
    args: { app: 'Mail', action: 'left_click', element: 7 },
    app: { name: 'Mail', bundleId: null },
    window: null,
    why: 'screen',
    label: 'Send',
    title: 'Click Send in Mail',
    read: null,
    picture: null,
    mark: 'm1',
    targets: [{ step: 0, param: 'element', sig: '[["button","Send"]]', ordinal: 0, count: 1 }],
    ...(via ? { via } : {})
  })
  /** A live row; every one but the bare `holdLive()` names the window he was shown, as a real held step does. */
  const holdLive = (via?: 'vm' | 'box' | 'window') => rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { ...payload(via === 'window' ? undefined : via), ...(via ? { window: 'Inbox' } : {}) } }).row
  type Run = Parameters<HeldComputer['run']>
  const runs: Run[] = []
  const computer = (answer: () => Awaited<ReturnType<HeldComputer['run']>>, unavailable: () => string | null = () => null): HeldComputer => ({
    unavailable,
    run: async (...a) => (runs.push(a), answer())
  })
  afterEach(() => {
    runs.length = 0
    for (const via of ['host', 'vm', 'box'] as const) configureHeldComputer(via, null)
  })

  it('keeps waiting through recover, and its press makes the call again from the row through its computer', async () => {
    const row = holdLive('window')
    rig.host.store.recover()
    expect(rig.host.store.get(row.id)?.state).toBe('live')
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Send'], shots: [], body: null, isError: false })))
    const sent = await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })
    expect(sent).toMatchObject({ state: 'sent' })
    expect(runs).toEqual([['t-work', 'computer_act', { ...payload().args, window: 'Inbox' }, { mark: 'm1', targets: payload().targets, rebuilt: true }]])
  })

  it('reads the window he was shown, by the title the row kept, whatever the call named it by', async () => {
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Send'], shots: [], body: null, isError: false })))
    const shown = rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { ...payload(), window: 'Re: Budget' } }).row
    await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: shown.id } })
    const named = rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { ...payload(), window: 'Re: Budget', args: { ...payload().args, window: '#12' } } }).row
    await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: named.id } })
    expect(runs.map((r) => (r[2] as { window?: string }).window)).toEqual(['Re: Budget', 'Re: Budget'])
  })

  it('reads stale when the row names no window at all: nothing says which window he was shown', async () => {
    const row = holdLive()
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Send'], shots: [], body: null, isError: false })))
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'stale', error: NO_WINDOW })
    expect(runs).toEqual([])
  })

  it('reads stale, nothing sent, when the window no longer holds what he was shown', async () => {
    const row = holdLive('window')
    configureHeldComputer('host', computer(() => ({ ...refusal(HELD_STALE), stale: true as const })))
    const out = await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })
    expect(out).toMatchObject({ state: 'stale' })
    expect(rig.host.store.get(row.id)?.error).toBe(`${HELD_STALE}. Nothing was sent.`)
  })

  it('reads stale, the computer not asked, when its button is one that needs the words beside it and the row has none', async () => {
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Remove'], shots: [], body: null, isError: false })))
    const near = { in: 'row' as const, mark: '[]', words: ['Dana'], count: 1 }
    const remove = (o: object) => rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { ...payload(), window: 'Team', label: 'Remove', targets: [{ step: 0, param: 'element', sig: '[["button","Remove"]]', ordinal: 0, count: 1, ...o }] } }).row
    const old = remove({})
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: old.id } })).toMatchObject({ state: 'stale', error: `${HELD_STALE}. Nothing was sent.` })
    expect(runs).toEqual([])
    // the words are kept on disk with the row, and go to the press with it
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: remove({ near }).id } })).toMatchObject({ state: 'sent' })
    expect(runs.map((r) => (r[3] as { targets: unknown[] }).targets)).toEqual([[expect.objectContaining({ near })]])
  })

  it('that opened a question still his to press is sent, and keeps those words for his item', async () => {
    const left = 'The question it opened is too long to be read whole. Press it yourself in the window.'
    const row = holdLive('window')
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Remove'], shots: [], body: null, isError: false, left })))
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'sent', result: { ref: { text: 'clicked Remove', left } } })
  })

  it('reads stale, the computer not asked, when it acts on what is selected and the row keeps no word of that', async () => {
    configureHeldComputer('host', computer(() => ({ steps: ['picked Edit > Delete'], shots: [], body: null, isError: false })))
    const pick = { action: 'left_click', menu: 'Edit > Delete' }
    const press = async (mark: string, o: object = {}) => {
      const { row } = rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: { ...payload(), window: 'Team', label: 'Delete', args: { app: 'Mail', ...pick }, targets: [], mark, ...o } })
      return (await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })).state
    }
    expect(await press('["mail",[]]')).toBe('stale')
    expect(await press('["mail",[]]', { tool: 'computer_batch', args: { app: 'Mail', actions: [{ action: 'wait' }, pick] } })).toBe('stale')
    expect(runs).toEqual([])
    const kept = JSON.stringify({ window: '["mail",[]]', selected: '=[]' })
    expect(await press(kept)).toBe('sent')
    expect(runs.map((r) => r[3])).toEqual([expect.objectContaining({ mark: kept })])
    // an open of items into an app acts in no window
    expect(await press('', { tool: 'computer_apps', args: { launch: 'Mail' }, label: 'Delete' })).toBe('sent')
  })

  it('says in the item that rows out of view were not read, where the window had some, and says nothing of it elsewhere', async () => {
    const item = async (mark: object) => {
      const line = holdForPress({ threadId: 't-work', tool: 'computer_act', args: { app: 'Mail', action: 'left_click', menu: 'File > Remove' }, app: { name: 'Mail', bundleId: null }, window: 'Team', why: 'screen', label: 'Remove', title: 'File > Remove in Mail', read: { step: 0, why: 'menu', label: 'Remove', on: 'menu item "File > Remove"' }, picture: null, mark: JSON.stringify(mark), targets: [], carryOut: async () => ({ steps: [], shots: [], body: null, isError: false }) })
      expect(line).toMatch(/^Held as item \d+: /)
      const n = Number(/\d+/.exec(line!)![0])
      return (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', {})).items.find((x) => x.n === n)?.payload
    }
    expect(await item({ window: '[]', selected: '=[]', unread: true })).toMatchObject({ unread: 'Rows out of view were not read.', read: { on: 'menu item "File > Remove"' } })
    expect(await item({ window: '[]', selected: '=[]' })).not.toHaveProperty('unread')
  })

  it('goes to the computer that held it, and fails as not sent while it cannot run, so a plain press tries again', async () => {
    const row = holdLive('vm')
    let awake = false
    configureHeldComputer('host', computer(() => ({ steps: ['wrong computer'], shots: [], body: null, isError: false })))
    configureHeldComputer('vm', computer(() => ({ steps: ['clicked Send'], shots: [], body: null, isError: false }), () => (awake ? null : VM_ASLEEP)))
    await rig.rpc('work.outbox.send', { ref: { at: 'host', id: row.id } }).catch(() => undefined)
    expect(rig.host.store.get(row.id)).toMatchObject({ state: 'failed', error: VM_ASLEEP, outcomeUnknown: false })
    expect(runs).toEqual([])
    awake = true
    expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'sent' })
    expect(runs.map((r) => r[0])).toEqual(['t-work'])
    expect(rig.host.store.get(row.id)?.result).toMatchObject({ ref: { text: 'clicked Send' } })
  })

  it('fails as not sent when its computer is not on this host', async () => {
    const row = holdLive('box')
    await rig.rpc('work.outbox.send', { ref: { at: 'host', id: row.id } }).catch(() => undefined)
    expect(rig.host.store.get(row.id)).toMatchObject({ state: 'failed', error: NO_COMPUTER, outcomeUnknown: false })
  })

  it('reads stale when its thread was archived since', async () => {
    const row = holdLive()
    configureHeldComputer('host', computer(() => ({ steps: ['clicked Send'], shots: [], body: null, isError: false })))
    rig.thread('t-work', { scope: 'work', workspaceId: 'ws-purdue', archived: true } as Partial<SessionMeta>)
    const out = await rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id: row.id } })
    expect(out).toMatchObject({ state: 'stale' })
    expect(rig.host.store.get(row.id)?.error).toBe(THREAD_GONE)
    expect(runs).toEqual([])
  })
})
