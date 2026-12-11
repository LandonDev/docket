/**
 * A window's resume with no round trip (docs/agents/docket-perf.md "Reconnect"): the dial names the thread it
 * shows and the cursor it holds on the socket's URL, and a host that says `resume.push` in its hello reads that
 * page right after it and pushes it (`{ push: 'resume' }`), so the thread is current one round trip sooner than
 * a `session.events` asked after the hello. A host that predates it ignores the query; the window asks as before.
 */
export type ResumeAsk = { sessionId: string; afterSeq: number; afterTs?: number }

export const RESUME_SESSION_QUERY = 'resumeSession'
export const RESUME_AFTER_QUERY = 'resumeAfter'
export const RESUME_TS_QUERY = 'resumeTs'

/** A thread id is short; one longer is no ask. */
const MAX_ID = 200

/** The ask a connect URL carries, or null when it names none or names one badly. */
export function resumeAskOf(query: URLSearchParams): ResumeAsk | null {
  const sessionId = query.get(RESUME_SESSION_QUERY)
  if (!sessionId || sessionId.length > MAX_ID) return null
  const afterSeq = Number(query.get(RESUME_AFTER_QUERY))
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) return null
  const ts = query.get(RESUME_TS_QUERY)
  const afterTs = ts === null ? undefined : Number(ts)
  if (afterTs !== undefined && !Number.isSafeInteger(afterTs)) return null
  return afterTs === undefined ? { sessionId, afterSeq } : { sessionId, afterSeq, afterTs }
}

/** `url` with the ask on it (an absolute ws:// or wss:// URL). */
export function withResumeAsk(url: string, ask: ResumeAsk): string {
  const out = new URL(url)
  out.searchParams.set(RESUME_SESSION_QUERY, ask.sessionId)
  out.searchParams.set(RESUME_AFTER_QUERY, String(ask.afterSeq))
  if (ask.afterTs !== undefined) out.searchParams.set(RESUME_TS_QUERY, String(ask.afterTs))
  return out.toString()
}
