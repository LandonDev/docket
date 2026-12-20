import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { Principal } from '@shared/capabilities'
import { DEFAULT_RULES } from '@shared/rulesValues'
import { DEFAULT_STANDING, changeLine, standingBlock, type EffectiveRules } from '@shared/standingRules'
import { addLine, batchShare, emptyPage, masterPlaybookBlock, pageBase, readPage, type PlaybookPage } from '@shared/playbook/page'
import { BATCH_SHARE, MASTER_SHARE, utf8Bytes } from '@shared/playbook/share'
import { floorStep, raiseStart, withFloor } from '@shared/playbook/floor'
import { MasterRules } from '../masterRules'
import { HEARD_PREFIX, PlaybookPages } from './pages'
import { PLAYBOOK_NOT_HIM, playbookPressRefusal } from './press'
import { policyRefusal, policyRow } from '@shared/syncPolicy'

const line = (text: string, reach: 'master' | 'batch' = 'batch', id = text): PlaybookPage['lines'][number] => ({ id, text, reach, addedAt: 1 })
const page = (lines: PlaybookPage['lines'], rest: Partial<PlaybookPage> = {}): PlaybookPage => ({ lines, ...rest })
const OPUS = { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } as const

describe('an empty page changes no byte', () => {
  it('lays nothing under the chain and gives a master no block', () => {
    expect(pageBase(null, null)).toEqual(DEFAULT_STANDING)
    expect(pageBase({ lines: [] }, null)).toEqual(DEFAULT_STANDING)
    expect(masterPlaybookBlock(null, null)).toBe('')
    expect(masterPlaybookBlock({ lines: [] }, { lines: [] })).toBe('')
    expect(readPage({ lines: [] })).toBeNull()
  })

  it('leaves a batch thread\'s block and a change line as they read without the field', () => {
    const rules: EffectiveRules = { ...DEFAULT_STANDING, recipe: { implementer: OPUS }, lines: ['Ship small.'] }
    const { his: _his, ...older } = rules
    expect(standingBlock({ ...rules, his: [] }, { batch: true })).toBe(standingBlock(older as EffectiveRules, { batch: true }))
    expect(changeLine(null, { ...rules, his: [] })).toBe(changeLine(null, older as EffectiveRules))
    expect(changeLine(older as EffectiveRules, { ...rules, his: [] })).toBe('')
  })
})

describe('his page under every master', () => {
  const everywhere = page([line('UI gets a look first.'), line('Masters plan before they start.', 'master')], { recipe: { implementer: OPUS }, review: { opus: 9, sol: 0, rounds: 10 } })
  const here = page([line('Run the guards before landing.')], { tests: 'suite' })

  it('sets the rules of both levels, the workspace\'s winning, and keeps his batch lines apart', () => {
    const base = pageBase(everywhere, here)
    expect(base.recipe.implementer).toEqual(OPUS)
    expect(base.review).toEqual({ opus: 9, sol: 0, rounds: 10 })
    expect(base.tests).toBe('suite')
    expect(base.his).toEqual(['UI gets a look first.', 'Run the guards before landing.'])
    expect(base.lines).toEqual([])
  })

  it('a batch thread reads his lines first, ahead of the master\'s rules', () => {
    const block = standingBlock({ ...pageBase(everywhere, here), lines: ['The master\'s own line.'] })
    const at = (s: string): number => block.indexOf(s)
    expect(at('UI gets a look first.')).toBeGreaterThan(0)
    expect(at('UI gets a look first.')).toBeLessThan(at('Models'))
    expect(at('The master\'s own line.')).toBeGreaterThan(at('Models'))
    expect(block).not.toContain('Masters plan before they start.')
  })

  it('a master reads the rules his page sets and every line, both reaches', () => {
    const block = masterPlaybookBlock(everywhere, here)
    expect(block.startsWith('## His playbook')).toBe(true)
    expect(block).toContain('Masters plan before they start.')
    expect(block).toContain('UI gets a look first.')
    expect(block).toContain('Run the guards before landing.')
    expect(block).toContain('implementer claude-opus-5-5 high 1M')
    expect(block).toContain('Tests: run the whole suite')
    // The ask setting was not set by his page: the master is not told the default.
    expect(block).not.toContain('Questions:')
  })

  it('holds a master\'s share to 2,048 bytes and a thread\'s to 1,024, counting the lines left out', () => {
    const many = page(Array.from({ length: 30 }, (_, i) => line(`${'Line '.repeat(20)}${i}`)))
    const block = masterPlaybookBlock(many, null)
    expect(utf8Bytes(block)).toBeLessThanOrEqual(MASTER_SHARE)
    expect(block).toMatch(/\(and \d+ more lines of his, on his playbook page\)$/)
    expect(block).toContain(`${'Line '.repeat(20)}0`)
    const share = batchShare(many.lines.map((l) => l.text))
    expect(utf8Bytes(share.map((l) => `- ${l}`).join('\n'))).toBeLessThanOrEqual(BATCH_SHARE)
    expect(share.at(-1)).toMatch(/more lines of his/)
  })
})

describe('the chain on the host', () => {
  const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
    ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: id, projectId: 'p', threadType: 'implementation', ...patch }) as SessionMeta

  function world(pages: { everywhere: PlaybookPage | null }) {
    const sessions = new Map<string, SessionMeta>([meta('m', { isMaster: true }), meta('a', { masterId: 'm' }), meta('s', { masterId: 'm', isMaster: true }), meta('c', { masterId: 's' })].map((s) => [s.id, s]))
    const settings = new Map<string, string>()
    const rules = new MasterRules({
      getSession: (id) => sessions.get(id) ?? null,
      getSetting: (key) => settings.get(key) ?? null,
      setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
      batchChildren: (masterId) => [...sessions.values()].filter((s) => !s.parentId && s.masterId === masterId),
      childrenOf: () => [],
      hasUserText: () => true,
      live: () => [],
      whisperLive: async () => true,
      pageBase: () => pageBase(pages.everywhere, null)
    })
    return { sessions, settings, rules, pages }
  }

  it('a master\'s own rules win over his page; its own lines never drop his', () => {
    const w = world({ everywhere: page([line('UI gets a look first.')], { recipe: { implementer: OPUS } }) })
    const fable = { model: 'claude-fable-5-2', reasoning: 'high' } as const
    w.sessions.set('m', { ...w.sessions.get('m')!, threadRules: { standing: { recipe: { implementer: fable }, lines: ['Mine.'] } } })
    const eff = w.rules.effectiveOf('m')
    expect(eff.recipe.implementer).toEqual(fable)
    expect(eff.lines).toEqual(['Mine.'])
    expect(eff.his).toEqual(['UI gets a look first.'])
    // A sub-master reads it through its master's chain.
    expect(w.rules.effectiveOf('s').his).toEqual(['UI gets a look first.'])
    expect(w.rules.blockFor(w.sessions.get('c')!)).toContain('UI gets a look first.')
  })

  it('a change of his page is owed to each batch thread once', () => {
    const w = world({ everywhere: null })
    w.rules.pageChanged(() => (w.pages.everywhere = page([line('UI gets a look first.')])), ['m', 's'])
    const told = w.rules.catchUp('a')
    expect(told).toContain('UI gets a look first.')
    w.rules.told('a')
    expect(w.rules.catchUp('a')).toBe('')
    w.rules.pageChanged(() => (w.pages.everywhere = null), ['m', 's'])
    expect(w.rules.catchUp('a')).toContain('No longer a rule: "UI gets a look first."')
  })
})

describe('a master hears its page once', () => {
  function pages() {
    const settings = new Map<string, string>()
    const p = new PlaybookPages({
      getSetting: (key) => settings.get(key) ?? null,
      setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
      setSynced: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
      workspaceOf: () => 'ws1',
      isWork: () => false
    })
    return { settings, p }
  }
  const master = { id: 'm', isMaster: true } as SessionMeta

  it('reads it in its prompt, hears a change once, and nothing when nothing moved', () => {
    const { settings, p } = pages()
    expect(p.block(master)).toBe('')
    expect(settings.has(`${HEARD_PREFIX}m`)).toBe(false)
    expect(p.catchUp(master)).toBeNull()
    p.set(null, page([line('UI gets a look first.')]))
    const first = p.catchUp(master)!
    expect(first.text).toContain('His playbook, as it stands:')
    first.heard()
    expect(p.catchUp(master)).toBeNull()
    p.set('ws1', page([line('Here only.')]))
    const second = p.catchUp(master)!
    expect(second.text).toContain('He changed his playbook')
    expect(second.text).toContain('Here only.')
    // A prompt built with the block carries it: the send that goes with it tells nothing more, and marks it read once
    // handed over. A prompt built and never sent leaves the page owed.
    p.set(null, page([line('UI gets a look first.'), line('Second.')]))
    p.block(master)
    const withPrompt = p.catchUp(master)!
    expect(withPrompt.text).toBe('')
    expect(p.catchUp(master)!.text).toBe('')
    withPrompt.heard()
    expect(p.catchUp(master)).toBeNull()
    p.set(null, page([line('Third.')]))
    p.block(master)
    // The prompt was never sent; the page moved again: the next send tells it whole.
    p.set(null, page([line('Fourth.')]))
    expect(p.catchUp(master)!.text).toContain('Fourth.')
    p.forget('m')
    expect(p.catchUp(master)!.text).toContain('as it stands')
  })

  it('stores a page that holds nothing as nothing', () => {
    const { settings, p } = pages()
    p.set(null, { lines: [] })
    expect(settings.has('playbook')).toBe(false)
    expect(emptyPage(p.get(null))).toBe(true)
  })
})

describe('only his press writes it', () => {
  it("a given or managed computer's link can never write it: the box's sync options hold no edit for them", () => {
    for (const method of ['playbook.set', 'playbook.addLine']) {
      expect(policyRefusal(method, policyRow('given', { shared: 'edit' }))).toMatch(/^forbidden: .* follow only/)
      expect(policyRefusal(method, policyRow('managed'))).toMatch(/^forbidden: .* off/)
      expect(policyRefusal(method, policyRow('own'))).toBeNull()
    }
  })

  const at = { desktop: true, peer: false }
  it('takes his window and his client key, and refuses a thread, a bare socket, the box\'s socket and an agent\'s key', () => {
    expect(playbookPressRefusal({ kind: 'local', ownWindow: true }, at)).toBeNull()
    expect(playbookPressRefusal({ kind: 'local' }, at)).toBe(PLAYBOOK_NOT_HIM)
    expect(playbookPressRefusal({ kind: 'local', thread: 't1' }, at)).toBe(PLAYBOOK_NOT_HIM)
    expect(playbookPressRefusal({ kind: 'local', ownWindow: true, thread: 't1' } as Principal, at)).toBe(PLAYBOOK_NOT_HIM)
    expect(playbookPressRefusal({ kind: 'local', ownWindow: true }, { desktop: false, peer: false })).toBe(PLAYBOOK_NOT_HIM)
    const key = (audience: string, caps: string[]): Principal => ({ kind: 'remote', keyId: 'k', audience, caps } as unknown as Principal)
    expect(playbookPressRefusal(key('client', ['read', 'operate', 'approve', 'admin']), at)).toBeNull()
    expect(playbookPressRefusal(key('client', ['read', 'operate', 'admin', 'pending']), at)).toBe(PLAYBOOK_NOT_HIM)
    expect(playbookPressRefusal(key('mcp', ['read', 'operate', 'approve', 'admin']), at)).toBe(PLAYBOOK_NOT_HIM)
    // A linked computer relays a press its own host judged.
    expect(playbookPressRefusal(key('peer', ['admin']), { desktop: false, peer: true })).toBeNull()
  })

  it('adds a line from his words, once, and refuses one too long', () => {
    const one = addLine(null, { text: '  UI gets   a look first. ' }, { id: 'l1', now: 5 })
    expect(one).toEqual({ lines: [{ id: 'l1', text: 'UI gets a look first.', reach: 'batch', addedAt: 5 }] })
    expect(addLine(one as PlaybookPage, { text: 'UI gets a look first.' }, { id: 'l2', now: 6 })).toBe(one)
    expect(addLine(null, { text: 'x'.repeat(501) }, { id: 'l3', now: 7 })).toMatch(/^refused: a line holds at most 500/)
    expect(addLine(null, { text: '   ' }, { id: 'l4', now: 7 })).toMatch(/^refused/)
  })
})

describe('his lowest effort', () => {
  const ladder = ['low', 'medium', 'high', 'xhigh', 'max'] as const
  it('picks the model\'s lowest step at or above it, else its top', () => {
    expect(floorStep([...ladder], 'high')).toBe('high')
    expect(floorStep(['low', 'medium'], 'high')).toBe('medium')
    expect(floorStep([...ladder], 'off')).toBeNull()
    expect(floorStep([], 'high')).toBeNull()
  })

  it('raises every approved model\'s lowest effort and leaves off ones alone', () => {
    const rules = { ...DEFAULT_RULES, models: { 'claude:a': { approved: true }, 'codex:b': { approved: true, minReasoning: 'xhigh' as const }, 'codex:c': { approved: false }, 'claude:d': { approved: true, maxReasoning: 'medium' as const } } }
    const held = withFloor(rules, 'high', () => [...ladder])
    expect(held.models['claude:a'].minReasoning).toBe('high')
    expect(held.models['codex:b'].minReasoning).toBe('xhigh')
    expect(held.models['codex:c']).toEqual({ approved: false })
    expect(held.models['claude:d']).toMatchObject({ minReasoning: 'high', maxReasoning: 'high' })
    expect(withFloor(rules, 'off', () => [...ladder])).toBe(rules)
  })

  it('raises a start below it and says so; a start at or above it runs as asked', () => {
    expect(raiseStart('medium', [...ladder], 'high')).toEqual({ reasoning: 'high', note: "raised from medium to high: his playbook's lowest effort is high" })
    expect(raiseStart('xhigh', [...ladder], 'high')).toEqual({ reasoning: 'xhigh', note: null })
    expect(raiseStart('low', [...ladder], 'off')).toEqual({ reasoning: 'low', note: null })
    expect(raiseStart('persistent', ['high', 'persistent'], 'high')).toEqual({ reasoning: 'persistent', note: null })
  })
})
