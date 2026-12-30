import { SERVERS_LIST_MAX, type FileFound, type FileList, type FileSpace, type FileStat, type ServerFile } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { PartHandlers, ServiceCtx } from '../parts'
import { Far, join, nameOf } from './far'
import { eachOf, NAMES, type NamedSeen, type Sftp } from './sftp'

/** What a folder holds, one entry, a search by name, and the room on a disk (docs/agents/servers.md "5. Files engine"). */

const LINKS_AT_ONCE = 64
const FIRST_ROWS = 100
const FIRST_MS = 40
const PAGE_ROWS = 2000
/** Rows read ahead of whoever asks for them. */
const AHEAD_ROWS = 20_000
const KEEP_MS = 60_000
const FIND_MS = 30_000
/** Folders a search opens by SFTP, where the server has no `find` of its own. */
const FIND_FOLDERS = 20_000

/** The rows a window shows: each link with where it points and what is there. */
async function rowsOf(sftp: Sftp, folder: string, list: readonly NamedSeen[]): Promise<ServerFile[]> {
  const rows = list.map((e): ServerFile => ({ name: e.name, kind: e.kind, leadsTo: null, size: e.size, modifiedAt: e.modifiedAt, mode: e.mode, owner: e.owner, group: e.group }))
  await eachOf(
    rows.filter((r) => r.kind === 'link'),
    LINKS_AT_ONCE,
    async (row) => {
      const at = join(folder, row.name)
      const [to, there] = await Promise.all([sftp.readlink(at).catch(() => null), sftp.stat(at).catch(() => null)])
      row.target = to?.slice(0, 4096) ?? null
      row.leadsTo = there ? (there.kind === 'link' ? 'other' : there.kind) : null
    }
  )
  return rows
}

interface Listing {
  serverId: string
  folder: string
  rows: ServerFile[]
  done: boolean
  error: unknown
  stopped: boolean
  /** told at each batch that came, and at each one taken */
  moved: Set<() => void>
  timer?: NodeJS.Timeout
}

const moved = (l: Listing): Promise<void> =>
  new Promise((resolve) => {
    const once = (): void => {
      l.moved.delete(once)
      resolve()
    }
    l.moved.add(once)
  })

/** Folders being read for a window that takes them page by page. */
export class Listings {
  private readonly open = new Map<string, Listing>()

  /** Closes `far` once the whole folder was read, or nobody asks for more. */
  async start(svc: ServiceCtx, far: Far, folder: string): Promise<FileList> {
    const l: Listing = { serverId: far.server.id, folder, rows: [], done: false, error: null, stopped: false, moved: new Set() }
    void this.read(far, l)
    await this.until(l, () => l.done || l.rows.length >= FIRST_ROWS)
    return this.answer(svc.id('list'), l)
  }

  async next(id: string, serverId: string): Promise<FileList> {
    const l = this.open.get(id)
    if (!l || l.serverId !== serverId) throw new ServersError('ended')
    this.open.delete(id)
    clearTimeout(l.timer)
    await this.until(l, () => l.done || l.rows.length > 0, 0)
    return this.answer(id, l)
  }

  close(): void {
    for (const l of this.open.values()) this.stop(l)
    this.open.clear()
  }

  private stop(l: Listing): void {
    l.stopped = true
    clearTimeout(l.timer)
    for (const fn of [...l.moved]) fn()
  }

  private answer(id: string, l: Listing): FileList {
    // what came before it broke is shown with the reason, not in place of it
    if (l.error && !l.rows.length) throw l.error
    const files = l.rows.splice(0, PAGE_ROWS)
    for (const fn of [...l.moved]) fn()
    const more = !l.done || l.rows.length > 0 || !!l.error
    if (more) {
      this.open.set(id, l)
      l.timer = setTimeout(() => {
        this.open.delete(id)
        this.stop(l)
      }, KEEP_MS)
      l.timer.unref()
    }
    return { folder: l.folder, files, more, next: more ? id : null }
  }

  private async read(far: Far, l: Listing): Promise<void> {
    try {
      for await (const list of far.sftp.folder(l.folder)) {
        l.rows.push(...(await rowsOf(far.sftp, l.folder, list)))
        for (const fn of [...l.moved]) fn()
        while (l.rows.length >= AHEAD_ROWS && !l.stopped) await moved(l)
        if (l.stopped) break
      }
    } catch (err) {
      l.error = err
    } finally {
      far.close()
    }
    l.done = true
    for (const fn of [...l.moved]) fn()
  }

  /** `ms`: with rows there already, how long to wait for a fuller first page. */
  private until(l: Listing, ready: () => boolean, ms = FIRST_MS): Promise<void> {
    if (ready()) return Promise.resolve()
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined
      const look = (): void => {
        if (ready()) return done()
        if (ms && l.rows.length && !timer) timer = setTimeout(done, ms)
      }
      const done = (): void => {
        clearTimeout(timer)
        l.moved.delete(look)
        resolve()
      }
      l.moved.add(look)
    })
  }
}

/** Who an entry is of, by name: SFTP gives numbers for one read alone, and ssh2 misreads the extension that has the names. */
async function namesOf(far: Far, at: string): Promise<{ owner: string; group: string } | null> {
  if (!(await far.shell())) return null
  const { out } = await far.sh('ls -ld -- "$1"', [at])
  const said = NAMES.exec(out.toString('utf8'))
  return said && { owner: said[1].slice(0, 100), group: said[2].slice(0, 100) }
}

/** Letters `find` would read as a pattern stand for themselves. */
export const findPattern = (name: string): string => `*${name.replace(/[*?[\]\\]/g, '\\$&')}*`

async function find(far: Far, folder: string, name: string, most: number, signal: AbortSignal): Promise<FileFound> {
  const paths: string[] = []
  let more = false
  const late = AbortSignal.any([signal, AbortSignal.timeout(FIND_MS)])
  if (await far.shell()) {
    // the kernel's own folders hold no file of his, and never end
    const ch = await far.start('exec find "$1" \\( -path /proc -o -path /sys \\) -prune -o -iname "$2" -print0 2>/dev/null', [folder === '/' ? '/' : `${folder}/`, findPattern(name)])
    const stop = (): void => ch.close()
    late.addEventListener('abort', stop, { once: true })
    ch.stdin.end()
    ch.stderr.resume()
    let held = Buffer.alloc(0)
    ch.stdout.on('data', (d: Buffer) => {
      if (more) return
      held = Buffer.concat([held, d])
      for (let at = held.indexOf(0); at >= 0; at = held.indexOf(0)) {
        const path = held.subarray(0, at).toString('utf8').replace(/\/{2,}/g, '/')
        held = held.subarray(at + 1)
        if (path.replace(/\/$/, '') === folder) continue
        if (paths.length >= most) {
          more = true
          return ch.close()
        }
        paths.push(path)
      }
      // no path is this long: what comes is no list of names
      if (held.length > 64 * 1024) {
        more = true
        ch.close()
      }
    })
    await ch.ended
    late.removeEventListener('abort', stop)
  } else {
    const wanted = name.toLowerCase()
    let left = [folder]
    let opened = 0
    while (left.length && !more && !late.aborted) {
      const below: string[] = []
      await eachOf(left, 16, async (at) => {
        if (more || late.aborted) return
        if (++opened > FIND_FOLDERS) return void (more = true)
        try {
          for await (const list of far.sftp.folder(at))
            for (const e of list) {
              if (e.kind === 'folder') below.push(join(at, e.name))
              if (!e.name.toLowerCase().includes(wanted)) continue
              if (paths.length < most) paths.push(join(at, e.name))
              else more = true
            }
        } catch (err) {
          // a folder this login may not open is passed by; the one he named is not
          if (at === folder || (err as ServersError).code === 'dropped') throw err
        }
      })
      left = below
    }
  }
  signal.throwIfAborted()
  if (late.aborted) more = true
  const files: FileFound['files'] = []
  await eachOf(paths.sort(), LINKS_AT_ONCE, async (path) => {
    const s = await far.sftp.lstat(path).catch(() => null)
    if (s) files.push({ file: path, name: nameOf(path), kind: s.kind, leadsTo: null, size: s.size, modifiedAt: s.modifiedAt, mode: s.mode, owner: String(s.uid), group: String(s.gid) })
  })
  return { folder, files: files.sort((a, b) => (a.file < b.file ? -1 : 1)), more }
}

export const browseHandlers = (listings: (svc: ServiceCtx) => Listings): PartHandlers => ({
  'servers.files.list': async ({ serverId, folder, pages, next }, { signal }, svc) => {
    if (next) return listings(svc).next(next, serverId)
    return Far.use(svc, serverId, signal, async (far) => {
      const at = await far.sftp.real(await far.path(folder))
      // it goes on after this answer, with a share of its own
      if (pages) return listings(svc).start(svc, await Far.open(svc, serverId, signal), at)
      const list: NamedSeen[] = []
      for await (const rows of far.sftp.folder(at)) {
        list.push(...rows)
        if (list.length > SERVERS_LIST_MAX) break
      }
      signal.throwIfAborted()
      return { folder: at, files: await rowsOf(far.sftp, at, list.slice(0, SERVERS_LIST_MAX)), more: list.length > SERVERS_LIST_MAX, next: null }
    })
  },

  'servers.files.stat': ({ serverId, file }, { signal }, svc): Promise<FileStat> =>
    Far.use(svc, serverId, signal, async (far) => {
      const at = await far.entry(file)
      const [s, names] = await Promise.all([far.sftp.lstat(at), namesOf(far, at)])
      // a path shown to him has a name; the root's is its slash
      const [entry] = await rowsOf(far.sftp, at.slice(0, at.lastIndexOf('/')) || '/', [{ ...s, owner: names?.owner ?? String(s.uid), group: names?.group ?? String(s.gid), name: nameOf(at) || '/' }])
      return { file: at, entry }
    }),

  'servers.files.find': ({ serverId, folder, name, limit }, { signal }, svc) =>
    Far.use(svc, serverId, signal, async (far) => find(far, await far.sftp.real(await far.path(folder)), name, limit ?? 200, signal)),

  'servers.files.space': ({ serverId, folder }, { signal }, svc): Promise<FileSpace> =>
    Far.use(svc, serverId, signal, async (far) => spaceOf(far, await far.path(folder)))
})

export async function spaceOf(far: Far, at: string): Promise<FileSpace> {
  const said = await far.sftp.space(at)
  if (said) return said
  if (await far.shell()) {
    const { code, out } = await far.sh('df -Pk "$1"', [at])
    const row = code === 0 ? /^.*?\s(\d+)\s+\d+\s+(-?\d+)\s+\d+%/m.exec(out.toString('utf8').split('\n').slice(1).join('\n')) : null
    if (row) return { totalBytes: Number(row[1]) * 1024, freeBytes: Math.max(0, Number(row[2])) * 1024 }
  }
  return { freeBytes: null, totalBytes: null }
}
