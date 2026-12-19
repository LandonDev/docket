import { z } from 'zod'
import { REASONING_LEVELS, type Reasoning } from '../catalog'
import { RolePickSchema } from '../rules'
import { MASTER_SHARE, fitLines, moreWords } from './share'
import { DEFAULT_STANDING, RULE_ROLES, STANDING_LINE_CHARS, overlayStanding, standingSentences, type EffectiveRules, type StandingRules } from '../standingRules'

/**
 * His playbook page (docs/agents/master-playbook.md; plan .temp-code/plans/r7-playbook.md part two): his ways in his
 * words, one page for everywhere and one per workspace. It holds what a master's standing rules hold (a recipe by
 * role, the review bar, the test scope, the ask setting) and his lines, each reaching a master alone or its threads
 * too. Two levels under every master's chain (masterRules.ts): everywhere, then the workspace. Only his own press
 * writes it (playbook/press.ts on the host); no tool can.
 */

export const PLAYBOOK_LINES_MAX = 64

/** Whose eyes a line is for: a master alone, or its batch threads too. */
export type LineReach = 'master' | 'batch'

export const PlaybookLineSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().min(1).max(STANDING_LINE_CHARS),
  reach: z.enum(['master', 'batch']),
  /** The message it came from: the thread, its row and when. */
  from: z.object({ sessionId: z.string(), seq: z.number().int(), at: z.number() }).optional(),
  addedAt: z.number()
})
export type PlaybookLine = z.infer<typeof PlaybookLineSchema>

const roleShape = Object.fromEntries(RULE_ROLES.map((r) => [r, RolePickSchema.optional()])) as Record<(typeof RULE_ROLES)[number], z.ZodOptional<typeof RolePickSchema>>

/** The lowest effort he lets any start run at; `off` holds nothing. */
export const FloorSchema = z.union([z.enum(REASONING_LEVELS), z.literal('off')])
export type Floor = Reasoning | 'off'

export const PlaybookPageSchema = z.object({
  recipe: z.object(roleShape).optional(),
  review: z.object({ opus: z.number().min(0).max(10), sol: z.number().min(0).max(10), rounds: z.number().int().min(0).max(20) }).optional(),
  tests: z.enum(['touched', 'suite']).optional(),
  ask: z.enum(['never', 'interview']).optional(),
  lines: z.array(PlaybookLineSchema).max(PLAYBOOK_LINES_MAX).default([]),
  /** Lowest effort (slice 8): read from the page for everywhere alone; absent is his answer of 2026-12-19, High. */
  floor: FloorSchema.optional()
})
export type PlaybookPage = z.infer<typeof PlaybookPageSchema>

/** His answer 7 of 2026-12-19: "at least high for everything". The page's switch moves it; `off` holds nothing. */
export const DEFAULT_FLOOR: Floor = 'high'

/** A stored page, or null when it holds nothing. */
export function readPage(raw: unknown): PlaybookPage | null {
  const read = PlaybookPageSchema.safeParse(raw)
  if (!read.success) return null
  return emptyPage(read.data) ? null : read.data
}

export const emptyPage = (page: PlaybookPage | null | undefined): boolean =>
  !page || (!page.recipe && !page.review && !page.tests && !page.ask && page.lines.length === 0 && page.floor === undefined)

/** The rules part of a page, as one more master's standing rules. */
export function pageStanding(page: PlaybookPage | null | undefined): StandingRules | null {
  if (!page) return null
  const out: StandingRules = {}
  if (page.recipe && Object.keys(page.recipe).length) out.recipe = page.recipe
  if (page.review) out.review = page.review
  if (page.tests) out.tests = page.tests
  if (page.ask) out.ask = page.ask
  return Object.keys(out).length ? out : null
}

/** The base every top master's chain is laid on: the defaults, his everywhere, his workspace; his batch lines kept apart. */
export function pageBase(everywhere: PlaybookPage | null, here: PlaybookPage | null): EffectiveRules {
  const ruled = overlayStanding(overlayStanding(DEFAULT_STANDING, pageStanding(everywhere)), pageStanding(here))
  return { ...ruled, his: [...linesOf(everywhere, 'batch'), ...linesOf(here, 'batch')] }
}

/** A page's lines as text; `batch` keeps only those its threads read too. */
export const linesOf = (page: PlaybookPage | null | undefined, reach?: LineReach): string[] =>
  (page?.lines ?? []).filter((l) => !reach || l.reach === reach).map((l) => l.text)

/** The lowest effort in force: the everywhere page's, else his answer's. */
export const floorOf = (everywhere: PlaybookPage | null | undefined): Floor => everywhere?.floor ?? DEFAULT_FLOOR

// ── the bytes it costs: share.ts ───────────────────────────────────────

/**
 * What a top master reads after its own block: `## His playbook`, the rules his page sets as the sentences a batch
 * thread reads, then every line of his (both reaches), at most `cap` bytes. '' for an empty page: nothing changes.
 */
export function masterPlaybookBlock(everywhere: PlaybookPage | null, here: PlaybookPage | null, opts: { work?: boolean; cap?: number } = {}): string {
  const set = overlayStanding(overlayStanding(DEFAULT_STANDING, pageStanding(everywhere)), pageStanding(here))
  const said = standingSentences(set, !!opts.work)
  const ruled = [pageStanding(everywhere), pageStanding(here)]
  const rules = (['recipe', 'review', 'tests', 'ask'] as const).filter((p) => ruled.some((r) => r?.[p] !== undefined) && said[p]).map((p) => said[p]!)
  const lines = [...linesOf(everywhere), ...linesOf(here)]
  if (rules.length === 0 && lines.length === 0) return ''
  const head = `## His playbook\n\nHis own ways, set by him for every master${here && !emptyPage(here) ? ' and this workspace' : ''}. They win over a master's habits; your own standing rules may still name another model for a thread, and say so.`
  return fitLines(lines, opts.cap ?? MASTER_SHARE, (kept, more) => `${head}\n${[...rules, ...kept].map((l) => `- ${l}`).join('\n')}${more ? `\n- ${moreWords(more)}` : ''}`)
}

// ── his press ──────────────────────────────────────────────────────────

/** One line added from his words, at the end of the page; refused in words when it cannot be. */
export function addLine(page: PlaybookPage | null, line: { text: string; reach?: LineReach; from?: PlaybookLine['from'] }, at: { id: string; now: number }): PlaybookPage | string {
  const text = line.text.replace(/\s+/g, ' ').trim()
  if (!text) return 'refused: the line is empty.'
  if (text.length > STANDING_LINE_CHARS) return `refused: a line holds at most ${STANDING_LINE_CHARS} characters; this one has ${text.length}. Cut it first.`
  const base: PlaybookPage = page ?? { lines: [] }
  if (base.lines.some((l) => l.text === text)) return base
  if (base.lines.length >= PLAYBOOK_LINES_MAX) return `refused: the page holds ${PLAYBOOK_LINES_MAX} lines already.`
  return { ...base, lines: [...base.lines, { id: at.id, text, reach: line.reach ?? 'batch', ...(line.from ? { from: line.from } : {}), addedAt: at.now }] }
}

export { BATCH_SHARE, MASTER_SHARE, batchShare } from './share'
