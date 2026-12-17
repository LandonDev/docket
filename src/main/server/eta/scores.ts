export interface Score {
  seat: string | null
  score: number
}

export const REVIEW_RETURN = /\b(?:reviews?|reviewed|reviewers?|findings?|council|sol[- ]loop|blockers?)\b/i
export const tail = (text: string): string => text.slice(-4000)

export function capIn(text: string): number | null {
  const cap = /\bstop after (\d+) rounds?\b|\b(\d+) rounds? at most\b/i.exec(tail(text))
  return cap ? Number(cap[1] ?? cap[2]) : null
}

const families: Record<string, string> = { sol: 'gpt', astra: 'gpt', codex: 'gpt', wonder: 'muse', spark: 'muse', neon: 'gemini' }
function seatOf(prefix: string): string | null {
  const name = prefix.slice(-40).toLowerCase().match(/\b(?:claude|opus|fable|haiku|sonnet|gpt|codex|astra|sol|muse|wonder|spark|gemini|neon|grok)\b/g)?.at(-1)
  return name ? families[name] ?? name : null
}

// Exclude fractions in dates, progress counts and numbers embedded in larger numbers.
const number = String.raw`(?:10|[0-9])(?:\.[05])?`
const mark = new RegExp(String.raw`(?<![\w./-])(?:(?<!pass )score(?:\s*:\s*|\s+is\s+)(${number})(?![\w]|\.\d|\s*/\s*(?!10\b)\d)|(?:(${number})\s+and\s+)?(${number})\s*(?:/|(?:out\s+)?of\s+)\s*10(?![\w/]|[.-]\d|\s+(?:files?|tests?|tasks?|steps?|checks?|cases?|items?|passed|done|complete)\b))`, 'gi')

export function scoresIn(text: string): Score[] {
  const scores: Score[] = []
  for (const raw of tail(text).split('\n')) {
    const line = raw.replace(/[*_`]/g, '').trim()
    // Earlier cells describe earlier rounds. Never borrow one for an empty final cell.
    const cells = line.startsWith('|') ? line.slice(1).replace(/\|$/, '').split('|') : []
    const value = cells.length >= 2 ? cells.at(-1)! : line
    for (const m of value.matchAll(mark)) {
      const seat = seatOf(cells[0] ?? line.slice(0, m.index))
      for (const n of [m[1], m[2], m[3]]) if (n !== undefined && Number(n) <= 10) scores.push({ seat, score: Number(n) })
    }
  }
  return scores
}

export function reviewFacts(text: string) {
  const last = tail(text)
  const scores = scoresIn(last)
  const verdict = /\bVERDICT:\s*(APPROVE|CHANGES)\b/i.exec(last.replace(/[*_`]/g, ''))?.[1].toUpperCase()
  const findings = last.match(/^\s*(?:[-*] )?S\d+\s+\[(?:blocker|should|nit)\]/gim)?.length ?? null
  return {
    scores, findings, review: REVIEW_RETURN.test(last) || !!scores.length || !!verdict,
    passed: verdict ? Number(verdict === 'APPROVE') : null
  }
}

export function isReviewer(child: {
  agentType?: string | null
  ownWorktree?: boolean
  asks?: boolean
  inReview?: boolean
  review?: boolean
}): boolean {
  return child.agentType === 'reviewer' || !!child.review || (!child.ownWorktree && !!(child.asks || child.inReview))
}
