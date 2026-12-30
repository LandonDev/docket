import { createHash } from 'node:crypto'
import type { ServerTransfer, TransferPlace } from '@shared/contract-servers'
import type { FarEntry } from '@shared/servers/service'
import type { FileSeen } from '@shared/servers/wire'
import { asServersError, ServersError } from '@shared/servers/words'
import { accessFor } from '@shared/servers/rules'
import type { ServiceCtx, StraightWay } from '../parts'
import { ComputerSide, type HostAsks } from './computerSide'
import { shLine } from './far'
import type { PlanRow, Plans } from './plans'
import { ServerSide, UNTAR } from './serverSide'
import { eachOf } from './sftp'
import type { Placing, Side, Spot } from './side'
import { badOnWindows, FOLDER_ROOM, guard, tooLong, windowsRoom, type Guarded, type Item } from './tar'

/**
 * One copy, from what is there to all of it in place (docs/agents/servers.md "5. Files engine"). Each thing copied is
 * written beside its place under a name of the copy's own, checked, and only then renamed: a cut line, a full disk or a
 * service that was killed leaves a part, never half a file under the real name. Run again it goes on from the part.
 */

/** Something stands where a copy would go, and nobody said what to do. */
export class Clash extends Error {
  constructor(readonly names: string[]) {
    super('clash')
  }
}
export interface Progress {
  bytes?: number
  files?: number
  now?: string | null
  totalBytes?: number
  totalFiles?: number
  route?: ServerTransfer['route']
  routeWhy?: string | null
  shape?: ServerTransfer['shape']
}
export interface CopyNeeds {
  svc: ServiceCtx
  asks: HostAsks
  plans: Plans
  signal: AbortSignal
  /** what is known of it now; `bytes` and `files` count all that is in place or in a part */
  say(p: Progress): void
}

const TRIES = 3
/** Files up to this go many at once: each costs a few round trips of waiting. */
const SMALL = 1024 * 1024
const SMALL_AT_ONCE = 16
const NOWHERE: FileSeen = { kind: 'file', size: 0, modifiedAt: 0, mode: 0 }

interface From {
  side: Side
  path: string
  name: string
  seen: FileSeen
}
interface One extends From {
  ix: number
  row: PlanRow
  to: Spot
  /** this copy never reached it before: no part of it can stand there */
  fresh: boolean
}
export const tagOf = (id: string, ix: number): string => `${id.replace(/[^\w]/g, '').slice(-10)}-${ix}`

const lastName = (path: string, windows: boolean): string => path.slice(Math.max(path.lastIndexOf('/'), windows ? path.lastIndexOf('\\') : -1) + 1)
/** `report.txt` → `report 2.txt`; a folder's name has no ending. */
export function numbered(name: string, n: number, folder: boolean): string {
  const dot = folder ? -1 : name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} ${n}${name.slice(dot)}` : `${name} ${n}`
}

const sameTime = (a: number, b: number): boolean => Math.floor(a / 1000) === Math.floor(b / 1000)
const sameFile = (a: Pick<FarEntry, 'size' | 'modifiedAt'>, b: Pick<FarEntry, 'size' | 'modifiedAt'>): boolean => a.size === b.size && sameTime(a.modifiedAt, b.modifiedAt)

export class Copy {
  private to!: Side
  private readonly sides = new Map<string, Promise<Side>>()
  /** what is in place or in a part, of each thing copied */
  private readonly had: { bytes: number; files: number }[] = []
  private readonly left: string[] = []

  constructor(
    private readonly t: ServerTransfer,
    private readonly needs: CopyNeeds
  ) {}

  /** To its end, or an error; what it had stays for the next run. Answers what was left out, in words. */
  async run(): Promise<string | null> {
    const { plans, signal } = this.needs
    try {
      this.mayRun()
      this.ready()
      this.to = await this.side(this.t.to)
      const folder = await this.to.path(this.t.to.file)
      const there = await this.to.look(folder)
      if (!there) throw new ServersError('no-file', { what: folder })
      if (there.kind !== 'folder') throw new ServersError('failed', { what: folder, detail: 'it is no folder' })
      const rows = plans.rows(this.t.id)
      const from: From[] = []
      await eachOf(this.t.from.entries(), 16, async ([ix, place]) => {
        const side = await this.side(place)
        const path = await side.path(place.file)
        // what is in place already may be gone from where it came
        const seen = rows[ix]?.done ? NOWHERE : await side.look(path)
        const name = lastName(path, place.at === 'computer' && /^[A-Za-z]:|^\\\\/.test(path))
        if (!seen) throw new ServersError('no-file', { what: path })
        if (seen.kind === 'other') throw new ServersError('failed', { what: path, detail: 'it is no file' })
        if (!name) throw new ServersError('failed', { what: path, detail: 'the whole disk is no folder to copy' })
        from[ix] = { side, path, name, seen }
      })
      const plan = await this.plan(from, rows, folder)
      for (const [ix, row] of plan.entries()) this.had[ix] = { bytes: row.done ? row.size : row.at, files: row.done ? row.files : 0 }
      if (from.every((f) => f.seen.kind === 'file')) this.needs.say({ totalFiles: from.length, totalBytes: from.reduce((n, f, ix) => n + (plan[ix].done ? plan[ix].size : f.seen.size), 0) })
      this.count()
      const one = async (ix: number): Promise<void> => {
        const row = plan[ix]
        const o: One = { ix, row, ...from[ix], to: { path: this.to.join(folder, row.name), tag: tagOf(this.t.id, ix) }, fresh: !rows[ix] }
        const done = o.seen.kind === 'folder' ? await this.folder(o, from.length === 1) : await this.file(o)
        plans.put(this.t.id, ix, { ...row, done: true, size: done.bytes, files: done.files })
        this.count(ix, done)
      }
      const left = plan.flatMap((r, ix) => (r.done ? [] : [ix]))
      const small = (ix: number): boolean => from[ix].seen.kind === 'file' && from[ix].seen.size <= SMALL
      await eachOf(left.filter(small), SMALL_AT_ONCE, one)
      for (const ix of left) {
        signal.throwIfAborted()
        if (!small(ix)) await one(ix)
      }
      return this.left.length ? `${this.left.length === 1 ? 'One item was' : `${this.left.length} items were`} left out: ${this.left.slice(0, 3).join('; ')}${this.left.length > 3 ? '; …' : ''}`.slice(0, 500) : null
    } finally {
      this.close()
    }
  }
  private close(): void {
    for (const s of this.sides.values()) void s.then((side) => side.close(), () => {})
    this.sides.clear()
  }
  private count(ix?: number, now?: { bytes: number; files: number }): void {
    if (ix !== undefined) this.had[ix] = now!
    this.needs.say({ bytes: this.had.reduce((n, h) => n + h.bytes, 0), files: this.had.reduce((n, h) => n + h.files, 0) })
  }

  /** Takes away every part it made. */
  async clean(): Promise<void> {
    const rows = this.needs.plans.rows(this.t.id)
    if (!rows.some((r) => r && !r.done)) return
    try {
      // a part is taken away on a server that is Off to the thread, too: it is his to have gone
      this.mayRun(false)
      const to = await this.side(this.t.to)
      const folder = await to.path(this.t.to.file)
      for (const [ix, row] of rows.entries()) if (row && !row.done) await to.drop({ path: to.join(folder, row.name || 'it'), tag: tagOf(this.t.id, ix) })
    } finally {
      this.close()
    }
  }

  // ── ends ────────────────────────────────────────────────────────────────

  /** A copy left from before may not go to a machine its server's row has come to mean since, nor for a thread he shut out. */
  private mayRun(judged = true): void {
    const { svc, plans } = this.needs
    const { servers, groups } = svc.state()
    for (const id of new Set([...this.t.from, this.t.to].flatMap((p) => (p.at === 'server' ? [p.serverId] : [])))) {
      const s = servers.find((x) => x.id === id)
      if (!s) throw new ServersError('not-found', { what: 'such server' })
      if (judged && this.t.by.who === 'agent' && accessFor(this.t.by, s, groups) === 'off') throw new ServersError('agents-off', { on: s.name })
      if (!plans.sameMachine(this.t.id, s)) throw new ServersError('failed', { what: 'The copy', detail: `${s.name} points at another machine now. Start it again` })
    }
  }
  /** Between a computer and a server the bytes go through here, on a connection of their own: it signs in while the names are looked at. */
  private ready(): void {
    if (![this.t.to, ...this.t.from].some((p) => p.at === 'computer')) return
    for (const p of new Set([this.t.to, ...this.t.from].flatMap((p) => (p.at === 'server' ? [p.serverId] : [])))) void this.needs.svc.connect(p, this.needs.signal).then((c) => c.readyBulk?.(), () => {})
  }
  /** One for each end, however many ask at once: a second one would be closed by nobody. */
  private side(place: TransferPlace): Promise<Side> {
    const key = place.at === 'server' ? place.serverId : `${place.env} ${/^[A-Za-z]:|^\\\\/.test(place.file)}`
    let side = this.sides.get(key)
    if (!side) this.sides.set(key, (side = place.at === 'server' ? ServerSide.open(this.needs.svc, place.serverId, this.needs.signal) : Promise.resolve(new ComputerSide(this.needs.svc, this.needs.asks, place.env, place.file, this.needs.signal))))
    return side
  }

  // ── what goes where ─────────────────────────────────────────────────────

  private async plan(from: From[], rows: (PlanRow | undefined)[], folder: string): Promise<PlanRow[]> {
    const windows = await this.to.windows()
    const names = new Set(rows.flatMap((r) => (r?.name ? [r.name] : [])))
    const wanted: { there: FileSeen | null; itself: boolean }[] = []
    await eachOf(from.entries(), 16, async ([ix, f]) => {
      if (rows[ix]?.name) return
      if (windows && badOnWindows(f.name)) throw new ServersError('failed', { what: f.name, detail: 'Windows allows no such name' })
      if (f.name.length > windowsRoom(folder) - (f.seen.kind === 'folder' ? FOLDER_ROOM : 0)) throw new ServersError('failed', { what: f.name, detail: TOO_LONG })
      const there = await this.to.look(this.to.join(folder, f.name))
      const home = f.side.serverId !== null && f.side.serverId === this.to.serverId
      // the folder it is in already: a copy beside itself, whatever was said of clashes
      const itself = home && this.to.join(folder, f.name) === f.path
      if (home && f.seen.kind === 'folder') await this.notInside(f, folder)
      wanted[ix] = { there, itself }
    })
    const clashes = from.flatMap((f, ix) => (wanted[ix]?.there && !wanted[ix].itself ? [f.name] : []))
    if (clashes.length && this.t.clash === 'ask') throw new Clash(clashes)
    const out: PlanRow[] = []
    for (const [ix, f] of from.entries()) {
      const had = rows[ix]
      if (had?.name) {
        out.push(had)
        continue
      }
      const { there, itself } = wanted[ix]
      const row: PlanRow = { done: false, size: 0, files: 0, at: 0, fromSize: 0, fromTime: 0, ...had, name: f.name, over: false }
      const free = !there && !names.has(f.name)
      if (there && !itself && this.t.clash === 'skip') row.done = true
      else if (there && !itself && this.t.clash === 'replace' && !names.has(f.name)) {
        if ((there.kind === 'folder') !== (f.seen.kind === 'folder')) throw new ServersError('failed', { what: f.name, detail: `a ${there.kind === 'folder' ? 'folder' : 'file'} there has that name` })
        row.over = true
      } else if (!free)
        for (let n = 2; ; n++) {
          row.name = numbered(f.name, n, f.seen.kind === 'folder')
          if (!names.has(row.name) && !(await this.to.look(this.to.join(folder, row.name)))) break
        }
      if (!row.done) names.add(row.name)
      out.push(row)
      this.needs.plans.put(this.t.id, ix, row)
    }
    return out
  }
  private async notInside(f: { path: string; name: string }, folder: string): Promise<void> {
    const side = this.to as ServerSide
    const [real, into] = await Promise.all([side.server.sftp.real(f.path), side.server.sftp.real(folder)])
    if (into === real || into.startsWith(`${real}/`)) throw new ServersError('failed', { what: f.name, detail: 'a folder cannot be copied into itself' })
  }

  // ── one thing ───────────────────────────────────────────────────────────

  /** The server that has it copies it itself, or hands it straight to the other; null when the bytes go through here. */
  private async way(from: Side, seen: FileSeen): Promise<'there' | StraightWay | null> {
    if (!(from instanceof ServerSide) || !(this.to instanceof ServerSide)) return null
    const itself = from.serverId === this.to.serverId
    const [a, b] = [await from.server.shell(), await this.to.server.shell()]
    if (itself) return a ? 'there' : null
    // a small file is over before the two have met
    if (seen.kind === 'file' && seen.size <= SMALL) return null
    const way = a && b ? await this.needs.svc.straight?.(from.serverId, this.to.serverId, this.t.by) : { why: `${(a ? this.to : from).server.on} runs Windows, and copies through Docket.` }
    if (!way || !('why' in way)) return way ?? null
    this.needs.say({ routeWhy: way.why })
    return null
  }
  /** What went wrong between the two is no end of the copy: the rest comes through here. A full disk is full either way. */
  private apart(err: unknown): string {
    const why = asServersError(err)
    if (this.needs.signal.aborted || why.code === 'disk-full') throw err
    this.needs.say({ routeWhy: `The two stopped speaking to each other: ${why.words}`.slice(0, 500) })
    return why.words
  }

  private async straight(way: 'there' | StraightWay, o: One): Promise<void> {
    const from = (o.side as ServerSide).server
    const to = this.to as ServerSide
    const part = to.partAt(o.to)
    const folder = o.seen.kind === 'folder'
    await to.drop(o.to)
    // only the servers know how far it is, so the one it goes to is asked now and then
    let asking = false
    const look = setInterval(async () => {
      if (asking) return
      asking = true
      const bytes = folder ? Number(/^\d+/.exec((await to.server.sh('du -sk "$1" 2>/dev/null', [part]).catch(() => null))?.out.toString() ?? '')?.[0] ?? 0) * 1024 : ((await to.part(o.to).catch(() => null))?.size ?? 0)
      asking = false
      if (bytes) this.count(o.ix, { bytes, files: 0 })
    }, 2000)
    const { signal } = this.needs
    try {
      if (way === 'there') {
        if (folder) await from.act(o.path, 'mkdir -m 700 -- "$2" && exec cp -RPp -- "$1/." "$2"', [o.path, part], { signal })
        else await from.act(o.path, 'umask 077; exec cp -- "$1" "$2"', [o.path, part], { signal })
      } else if (folder) await from.act(o.path, 'cd "$1" && tar -cf - . | eval "$2"', [o.path, way.ssh(shLine(UNTAR, [part]))], { lend: way.lend, signal })
      else await from.act(o.path, 'eval "$2" < "$1"', [o.path, way.ssh(shLine('umask 077; exec cat > "$1"', [part]))], { lend: way.lend, signal })
    } finally {
      clearInterval(look)
      if (way !== 'there') way.done()
    }
  }

  /**
   * Puts a whole part in its place. A name something else took since is settled as he said for clashes, and the part
   * stands ready meanwhile: nothing is sent again. False when it was to be skipped.
   */
  private async place(o: One, how: Omit<Placing, 'over'>): Promise<boolean> {
    const { row, to: spot } = o
    for (;;) {
      row.placing = true
      this.needs.plans.put(this.t.id, o.ix, row)
      try {
        await this.to.place(spot, { ...how, over: row.over })
        return true
      } catch (err) {
        if ((err as ServersError).code !== 'exists' || row.over) throw err
      }
      const clash = row.name === o.name ? this.t.clash : 'both'
      if (clash === 'ask') throw new Clash([row.name])
      if (clash === 'skip') {
        await this.to.drop(spot)
        return false
      }
      if (clash === 'replace') row.over = true
      else {
        const folder = spot.path.slice(0, spot.path.length - row.name.length)
        for (let n = 2; ; n++) {
          row.name = numbered(o.name, n, how.kind === 'folder')
          if (!(await this.to.look(folder + row.name))) break
        }
        spot.path = folder + row.name
      }
    }
  }

  /** Whether an earlier run put it in place and the line went before it was told. */
  private async placed({ row, seen, to: spot }: One): Promise<boolean> {
    if (!row.placing || (await this.to.part(spot))) return false
    const there = await this.to.look(spot.path)
    return !!there && there.kind === seen.kind && (seen.kind === 'folder' || there.size === seen.size)
  }

  private async file(o: One): Promise<{ bytes: number; files: number }> {
    const { plans, say, signal } = this.needs
    const { side: from, path, ix, row, to: spot } = o
    const { to } = this
    let { seen } = o
    if (await this.placed(o)) return { bytes: seen.size, files: 1 }
    let way = await this.way(from, seen)
    for (let tries = 1; ; tries++) {
      signal.throwIfAborted()
      say({ now: path, shape: 'files', route: way ? 'direct' : 'through' })
      let hash: string | null = null
      let bad: string | null = null
      if (way) {
        if (way === 'there') await this.straight(way, { ...o, seen })
        else bad = await this.straight(way, { ...o, seen }).then(() => null, (err) => this.apart(err))
        if (bad) hash = null
        else if ((await to.part(spot))?.size !== seen.size) bad = 'it did not arrive whole'
        else if (way !== 'there') hash = await from.hash(path)
      } else {
        const part = o.fresh && tries === 1 ? null : await to.part(spot)
        // it goes on only from the very file it was begun with
        const mine = part?.kind === 'file' && row.fromSize === seen.size && sameTime(row.fromTime, seen.modifiedAt)
        // a server may have written past a gap; a computer writes in order
        const at = mine ? Math.min(part.size, seen.size, to.serverId === null ? part.size : row.at) : 0
        Object.assign(row, { at, fromSize: seen.size, fromTime: seen.modifiedAt })
        plans.put(this.t.id, ix, row)
        const count = createHash('sha256')
        const size = seen.size
        const bytes = async function* (): AsyncGenerator<Buffer> {
          for await (const b of from.give(path, at, size)) {
            if (!at) count.update(b)
            yield b
          }
        }
        let kept = Date.now()
        const keep = (): void => plans.put(this.t.id, ix, row)
        try {
          await to.takeFile(spot, at, bytes(), {
            size,
            over: row.over,
            kept: (upTo) => {
              // a write that was under way when the copy was stopped
              if (signal.aborted) return
              row.at = upTo
              this.count(ix, { bytes: upTo, files: 0 })
              if (Date.now() - kept < 500) return
              kept = Date.now()
              keep()
            }
          })
          keep()
        } catch (err) {
          keep()
          if ((err as ServersError).code !== 'changed-since') throw err
          bad = 'it changed while it was copied'
        }
        if (bad) hash = null
        else if (at) {
          // its start came at another time: the whole of it is asked for once more
          const now = await from.look(path)
          if (now && sameFile(now, seen)) hash = await from.hash(path)
          else bad = 'it changed while it was copied'
        } else hash = count.digest('hex')
      }
      const got = !bad && hash ? await to.hashPart(spot, seen.size) : null
      if (got && got !== hash) bad = WRONG
      if (!bad)
        try {
          return (await this.place(o, { kind: 'file', mode: seen.mode, modifiedAt: seen.modifiedAt, size: seen.size, hash })) ? { bytes: seen.size, files: 1 } : { bytes: 0, files: 0 }
        } catch (err) {
          // the computer looked at its part itself
          if ((err as ServersError).code !== 'changed-since') throw err
          bad = WRONG
        }
      if (tries >= TRIES) throw new ServersError('failed', { what: path, detail: bad })
      row.at = 0
      way = null
      await to.drop(spot)
      const again = await from.look(path)
      if (!again) throw new ServersError('no-file', { what: path })
      seen = again
    }
  }

  private async folder(o: One, alone: boolean): Promise<{ bytes: number; files: number }> {
    const { say, signal } = this.needs
    const { side: from, path, ix, row, to: spot } = o
    const { to } = this
    const windows = await to.windows()
    const room = to instanceof ServerSide ? Math.min(windowsRoom(spot.path), windowsRoom(to.partAt(spot))) : Infinity
    if (await this.placed(o)) return sum(await from.list(path))
    let way = await this.way(from, o.seen)
    say({ now: path, shape: from.tars && to.tars ? 'tar' : 'files' })
    for (let round = 0; round <= TRIES; round++) {
      signal.throwIfAborted()
      const left = new Map<string, string>()
      // asked for beside the bytes: what there is in all, and at the end what must have come
      const listing = from.list(path).then((all) => {
        const list = all.filter((e) => {
          const why = leftOut(e, windows, room)
          if (why) left.set(e.path, why)
          return !why
        })
        if (alone) say({ totalBytes: sum(list).bytes, totalFiles: sum(list).files })
        return list
      })
      listing.catch(() => {})
      // before a byte is sent, and on a second try as well: what is there already would not tell
      if (windows) oneOnDisk(await listing)
      const place = async (list: readonly FarEntry[]): Promise<{ bytes: number; files: number }> => {
        if (!(await this.place(o, { kind: 'folder', mode: o.seen.mode, modifiedAt: o.seen.modifiedAt, size: 0, hash: null }))) return { bytes: 0, files: 0 }
        for (const [name, why] of left) this.left.push(`${name} (${why})`)
        return sum(list)
      }

      if (way) {
        say({ route: 'direct' })
        const there = way === 'there'
        if (there) {
          await this.straight(way, o)
          return place(await listing)
        }
        await this.straight(way, o).catch((err) => void this.apart(err))
        way = null
        // what one server handed the other is looked at like any part, and what is missing comes through here
        continue
      }
      const part = o.fresh && !round ? null : await to.part(spot)
      let only: FarEntry[] | null = null
      let had = { bytes: 0, files: 0 }
      if (part && part.kind !== 'folder') await to.drop(spot)
      else if (part) {
        const list = await listing
        only = await this.missing(o, list)
        if (!only.length) return place(list)
        const need = sum(only)
        had = { bytes: sum(list).bytes - need.bytes, files: sum(list).files - need.files }
      }
      say({ route: 'through' })
      this.count(ix, had)
      const got: Guarded = { hashes: new Map(), left: [] }
      const onLeft = (name: string, why: string): void => void left.set(name.replace(/^\.\//, ''), why)
      const seen = new Set<string>()
      const items = async function* (this: Copy): AsyncGenerator<Item> {
        for await (const { entry, body } of guard(from.entries(path, only, onLeft), got)) {
          if (leftOut(entry, windows, room)) continue
          seen.add(entry.path)
          if (entry.kind !== 'folder') say({ now: from.join(path, entry.path) })
          yield { entry, body: entry.kind === 'file' ? this.counted(ix, body) : body }
          if (entry.kind !== 'folder') this.count(ix, { ...this.had[ix], files: this.had[ix].files + 1 })
        }
      }
      try {
        await to.takeFolder(spot, items.call(this), { over: row.over })
      } catch (err) {
        // a file shrank or went as it was read: what came stays, and the next round asks for the rest
        const code = (err as ServersError).code
        if ((code !== 'changed-since' && code !== 'no-file') || !(await from.look(path))) throw err
        to.stop?.(spot)
        continue
      }
      const list = await listing
      const come = only ?? list
      const files = come.filter((e) => e.kind === 'file').map((e) => e.path)
      const there = to.serverId === null ? got.hashes : await to.hashParts(spot, files)
      // no hash to be had there: that every byte was taken is all that is known
      if (come.every((e) => seen.has(e.path)) && (!there || files.every((p) => there.get(p) === got.hashes.get(p)))) return place(list)
      to.stop?.(spot)
    }
    throw new ServersError('failed', { what: path, detail: 'the files in it kept changing while they were copied' })
  }

  /** What a part still lacks, folders always among them so that their rights come again; empty when it is whole. */
  private async missing(o: One, list: readonly FarEntry[]): Promise<FarEntry[]> {
    const { to } = this
    const have = new Map((await to.listPart(o.to)).map((e) => [e.path, e]))
    const wanted = new Map(list.map((e) => [e.path, e]))
    const extra = [...have.values()].filter((e) => wanted.get(e.path)?.kind !== e.kind).map((e) => e.path)
    // the top of what goes takes the rest with it
    const top = extra.filter((p) => !extra.some((q) => p.startsWith(`${q}/`)))
    if (top.length) {
      await to.forget(o.to, top)
      for (const p of have.keys()) if (top.some((t) => p === t || p.startsWith(`${t}/`))) have.delete(p)
      if (to.serverId === null) have.clear()
    }
    const same = list.filter((e) => e.kind === 'file' && have.has(e.path) && sameFile(have.get(e.path)!, e)).map((e) => e.path)
    const [here, there] = same.length ? await Promise.all([o.side.hashes(o.path, same), to.hashParts(o.to, same)]) : [null, null]
    const good = new Set(same.filter((p) => !here || !there || (here.has(p) && here.get(p) === there.get(p))))
    const lacks = new Set(list.filter((e) => (e.kind === 'file' ? !good.has(e.path) : !have.has(e.path))))
    // a part that is written to again holds no link while it is, so every one of them comes again
    return lacks.size ? list.filter((e) => e.kind !== 'file' || lacks.has(e)) : []
  }

  private async *counted(ix: number, body: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    for await (const b of body) {
      yield b
      this.count(ix, { ...this.had[ix], bytes: this.had[ix].bytes + b.length })
    }
  }
}

/** Why something of a folder is not carried; null for what is. */
const leftOut = (e: { kind: string; path: string; why?: string }, windows: boolean, room: number): string | null =>
  e.why ?? (e.kind === 'other' ? 'no file, folder or link' : windows && e.path.split('/').some(badOnWindows) ? 'Windows allows no such name' : windows && e.kind === 'link' ? 'Windows makes no such link' : tooLong(e, room) ? TOO_LONG : null)
const TOO_LONG = 'Windows takes no path that long'
/** Windows takes `A` and `a` for one name: the second would take the first's place, and nobody would hear of it. */
function oneOnDisk(list: readonly FarEntry[]): void {
  const names = new Set<string>()
  for (const { path } of list) {
    const name = path.toLowerCase()
    if (names.has(name)) throw new ServersError('failed', { what: path, detail: 'two names in the folder are one on this disk' })
    names.add(name)
  }
}
const WRONG = 'what arrived is not what was sent'
const sum = (list: readonly FarEntry[]): { bytes: number; files: number } => ({ bytes: list.reduce((n, e) => n + (e.kind === 'file' ? e.size : 0), 0), files: list.filter((e) => e.kind !== 'folder').length })
