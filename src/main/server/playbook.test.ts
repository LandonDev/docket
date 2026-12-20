import { describe, expect, it } from 'vitest'
import { CHAPTERS, chaptersFor } from '@shared/playbook/chapters'
import { playbookCore } from '@shared/playbook/core'
import { PLAYBOOK_NOT_MASTER, playbookAnswer } from '@shared/playbook/tool'
import { PROMPT_BUDGET } from '@shared/promptBudget'
import { listedTools } from '../../../scripts/app-mcp-bridge.mjs'
import { APP_TOOLS } from './apptools'
import { ORCHESTRATOR_TOOLS } from './orchestration'

const bytes = (text: string): number => Buffer.byteLength(text)
const listed = (core: string): string[] => [...core.matchAll(/^- ([a-z]+): /gm)].map((m) => m[1])

describe("the master's playbook", () => {
  it("lists in the core exactly the chapters of the table, with each one's moment", () => {
    expect(listed(playbookCore())).toEqual(CHAPTERS.filter((c) => !c.jobOnly).map((c) => c.id))
    expect(listed(playbookCore(true))).toEqual(CHAPTERS.map((c) => c.id))
    for (const c of CHAPTERS) expect(playbookCore(true)).toContain(`- ${c.id}: ${c.openWhen}`)
  })

  it('keeps a job chapter from a code master', () => {
    expect(chaptersFor(false).map((c) => c.id)).not.toContain('work')
    expect(playbookAnswer('work', { master: true, job: false })).toMatch(/^No chapter "work"/)
    expect(playbookAnswer('work', { master: true, job: true })).toMatch(/^# A batch that came from a job/)
  })

  it('holds the core under the block it replaced, and each chapter under its cap', () => {
    expect(bytes(playbookCore(true))).toBeLessThanOrEqual(PROMPT_BUDGET['playbook.core'])
    for (const c of CHAPTERS) expect(bytes(c.text), c.id).toBeLessThanOrEqual(PROMPT_BUDGET['playbook.chapter'])
  })

  it('names in its tools chapter every tool a master is listed, on the bridge and on Claude', () => {
    // The bridge's widest master list (linked, asking): what a Codex, Muse or agy master reads; and every tool Claude's two
    // servers register, so a Claude-only tool cannot go unnamed either.
    const bridge: string[] = listedTools('', false, false, true, true, false, false, false, false, false).map((t: { name: string }) => t.name)
    const claude = [...APP_TOOLS, ...ORCHESTRATOR_TOOLS].map((n) => n.replace(/^mcp__(app|orchestrator)__/, ''))
    // The computer tools (computer_*) come as one family, named once as such.
    const names = [...new Set([...bridge, ...claude])].filter((n) => !n.startsWith('computer_'))
    const tools = CHAPTERS.find((c) => c.id === 'tools')!.text
    expect(names).toContain('playbook')
    expect(tools).toContain('computer_*')
    expect(names.filter((n) => !new RegExp(`\\b${n}\\b`).test(tools))).toEqual([])
  })

  it("answers a chapter's text, the list for none or an unknown one, and refuses a thread that is no master", () => {
    const rounds = CHAPTERS.find((c) => c.id === 'rounds')!.text
    expect(playbookAnswer('rounds', { master: true, job: false })).toBe(rounds)
    expect(playbookAnswer(' Rounds ', { master: true, job: false })).toBe(rounds)
    expect(playbookAnswer('playbook: rounds', { master: true, job: false })).toBe(rounds)
    expect(playbookAnswer(undefined, { master: true, job: false })).toMatch(/^The chapters:\n- rounds: /)
    expect(playbookAnswer('nope', { master: true, job: false })).toMatch(/^No chapter "nope"\. The chapters:\n- rounds: /)
    expect(playbookAnswer('rounds', { master: false, job: false })).toBe(PLAYBOOK_NOT_MASTER)
  })

  it('opens with real threads before subagents, and keeps the rules a master must hear', () => {
    const core = playbookCore()
    expect(core.indexOf('app_start_thread')).toBeLessThan(core.indexOf('spawn_agent'))
    for (const line of [
      'A question is not a go: answer it and wait.',
      'While a batch thread is live you edit no code, even if you can; with none live, a small fix is yours.',
      'never delete one',
      'never hand him a command',
      'You are his one account of it.',
      'Open with the plan.',
      '`after` is for order, never to spare load',
      'answer it first in one short line'
    ])
      expect(core).toContain(line)
  })
})
