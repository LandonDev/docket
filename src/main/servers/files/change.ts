import type { ServersParams } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { PartHandlers } from '../parts'
import { Far, join, parentOf } from './far'
import { eachOf, type NamedSeen } from './sftp'
import { weigh } from './tar'

/** Folders made, and entries moved, deleted, linked and given other rights (docs/agents/servers.md "5. Files engine"). */

type Change = ServersParams<'servers.files.change'>['change']
const AT_ONCE = 32

/** Everything under a folder, each folder before what is in it; no link is followed. `at` is the path from there. */
export async function* walk(far: Pick<Far, 'sftp'>, root: string, signal?: AbortSignal, count = weigh()): AsyncGenerator<NamedSeen & { at: string }> {
  // several folders are read at once and handed on in order, a parent first
  const left: { at: string; rows: Promise<NamedSeen[]> }[] = []
  const queue: string[] = ['']
  const read = async (at: string): Promise<NamedSeen[]> => {
    const all: NamedSeen[] = []
    for await (const list of far.sftp.folder(at ? join(root, at) : root)) {
      signal?.throwIfAborted()
      for (const e of list) count(at + e.name)
      all.push(...list)
    }
    return all
  }
  while (left.length || queue.length) {
    signal?.throwIfAborted()
    while (queue.length && left.length < 16) {
      const at = queue.shift()!
      const rows = read(at)
      rows.catch(() => {})
      left.push({ at, rows })
    }
    const { at, rows } = left.shift()!
    for (const e of await rows) {
      const here = at ? `${at}/${e.name}` : e.name
      if (e.kind === 'folder') queue.push(here)
      yield { ...e, at: here }
    }
  }
}

/** What stands at the root of the disk or is the login's home goes with no single press. */
async function mayDelete(far: Far, path: string): Promise<void> {
  const home = await far.home()
  if (path === '/' || home === path || home.startsWith(`${path}/`)) throw new ServersError('failed', { what: 'Deleting it', detail: `${path} holds this login's home` })
}

export async function removeAll(far: Far, path: string, signal?: AbortSignal): Promise<void> {
  const s = await far.sftp.look(path)
  if (!s) return
  if (s.kind !== 'folder') return far.sftp.unlink(path)
  if (await far.shell()) return far.act(path, 'exec rm -rf -- "$1"', [path], { signal })
  const folders: string[] = []
  const files: string[] = []
  for await (const e of walk(far, path, signal)) (e.kind === 'folder' ? folders : files).push(join(path, e.at))
  await eachOf(files, AT_ONCE, (f) => far.sftp.unlink(f))
  for (const f of folders.reverse()) await far.sftp.rmdir(f)
  await far.sftp.rmdir(path)
}

/** A folder a reader may enter: wherever there is a right to read, one to go in. */
export const folderMode = (mode: number): number => mode | ((mode & 0o444) >> 2)

async function change(far: Far, c: Change, signal: AbortSignal): Promise<void> {
  const { sftp } = far
  switch (c.op) {
    case 'folder': {
      const at = await far.mayName(await far.path(c.at), true)
      return sftp.mkdir(at).catch(async (err: ServersError) => {
        throw err.code === 'failed' && (await sftp.look(at)) ? new ServersError('exists', { what: at }) : err
      })
    }
    case 'link': {
      const at = await far.path(c.at)
      if (await sftp.look(at)) throw new ServersError('exists', { what: at })
      return sftp.symlink(c.to, at)
    }
    case 'move': {
      const from = await far.entry(c.from)
      const to = await far.mayName(await far.path(c.to))
      const [there, taken] = await Promise.all([sftp.lstat(from), sftp.look(to)])
      if (taken) {
        // a letter's case changed, on a disk that takes both for one name
        const same = from.toLowerCase() === to.toLowerCase() && from !== to && taken.size === there.size && taken.modifiedAt === there.modifiedAt && taken.kind === there.kind && !(await exactName(far, to))
        if (!same) throw new ServersError('exists', { what: to })
      }
      try {
        return await sftp.rename(from, to)
      } catch (err) {
        if ((err as ServersError).code !== 'failed') throw err
        if (await sftp.look(to)) throw new ServersError('exists', { what: to })
        // to another disk: the server's own mv copies it there, then takes the old one away
        if (await far.shell()) return far.act(from, '[ -e "$2" ] || [ -L "$2" ] && { echo "it is already there" >&2; exit 1; }; exec mv -- "$1" "$2"', [from, to], { signal })
        throw err
      }
    }
    case 'delete':
      for (const one of c.at) {
        signal.throwIfAborted()
        const at = await far.entry(one)
        const s = await sftp.lstat(at)
        if (s.kind !== 'folder') await sftp.unlink(at)
        else {
          await mayDelete(far, at)
          if (c.all) await removeAll(far, at, signal)
          else
            await sftp.rmdir(at).catch((err: ServersError) => {
              throw err.code === 'failed' ? new ServersError('failed', { what: at, detail: 'the folder is not empty' }) : err
            })
        }
      }
      return
    case 'mode': {
      const at = await far.path(c.at)
      const s = await sftp.stat(at)
      if (!c.all || s.kind !== 'folder') return sftp.setstat(at, { mode: c.mode })
      const real = await sftp.real(at)
      const inside = folderMode(c.mode)
      if (await far.shell())
        return far.act(real, 'find "$1" -type d -exec chmod "$2" {} + -o -type f -exec chmod "$3" {} +', [real, inside.toString(8).padStart(4, '0'), c.mode.toString(8).padStart(4, '0')], { signal })
      await sftp.setstat(real, { mode: inside })
      return eachOf(walk(far, real, signal), AT_ONCE, async (e) => {
        if (e.kind !== 'link') await sftp.setstat(join(real, e.at), { mode: e.kind === 'folder' ? inside : c.mode })
      })
    }
    case 'owner': {
      if (!c.owner && !c.group) throw new ServersError('bad-request', { detail: 'an owner or a group' })
      const at = await far.entry(c.at)
      if (!(await far.shell())) throw new ServersError('failed', { what: 'Changing the owner', detail: `${far.on} runs no command that can` })
      return far.act(at, `exec chown -h ${c.all ? '-R ' : ''}-- "$2" "$1"`, [at, `${c.owner ?? ''}${c.group ? `:${c.group}` : ''}`], { signal })
    }
  }
}

async function exactName(far: Far, path: string): Promise<boolean> {
  const name = path.slice(path.lastIndexOf('/') + 1)
  for await (const list of far.sftp.folder(parentOf(path))) if (list.some((e) => e.name === name)) return true
  return false
}

export const changeHandlers: PartHandlers = {
  'servers.files.change': async ({ serverId, change: c }, { signal }, svc) => {
    await Far.use(svc, serverId, signal, (far) => change(far, c, signal))
    return null
  }
}
