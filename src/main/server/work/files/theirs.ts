/**
 * A Word file that changed where it lies, set against the document he has of it (docs/agents/work-files.md "A Word
 * file that changed there"). The file as it is there now is read into blocks ("theirs"), and so is the file as this
 * host last read or wrote it (the "base", where it is kept). Two reads of a file share no block id, so blocks are
 * matched by what they say. What comes out is his document with their changes made in it: a block they changed, added
 * or took out since the base, and nothing of his own that the file never had. With no base the answer is their
 * document, its unchanged blocks under his ids.
 *
 * Plain blocks in, plain blocks out: no database, no Yjs (the service's route calls this, theirsRoutes.ts).
 */

export interface PlainBlock {
  id: string
  type: string
  props?: Record<string, unknown>
  content?: unknown
  children?: PlainBlock[]
}

/** What a block says, whatever ids it and the blocks under it carry. */
export function saidBy(block: PlainBlock): string {
  const bare = (b: PlainBlock): unknown => ({ type: b.type, props: b.props ?? {}, content: b.content ?? null, children: (b.children ?? []).map(bare) })
  return JSON.stringify(bare(block))
}

/** Pairs `[i, j]` of a longest run of equal keys, in order. */
export function matched(a: readonly string[], b: readonly string[]): [number, number][] {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const n = a.length - head - tail
  const m = b.length - head - tail
  const pairs: [number, number][] = []
  for (let i = 0; i < head; i++) pairs.push([i, i])
  if (n > 0 && m > 0) {
    const w = m + 1
    const len = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        len[i * w + j] = a[head + i] === b[head + j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!)
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[head + i] === b[head + j]) pairs.push([head + i++, head + j++])
      else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++
      else j++
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k])
  return pairs
}

/**
 * `theirs` under `mine`'s ids: a block that says what one of mine says is mine as it is, and between two such, blocks
 * of one type pair off in order (the same paragraph with other words), the blocks under them the same way.
 */
export function underMine(mine: readonly PlainBlock[], theirs: readonly PlainBlock[]): PlainBlock[] {
  const pairs = matched(mine.map(saidBy), theirs.map(saidBy))
  const out: PlainBlock[] = []
  let i = 0
  let j = 0
  const gap = (toI: number, toJ: number): void => {
    for (; j < toJ; j++) {
      const t = theirs[j]!
      const m = i < toI && mine[i]!.type === t.type ? mine[i++]! : null
      out.push(m ? { ...t, id: m.id, ...(t.children ? { children: underMine(m.children ?? [], t.children) } : {}) } : t)
    }
    i = toI
  }
  for (const [mi, tj] of pairs) {
    gap(mi, tj)
    out.push(mine[mi]!)
    i = mi + 1
    j = tj + 1
  }
  gap(mine.length, theirs.length)
  return out
}

/**
 * His document with their changes since `base` made in it. A run of base blocks they changed is replaced where he
 * still has it as it was; where he changed it too, theirs is put after his and nothing of his goes. With no base:
 * their document under his ids.
 */
export function withTheirs(mine: readonly PlainBlock[], base: readonly PlainBlock[] | null, theirs: readonly PlainBlock[]): PlainBlock[] {
  if (!base) return underMine(mine, theirs)
  const baseKeys = base.map(saidBy)
  const kept = matched(baseKeys, theirs.map(saidBy))
  // base index → his index, for each base block he still has as it was
  const his = new Map(matched(baseKeys, mine.map(saidBy)))
  // theirs he has already, word for word: taken in before, or the same edit made on both sides
  const has = new Set(matched(mine.map(saidBy), theirs.map(saidBy)).map(([, t]) => t))
  const out = [...mine]
  /** Where in his document a block put before base[b] goes: after the nearest base block before it that he still has. */
  const after = (b: number): number => {
    for (let k = b - 1; k >= 0; k--) if (his.has(k)) return his.get(k)! + 1
    return 0
  }
  /** Where a block put after his own rewrite of base[.., b) goes: before the next base block he still has. */
  const before = (b: number): number => {
    for (let k = b; k < base.length; k++) if (his.has(k)) return his.get(k)!
    return mine.length
  }
  // Each run between two blocks both files hold: base[b0, b1) became theirs[t0, t1). Last first, so his indexes hold.
  const ends: [number, number][] = [...kept, [base.length, theirs.length]]
  const runs: { b0: number; b1: number; t0: number; t1: number }[] = []
  let b0 = 0
  let t0 = 0
  for (const [b1, t1] of ends) {
    if (b1 > b0 || t1 > t0) runs.push({ b0, b1, t0, t1 })
    b0 = b1 + 1
    t0 = t1 + 1
  }
  for (const run of runs.reverse()) {
    const put = theirs.slice(run.t0, run.t1)
    const was = Array.from({ length: run.b1 - run.b0 }, (_, k) => his.get(run.b0 + k))
    const whole = was.length > 0 && was.every((at, k) => at !== undefined && at === was[0]! + k)
    if (whole) out.splice(was[0]!, was.length, ...underMine(mine.slice(was[0]!, was[0]! + was.length), put))
    else {
      // He changed these too: theirs goes after what he has of them, and nothing of his goes.
      const fresh = put.filter((_, k) => !has.has(run.t0 + k))
      const last = was.findLast((at) => at !== undefined)
      if (fresh.length > 0) out.splice(last !== undefined ? last + 1 : was.length > 0 ? before(run.b1) : after(run.b0), 0, ...fresh)
    }
  }
  return out
}
