import { z } from 'zod'
import { SISTER_QUESTION_MAX, type SisterPick, type SisterSource } from './sister'

/**
 * The sister's calls (docs/agents/sister.md). The phone carries `sister.get` alone, in the shape wireSchemas.ts gives
 * it (`SisterPhoneSchema`). A window learns of a sister only through these calls and the `sister` push, which goes to the sockets
 * that asked `sister.get` for her master. Her session is in no thread list and no `session` push, and her id is on
 * no wire: every call names the master.
 */

/** One question and her answer, folded by the host from her own rows (sister/answers.ts). */
export interface SisterExchange {
  /** The seq of his question's row in her log: stable, and the order. */
  id: number
  question: string
  askedAt: number
  /** Her words so far, as markdown. */
  answer: string
  /** queued: not sent yet; reading: no word yet; answering: words are landing; done; stopped by him; failed. */
  state: 'queued' | 'reading' | 'answering' | 'done' | 'stopped' | 'failed'
  /** When her first word landed, epoch ms; null before it. */
  firstWordAt: number | null
  endedAt: number | null
  /** The model that answered, as his question's row was stamped. */
  model: string | null
  /** What she read for this answer, in the order she read it, each once: the host's record, never her words. */
  sources: SisterSource[]
  /** The pages she filed into his Resources for this answer (kind `resource`): the host's record. Absent when none. */
  made?: SisterSource[]
  /** She looked and could not find out: what would settle it. The window then says "Would settle it: …". */
  unknown: { settle: string } | null
  /** While she reads: what her newest read is on, in words, and since when. */
  reading: { name: string; since: number } | null
  /** Her reads for this answer, oldest first, each kept as it settles: the newest `SISTER_STEPS_MAX`. Absent from a host older than them. */
  steps?: SisterStep[]
  /** How many older reads fell off the front of `steps`. */
  stepsBefore?: number
  /** Why it failed, in the host's words. */
  error: string | null
  /** Her context compacted during this answer or after it, before his next question, oldest first: the host's record
   *  of her session's own compaction rows. Absent when none, and from a host older than them. */
  compactions?: SisterCompaction[]
}

/** One compaction of her context, as a thread's transcript row holds it (a `compaction` event's fields). */
export interface SisterCompaction {
  /** The seq of its first row: stable, and its key. */
  id: number
  /** start: her harness compacts now; done; failed; stopped: its turn ended with neither. */
  phase: 'start' | 'done' | 'failed' | 'stopped'
  startedAt: number
  /** When its outcome came; null while it runs. */
  endedAt: number | null
  trigger?: 'auto' | 'manual'
  preTokens?: number
  postTokens?: number
  durationMs?: number
  /** Why it failed, in the host's words. */
  error?: string
  /** The host compacted because the API refused a request as too long, and sends her turn again. */
  overflow?: true
}

/** How full her context window is and the Compact she offers: her own session's numbers, as a thread's meter reads its. */
export interface SisterMeter {
  /** Tokens in her window as of her harness's last request, and the window they count against (`SessionMeta.context`);
   *  null before her first reading. */
  usage: { used: number; window: number | null } | null
  /** The Compact on offer: now while she is at rest, queue while she answers, queued while one waits for her answer's
   *  end (a press takes it back); null when none (no session yet, stopped, compacting). */
  compact: 'now' | 'queue' | 'queued' | null
  /** Her harness compacts now. */
  compacting: boolean
  /** When she last compacted, of the rows the host holds; null when never. */
  compactedAt: number | null
}

/** One read she made, from the host's record of her call and its answer, never her words. */
export interface SisterStep {
  /** The call's id: one step keeps it from its call to its answer. */
  id: string
  /** board, log, thread, find; `other` for a read a later slice names. */
  kind: 'board' | 'log' | 'thread' | 'find' | 'other'
  /** What it was on, in words: a thread's title (text, never markup), the query. */
  name: string
  /** A thread read's thread, to open it: its id and type, as the host's own line names what it read; null while it runs, and for a refused read. */
  thread: { id: string; type: string | null } | null
  since: number
  /** When its answer came back; null while it runs. */
  endedAt: number | null
  /** A search's threads with hits; null for every other read. */
  found: number | null
  /** It came back with nothing read: refused or failed. */
  failed: boolean
  /** A thread read around one row a search found, not its end. Absent otherwise, and from an older host. */
  around?: true
  /** Her answer failed or was stopped while it was still open: it never came back. Absent otherwise. */
  cut?: true
}

/** At most this many of her reads ride one exchange. */
export const SISTER_STEPS_MAX = 50

/** What a window shows of a master's sister. */
export interface SisterView {
  masterId: string
  /** Whether she has been made (she is made at his first question). */
  exists: boolean
  /** Why she cannot be asked here, in his words; null when she can. */
  refusal: string | null
  /** His pick of her model. */
  pick: SisterPick
  /** What she runs on now: the pick resolved against the master's row. */
  runsOn: { provider: string; model: string; reasoning: string | null; context1m: boolean; fast: boolean }
  /** The newest exchanges, oldest first. */
  exchanges: SisterExchange[]
  /** Older exchanges exist: ask again with `before`. */
  more: boolean
  /** The newest exchange he has seen (its id), as this host keeps it; 0 when none. */
  seenTo: number
  /** Her context meter and Compact. Absent from a host older than them: the window then draws neither. */
  meter?: SisterMeter
}

/** Her pick and what it resolves to, as one push carries them. */
export type SisterRuns = Pick<SisterView, 'pick' | 'runsOn'>

export const SISTER_PAGE = 20
export const SISTER_PAGE_MAX = 100

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })
const id = z.string().min(1).max(200)

export const SisterPickSchema = z.union([
  z.object({ same: z.literal(true) }),
  z.object({
    same: z.literal(false),
    model: z.string().min(1).max(200),
    reasoning: z.string().min(1).max(40).optional(),
    context1m: z.boolean().optional(),
    fast: z.boolean().optional()
  })
])

export const SisterRequestSchemas = [
  /** → SisterView. The socket hears the `sister` push for this master from now on. `before`: exchanges older than this id.
   *  `deltas`: client accepts compact `sister.delta` text-chunk pushes during streaming. `warm`: face is open, pre-warm idle harness/TLS. */
  request(
    'sister.get',
    z.object({
      masterId: id,
      before: z.number().int().optional(),
      limit: z.number().int().min(1).max(SISTER_PAGE_MAX).optional(),
      deltas: z.boolean().optional(),
      warm: z.boolean().optional()
    })
  ),
  /** → { ok: true }. His question. Makes her at the first one. Starts and changes nothing else. */
  request('sister.open', z.object({ masterId: id, text: z.string().min(1).max(SISTER_QUESTION_MAX) })),
  /** → { ok: true }. His pick of her model and its options; refused when the model does not serve one; it applies
   *  from her next answer, and every socket that asked hears her new view. */
  request('sister.model', z.object({ masterId: id, pick: SisterPickSchema })),
  /** → { ok: true }. Stops the answer she is writing. */
  request('sister.stop', z.object({ masterId: id })),
  /** → { ok: true }. Archives her session; his next question makes a new one. */
  request('sister.startOver', z.object({ masterId: id })),
  /** → { ok: true }. Undo of Start over: her newest archived session comes back, while no newer one took her place. */
  request('sister.restore', z.object({ masterId: id })),
  /** → { ok: true }. He has seen her answers up to this exchange. */
  request('sister.seen', z.object({ masterId: id, to: z.number().int().min(0) })),
  /** → { ok: true }. Compact her own session's context: now while she is at rest, once her answer ends while she
   *  answers (one at a time); `cancel` takes a waiting one back. Sends nothing and changes nothing outside her session.
   *  Refused, with the reason, when it cannot start. */
  request('sister.compact', z.object({ masterId: id, cancel: z.boolean().optional() })),
  /** → her harness's context breakdown, as `session.context` answers for a thread (null while she answers or with no
   *  live harness, `{ failed: true }` for a read that did not answer). */
  request('sister.context', z.object({ masterId: id }))
] as const

/** To the sockets that asked `sister.get` for this master: her view moved (one exchange, a text delta, or all of it). */
export type SisterPush =
  | { push: 'sister'; masterId: string; exchange: SisterExchange }
  | { push: 'sister'; masterId: string; view: SisterView }
  /** Streaming text chunk for an exchange on a delta-capable socket (`deltas: true` on `sister.get`).
   *  Appends `delta` onto `exchange.answer` without resending the whole exchange; `offset` is the expected
   *  pre-append length so a client that missed chunks reloads cleanly; `replace` replaces the full answer text. */
  | { push: 'sister.delta'; masterId: string; exchangeId: number; delta: string; firstWordAt: number; offset?: number; replace?: true }
  /** His pick moved, or the master's model while she follows it: what she runs on from her next answer. A name of
   *  its own, so a window older than it, which reads every `sister` push as an exchange or a view, never sees it. */
  | ({ push: 'sister.runs'; masterId: string } & SisterRuns)
  /** Her context level, her Compact or her compacting moved. A name of its own, as `sister.runs`. */
  | ({ push: 'sister.meter'; masterId: string } & SisterMeter)
