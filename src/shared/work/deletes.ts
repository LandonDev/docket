import type { ActKind } from './acts'

/**
 * What a held act deletes of his, read from its payload's facts and never from its words (docs/agents/work-outbox.md
 * "What deletes"): the host puts it on every item (`OutboxItem.deletes`), and the card, the Outbox's ticked rows and an
 * item's detail say it before he presses. `forGood`: how many of `count` cannot be put back.
 *
 * - `file.act` trash: each thing goes to its place's bin; for good where the place has none (`noBin`).
 * - `file.act` move off a drive with no bin (`noBin`): the originals are deleted for good once each copy is checked.
 * - `file.act` move to another computer: the originals are deleted there once each copy is checked.
 * - `calendar.op` cancel: the event goes for everyone invited, and cannot be put back.
 * Nothing else deletes his data: a rename, a copy, a move within one computer, a guest link's revoke, a form's move
 * and a discard of a held draft keep what he has; an add-on call or a computer act says nothing of it in its facts.
 */
export interface Deletes {
  count: number
  forGood: number
  how: 'delete' | 'move' | 'cancel'
  /** what goes: files, folders, or both (`item`), or an event */
  noun: 'file' | 'folder' | 'item' | 'event'
  /** a move off a drive with no bin: the drive ("R:") */
  off?: string
  /** a move to another computer */
  across?: true
}

type Ref = { at?: unknown; host?: unknown }
type FileActFacts = { verb?: unknown; things?: { folder?: boolean }[]; noBin?: unknown; request?: { refs?: Ref[]; to?: Ref } }

export function deletesOf(kind: ActKind | string, payload: unknown): Deletes | null {
  if (kind === 'calendar.op') return (payload as { kind?: unknown } | null)?.kind === 'cancel' ? { count: 1, forGood: 1, how: 'cancel', noun: 'event' } : null
  if (kind !== 'file.act' || !payload || typeof payload !== 'object') return null
  const p = payload as FileActFacts
  const things = Array.isArray(p.things) ? p.things : []
  if (!things.length) return null
  const folders = things.filter((t) => t?.folder === true).length
  const noun = folders === 0 ? 'file' : folders === things.length ? 'folder' : 'item'
  const noBin = typeof p.noBin === 'string' && p.noBin ? p.noBin : null
  if (p.verb === 'trash') return { count: things.length, forGood: noBin ? things.length : 0, how: 'delete', noun }
  if (p.verb !== 'move') return null
  const to = p.request?.to
  const across = to?.at === 'file' && typeof to.host === 'string' && (p.request?.refs ?? []).some((r) => r?.at === 'file' && typeof r.host === 'string' && r.host !== to.host)
  if (!noBin && !across) return null
  return { count: things.length, forGood: noBin ? things.length : 0, how: 'move', noun, ...(noBin ? { off: noBin } : {}), ...(across ? { across: true as const } : {}) }
}

const nouns = (noun: Deletes['noun'], n: number): string => `${n} ${n === 1 ? noun : `${noun}s`}`

/**
 * The line that leads a press with deletes in it, from the rows it takes: "Deletes 7 files. 2 cannot be put back.",
 * "Moves 3 folders off R:. The originals are deleted for good once each copy is checked.", "Cancels 1 event for everyone
 * invited." Empty when none of them deletes.
 */
export function deletesLine(all: readonly (Deletes | null | undefined)[]): string {
  const list = all.filter((d): d is Deletes => !!d)
  const sum = (ds: readonly Deletes[]): { count: number; forGood: number; noun: Deletes['noun'] } => ({
    count: ds.reduce((n, d) => n + d.count, 0),
    forGood: ds.reduce((n, d) => n + d.forGood, 0),
    noun: ds.every((d) => d.noun === ds[0]!.noun) ? ds[0]!.noun : 'item'
  })
  const out: string[] = []
  const deletes = list.filter((d) => d.how === 'delete')
  if (deletes.length) {
    const s = sum(deletes)
    out.push(s.forGood === s.count ? `Deletes ${nouns(s.noun, s.count)} for good.` : `Deletes ${nouns(s.noun, s.count)}.${s.forGood ? ` ${s.forGood} cannot be put back.` : ''}`)
  }
  for (const off of [...new Set(list.filter((d) => d.how === 'move' && d.off).map((d) => d.off!))]) {
    const s = sum(list.filter((d) => d.how === 'move' && d.off === off))
    out.push(`Moves ${nouns(s.noun, s.count)} off ${off}. The originals are deleted for good once each copy is checked.`)
  }
  const across = list.filter((d) => d.how === 'move' && !d.off && d.across)
  if (across.length) out.push(`Moves ${nouns(sum(across).noun, sum(across).count)} to another computer. The originals are deleted there once each copy is checked.`)
  const cancels = list.filter((d) => d.how === 'cancel')
  if (cancels.length) out.push(`Cancels ${nouns('event', sum(cancels).count)} for everyone invited.`)
  return out.join(' ')
}

/** A deleting row's own short word, beside its act. */
export const deletesWord = (d: Deletes): string => (d.how === 'cancel' ? 'Cancels for everyone' : d.forGood ? 'Deletes for good' : 'Deletes')
