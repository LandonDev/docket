import { createHash } from 'node:crypto'
import { CATALOG, REASONING_LEVELS, type Reasoning } from '@shared/catalog'
import { FACT_DAYS, FACT_MIN_CASES } from '@shared/playbook/facts'
import { floorOf, type PlaybookPage } from '@shared/playbook/page'
import type { PlaybookSuggestion } from '@shared/playbook/suggestions'
import { pickLabel, ROLE_LABEL, RULE_ROLES, roleOfStart, type RuleRole, type StandingRules } from '@shared/standingRules'

export const DAY = 86_400_000
export const CHANGE_DAYS = 30
export const MAX_SUGGESTIONS = 10

export interface BatchEvidence {
  id: string
  createdAt: number
  standing?: StandingRules
  steps?: string[]
  messages: { text: string; at: number }[]
  changes: { before: string; after: string; type: string; at: number }[]
  claude: { count: number; high1m: number; latest: number }
}

interface Hit {
  id: string
  at: number
  count?: number
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
const normalized = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase()
export const textKey = (text: string): string => digest(normalized(text))
const knownModel = (id: string): boolean => Object.values(CATALOG).some((provider) => provider.models.some((m) => m.id === id))

/** A message can vote once per sentence. Leave out questions, pasted material, commands, links and possible secrets. */
export function sentences(text: string): Set<string> {
  const out = new Set<string>()
  if (text.length > 2000 || /[<>`]|https?:|^(?:From the master|Summarize your status updates|Forwarded|\s*>)/im.test(text)) return out
  for (const part of text.split(/(?<=[.?!])\s+|\n+/)) {
    const line = part.trim()
    if (
      line.length < 20 ||
      line.length > 180 ||
      /[?？@\\=:#$]|\b(?:secret|password|passcode|key|token|credentials?|auth|bearer|login|code is)\b|\d{5}|[\w-]{24}|\/\S+\//i.test(line)
    )
      continue
    if (
      /^(?:why|who|what|when|how|where|which|can|could|would|should|did|do you|are|is|will|have you)\b/i.test(line) ||
      !/^\p{L}/u.test(line)
    )
      continue
    out.add(line)
  }
  return out
}

// A master can write a standing line. Never repeat its raw text unless the owner also wrote it.
// Recognise a few common rules by a full match and return our own wording.
function standingWords(line: string, his: Set<string>): string | undefined {
  if (his.has(line)) return line
  const s = normalized(line)
  if (/^(?:use |run )?(?:real )?threads,? not subagents$/.test(s)) return 'Use a thread for each piece of work.'
  if (/^(?:only )?(?:run |test )?(?:only )?(?:the )?tests (?:you |we )?(?:wrote or )?touched$/.test(s))
    return 'Run the tests you wrote or changed.'
  if (/^(?:use |always use )?(?:at least )?high (?:effort|reasoning)(?: for everything)?$/.test(s)) return 'Use at least High effort.'
  if (
    /^(?:for (?:all )?ui(?: work)?[,]? )?use (?:\/?(?:better-ui|impeccable|emil-design-eng)(?:,? (?:and )?|$)){3}(?:for (?:all )?ui(?: work)?)?$/.test(
      s
    ) &&
    ['better-ui', 'impeccable', 'emil-design-eng'].every((skill) => s.includes(skill))
  ) {
    return 'Use /impeccable, /emil-design-eng and /better-ui for UI work.'
  }
  return undefined
}

function group<T>(groups: Map<string, T[]>, key: string, hit: T): void {
  const rows = groups.get(key) ?? []
  rows.push(hit)
  groups.set(key, rows)
}

function ending(steps: string[] | undefined): string | undefined {
  if (!steps?.length || steps.length > 12) return
  const [land, ...rest] = steps
  if (land !== 'as-they-finish' && land !== 'all-at-once') return
  if (rest.some((step) => !['gate', 'release', 'publish', 'deploy', 'a shell step'].includes(step))) return
  const first = land === 'as-they-finish' ? 'Plan to land each thread as it finishes' : 'Plan to land the threads together'
  return rest.length ? `${first}. Follow with ${rest.join(', ')}.` : `${first}.`
}

/** The home reads the newest masters first. Never turn an observation into a recipe or a setting. */
export function suggest(
  batches: BatchEvidence[],
  pages: (PlaybookPage | null)[],
  decisions: ReadonlyMap<string, number>,
  now: number,
  workspaceId: string
): PlaybookSuggestion[] {
  const floor = floorOf(pages[0])
  const belowFloor = (effort: Reasoning) =>
    floor !== 'off' && effort !== 'persistent' && REASONING_LEVELS.indexOf(effort) < REASONING_LEVELS.indexOf(floor)
  const recent = batches.filter((b) => b.createdAt >= now - FACT_DAYS * DAY && b.createdAt <= now)
  const saved = new Set(pages.flatMap((p) => p?.lines.map((l) => textKey(l.text)) ?? []))
  const proposals = new Map<string, PlaybookSuggestion>()
  const offer = (source: PlaybookSuggestion['source'], text: string, hits: Hit[], why: string, days = FACT_DAYS): void => {
    const key = textKey(text)
    const latestAt = hits.reduce((latest, hit) => Math.max(latest, hit.at), -Infinity)
    if (saved.has(key) || latestAt <= (decisions.get(key) ?? -Infinity)) return
    const masterIds = [...new Set(hits.map((h) => h.id))]
    const count = hits.reduce((n, h) => n + (h.count ?? 1), 0)
    if (count <= (proposals.get(key)?.evidence.count ?? 0)) return
    const evidence = { text: why, count, days, masterIds, latestAt }
    const id = digest(JSON.stringify([workspaceId, source, text, evidence]))
    proposals.set(key, { id, source, text, reach: 'master', evidence })
  }

  const typed = new Map<string, Hit[]>()
  const carried = new Map<string, Hit[]>()
  const changes = new Map<string, Hit[]>()
  const latestPick = new Map<RuleRole, { at: number; model: string | null }>()
  const effort: Hit[] = []
  let claude = 0
  for (const b of batches) {
    for (const m of b.messages) {
      if (m.at < now - FACT_DAYS * DAY || m.at > now) continue
      for (const line of sentences(m.text)) group(typed, line, { id: b.id, at: m.at })
    }
    for (const c of b.changes) {
      if (c.at < now - CHANGE_DAYS * DAY || c.at > now || c.before === c.after || !knownModel(c.before) || !knownModel(c.after)) continue
      const role = roleOfStart(c.type)
      if (!role || pages.some((p) => p?.recipe?.[role])) continue
      const latest = latestPick.get(role)
      if (!latest || latest.at < c.at) latestPick.set(role, { at: c.at, model: c.after })
      else if (latest.at === c.at && latest.model !== c.after) latest.model = null
      group(changes, JSON.stringify([role, c.before, c.after]), { id: b.id, at: c.at })
    }
    claude += b.claude.count
    if (b.claude.high1m) effort.push({ id: b.id, at: b.claude.latest, count: b.claude.high1m })
  }
  for (const [text, hits] of typed) {
    const n = new Set(hits.map((h) => h.id)).size
    if (hits.length >= 3 && n >= 2) offer('sentence', text, hits, `You wrote this ${hits.length} times in ${n} batches.`)
  }
  const his = new Set(typed.keys())
  for (const b of recent) {
    for (const line of new Set(b.standing?.lines)) group(carried, line, { id: b.id, at: b.createdAt })
  }
  for (const [line, hits] of carried) {
    const words = standingWords(line, his)
    if (hits.length >= 3 && words) offer('standing', words, hits, `${hits.length} masters carried this rule.`)
  }
  for (const [pair, hits] of changes) {
    const [role, before, after] = JSON.parse(pair) as [RuleRole, string, string]
    if (hits.length < 3 || latestPick.get(role)?.model !== after) continue
    const text = `For ${ROLE_LABEL[role].toLowerCase()} threads, prefer ${pickLabel({ model: after })} over ${pickLabel({ model: before })}.`
    offer('change', text, hits, `You made this switch on ${hits.length} threads in the last 30 days.`, CHANGE_DAYS)
  }
  const high = effort.reduce((n, h) => n + h.count!, 0)
  if (!belowFloor('high') && high >= FACT_MIN_CASES && effort.length >= 2 && high * 2 > claude) {
    offer(
      'effort',
      'Use High effort and the 1M context window for Claude threads.',
      effort,
      `${high} of ${claude} Claude threads used High and 1M in the last ${FACT_DAYS} days.`
    )
  }

  // No skipping an intervening batch whose rule is missing or different.
  const last = recent.slice(0, 3)
  if (last.length === 3) {
    const hits = last.map((b) => ({ id: b.id, at: b.createdAt }))
    for (const role of RULE_ROLES) {
      const row = last[0].standing?.recipe?.[role]
      if (!row || !knownModel(row.model) || pages.some((p) => p?.recipe?.[role])) continue
      if ((row.reasoning && belowFloor(row.reasoning)) || (latestPick.has(role) && latestPick.get(role)?.model !== row.model)) continue
      if (last.every((b) => JSON.stringify(b.standing?.recipe?.[role]) === JSON.stringify(row))) {
        offer(
          'recipe',
          `Use ${pickLabel(row)} for ${ROLE_LABEL[role].toLowerCase()} threads.`,
          hits,
          'The last 3 masters picked this model and setup.'
        )
      }
    }
    const bar = last[0].standing?.review
    if (bar && !pages.some((p) => p?.review) && last.every((b) => JSON.stringify(b.standing?.review) === JSON.stringify(bar))) {
      const text =
        bar.rounds === 0
          ? 'Skip reviews.'
          : `For reviews, use Opus ${bar.opus} and Sol ${bar.sol} for up to ${bar.rounds} ${bar.rounds === 1 ? 'round' : 'rounds'}.`
      offer('review', text, hits, 'The last 3 masters set this review rule.')
    }
    const end = ending(last[0].steps)
    if (end && last.every((b) => ending(b.steps) === end)) offer('ending', end, hits, 'The last 3 masters planned these steps.')
  }
  return [...proposals.values()]
    .sort((a, b) => b.evidence.count - a.evidence.count || b.evidence.latestAt - a.evidence.latestAt || a.id.localeCompare(b.id))
    .slice(0, MAX_SUGGESTIONS)
}
