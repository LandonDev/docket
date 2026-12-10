import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { ASK_HOLD_MS, ASK_STILL_OPEN, appAskCancel, appAskUser, askAnswerText, askedQuestions, asksThroughBridge } from './apptools'

/** ask_user_question on the app's side (apptools.ts appAskUser): the bridge's call, the registry's card. */

const agy = { id: 't-agy', provider: 'antigravity' } as SessionMeta
const QUESTIONS = [{ question: 'Tabs or spaces?', header: 'Indentation style', options: [{ label: 'Tabs', description: 'one' }, { label: 'Spaces' }], multiSelect: false }]

describe('ask_user_question', () => {
  it('is for the harnesses with no ask of their own: agy alone', () => {
    expect(asksThroughBridge('antigravity')).toBe(true)
    for (const p of ['claude', 'codex', 'muse', 'cursor'] as const) expect(asksThroughBridge(p)).toBe(false)
  })

  it('takes one to four questions of two to four labelled options, the header cut to 12 characters, an answer of his own allowed', () => {
    expect(askedQuestions(QUESTIONS)).toEqual([
      { question: 'Tabs or spaces?', header: 'Indentation', multiSelect: false, allowFreeform: true, options: [{ label: 'Tabs', description: 'one' }, { label: 'Spaces' }] }
    ])
    expect(askedQuestions([])).toMatch(/^refused/)
    expect(askedQuestions(Array(5).fill(QUESTIONS[0]))).toMatch(/^refused: that is 5 questions/)
    expect(askedQuestions([{ question: 'Which?', options: [{ label: 'Only' }] }])).toBe('refused: "Which?" needs two to four options, each with a label.')
    expect(askedQuestions([{ options: [{ label: 'a' }, { label: 'b' }] }])).toMatch(/^refused/)
  })

  it('reads his answers back to the model, says a withdrawn question, and a call whose hold ran out', () => {
    const asked = askedQuestions(QUESTIONS) as Exclude<ReturnType<typeof askedQuestions>, string>
    expect(askAnswerText(asked, [['Tabs']])).toBe('The user answered:\n- Tabs or spaces? → Tabs')
    expect(askAnswerText(asked, [[]])).toBe('The user answered:\n- Tabs or spaces? → (no answer)')
    expect(askAnswerText(asked, null)).toMatch(/^No answer/)
    expect(askAnswerText(asked, 'waiting')).toBe(ASK_STILL_OPEN)
  })

  it('asks through the registry with the hold under agy\'s three-minute cut, and app.askCancel lets go of the call', async () => {
    const seen: { holdMs?: number; signal?: AbortSignal }[] = []
    const reg = {
      askQuestions: (_id: string, _q: unknown, opts: { holdMs?: number; signal?: AbortSignal } = {}) => {
        seen.push(opts)
        return new Promise<null>((resolve) => opts.signal?.addEventListener('abort', () => resolve(null)))
      }
    }
    const call = appAskUser(reg as never, agy, { call: 'ask-1', questions: QUESTIONS })
    expect(seen[0]!.holdMs).toBe(ASK_HOLD_MS)
    expect(ASK_HOLD_MS).toBeLessThan(180_000)
    expect(appAskCancel(agy, { call: 'nope' })).toBe(false)
    expect(appAskCancel(agy, { call: 'ask-1' })).toBe(true)
    expect(await call).toMatch(/^No answer/)
    expect(appAskCancel(agy, { call: 'ask-1' })).toBe(false)
  })

  it('refuses a thread whose harness asks with its own tool, and bad questions, before any card', async () => {
    const reg = { askQuestions: () => Promise.reject(new Error('never asked')) }
    expect(await appAskUser(reg as never, { ...agy, provider: 'codex' } as SessionMeta, { call: 1, questions: QUESTIONS })).toBe('refused: ask with your own question tool.')
    expect(await appAskUser(reg as never, agy, { call: 2, questions: 'Tabs?' })).toMatch(/^refused/)
  })
})

describe("ask_user_question in a thread's bridge", () => {
  it('an agy thread\'s bridge is told to list it (TEMP_CODE_ASK); a Codex thread\'s is not', async () => {
    const { bridgeMcpConfig, setAppBridge, setAppToolsRegistry } = await import('./apptools')
    const rows: Record<string, SessionMeta> = { a: { ...agy, id: 'a' }, c: { ...agy, id: 'c', provider: 'codex' } }
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    setAppToolsRegistry({ get: (id: string) => rows[id], listWorkspaces: () => [], listProjects: () => [] } as never)
    try {
      const env = (id: string): Record<string, string> => bridgeMcpConfig(id)!.env as Record<string, string>
      expect(env('a').TEMP_CODE_ASK).toBe('1')
      expect(env('c').TEMP_CODE_ASK).toBeUndefined()
    } finally {
      setAppBridge(null)
      setAppToolsRegistry(null as never)
    }
  })
})
