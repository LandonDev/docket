import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'
import { RESOURCE_FILES_MAX, type ResourceCall } from '@shared/contract-resources-made'
import { PICTURE_BYTES_MAX, type PictureOp } from '@shared/contract-resources-pictures'
import type { SessionMeta } from '@shared/events'
import { openChecked } from '../../taskLog'
import { within, sharedOf } from '../files/policy'
import { withFileLocks } from '../files/write'
import { checkPath, houseOf, type House } from './house'
import { streamBytes, file, previewWords, readBytes } from './file'
import { pictureType, type Picture } from './pageFile'
import { archiveJob } from './archiveJobs'
import { FILE_BYTES, CALL_BYTES, PAGE_BYTES, checkDaily, reserveDaily } from './limits'
import { maker, threadMap, validId, type Inputs } from './filing'
import { madeFor, type Store, type RecordOf } from './store'
import type { FolderWatch } from './watch'
import { editSet, isSet, outlineOf, readSetFile } from './pictures'

/** `checkouts`: the repos open to the thread (shared/openedRepos.ts), which lie outside its job's folder. */
export type ToolInputs = Inputs & { ownFile(id: string, path: string): Promise<boolean>; checkouts?(id: string): string[] }
export function toolHouse(store: Store, inputs: Inputs, s: SessionMeta, checkout = false) {
  const all = threadMap(inputs)
  const caller = all.get(s.id)
  if (!caller || !validId(s.id)) throw new Error('No such thread.')
  return houseOf(store.ctx, caller, all, checkout)
}
const proofRoot = () => join(homedir(), '.one-docket-proof')
async function source(store: Store, inputs: ToolInputs, s: SessionMeta, h: House, name: string) {
  checkPath(name)
  const path = resolve(s.cwd, name)
  if (/\.(tcrun|tcpage|tcpics|tcboard)$/i.test(path)) throw new Error('Choose the source material. Docket writes the archive.')
  const proof = within(path, proofRoot())
  const opened = await openChecked(path, async (real) => {
    if (real !== path || path.split(sep).some((p) => p.toLowerCase() === '.git')) return false
    if (sharedOf(store.ctx, { at: 'file', host: store.ctx.host, path: real })) return false
    if (proof) return h.code && !!h.projectId && within(real, join(proofRoot(), s.id))
    const base = h.fallback ? join(h.root, '.temp-code', 'resources') : join(h.root, 'Resources')
    if (within(real, base) && dirname(real) !== h.folder) return false
    if (inputs.checkouts?.(s.id).some((dir) => existsSync(dir) && within(real, realpathSync(dir)))) return inputs.ownFile(s.id, real)
    if (!h.code && !within(real, h.root)) return false
    if (!h.code && realpathSync(s.cwd) !== h.root && !within(realpathSync(s.cwd), h.root)) return false
    return inputs.ownFile(s.id, real)
  })
  if (!opened) throw new Error('That file is outside this thread’s reach.')
  return { ...opened, path }
}

type FileArgs = Extract<ResourceCall, { tool: 'resource_file' }>['args']
async function fileSources(store: Store, inputs: ToolInputs, s: SessionMeta, a: FileArgs) {
  if (!!a.path === !!a.paths) throw new Error('Pass path or paths.')
  const names = a.paths ?? [a.path!]
  if (!names.length || names.length > RESOURCE_FILES_MAX) throw new Error('Choose between 1 and 50 files.')
  const proof = names.some((name) => within(resolve(s.cwd, name), proofRoot()))
  const house = toolHouse(store, inputs, s, proof)
  const ext = extname(names[0]).toLowerCase()
  const pictures = !!a.paths || a.kind === 'pictures' || proof || /^\.(png|webp|gif|jpe?g)$/.test(ext)
  const page = a.kind === 'page' || /^\.html?$/.test(ext)
  const files: Awaited<ReturnType<typeof source>>[] = []
  // A note is stored with each picture. Include it before building any repeated metadata.
  let sourceBytes = pictures ? Buffer.byteLength(a.note ?? '') * names.length : 0
  try {
    // Keep the admitted descriptors through the read. Check the entire batch before the first byte.
    for (const name of names) {
      const f = await source(store, inputs, s, house, name)
      files.push(f)
      if (f.st.nlink !== 1) throw new Error('A resource cannot be a link.')
      if ((page || /\.html?$/i.test(name)) && f.st.size > PAGE_BYTES) throw new Error('A page can be at most 2 MB.')
      if (f.st.size > FILE_BYTES) throw new Error('Each file can be at most 25 MB.')
      sourceBytes += f.st.size
      if (sourceBytes > CALL_BYTES) throw new Error('Choose at most 100 MB of files per call.')
    }
    checkDaily(store.db, s.id, sourceBytes)
    const first = files[0]
    const title = (a.title || basename(first.path, ext)).slice(0, 200)
    const at = Date.now()
    const base = { house, title, source: 'tool' as const, by: maker(s), at, sourceBytes }
    let saved
    if (pictures) {
      const items: Picture[] = []
      for (const f of files) {
        const data = await streamBytes(f.fh, f.st.size)
        pictureType(data)
        items.push({ data, caption: basename(f.path), id: String(items.length), at, note: a.note })
      }
      const packed = await archiveJob({ kind: 'pictures', title, by: s.id, items, private: proof })
      saved = await file(store, {
        ...base,
        ...packed,
        ext: '.tcpics',
        private: proof,
        picture: items[0].data,
        count: { n: items.length, noun: items.length === 1 ? 'picture' : 'pictures' }
      })
    } else {
      const bytes = await streamBytes(first.fh, first.st.size)
      saved = page
        ? await file(store, { ...base, ext: '.tcpage', ...(await archiveJob({ kind: 'page', title, html: bytes.toString('utf8') })) })
        : await file(store, {
            ...base,
            kind: a.kind === 'plan' || a.kind === 'report' ? a.kind : undefined,
            bytes,
            ext: ext || '.txt',
            words: previewWords(first.path, bytes)
          })
    }
    return { id: saved.row.id }
  } finally {
    await Promise.allSettled(files.map((f) => f.fh.close()))
  }
}
type AddOp = Extract<PictureOp, { op: 'add' }>
// Every picture a thread adds is admitted, and the whole edit's sizes checked, before the first byte is read.
async function editPictures(store: Store, inputs: ToolInputs, s: SessionMeta, h: House, allowed: (r: RecordOf) => boolean, set: string, ops: readonly PictureOp[]) {
  const target = store.get(set)
  const opened = new Map<AddOp, Awaited<ReturnType<typeof source>>>()
  try {
    let total = 0
    for (const op of ops) {
      if (op.op !== 'add') continue
      if (op.data || !op.path) throw new Error('Add a picture by its path.')
      const proof = within(resolve(s.cwd, op.path), proofRoot())
      if (proof && !target?.row.private) throw new Error('Proof pictures go only into a private set.')
      const f = await source(store, inputs, s, proof ? toolHouse(store, inputs, s, true) : h, op.path)
      opened.set(op, f)
      if (f.st.nlink !== 1) throw new Error('A resource cannot be a link.')
      if (f.st.size > PICTURE_BYTES_MAX) throw new Error('That picture is too large.')
      total += f.st.size
      if (total > CALL_BYTES) throw new Error('Choose at most 100 MB of files per call.')
    }
    if (total) reserveDaily(store.db, s.id, total)
    const who = {
      by: s.id,
      async add(op: AddOp) {
        const f = opened.get(op)!
        const data = await streamBytes(f.fh, f.st.size)
        pictureType(data)
        return data
      }
    }
    return outlineOf((await editSet(store, set, ops, who, allowed)).doc)
  } finally {
    await Promise.allSettled([...opened.values()].map((f) => f.fh.close()))
  }
}
export async function resourceTool(store: Store, watch: FolderWatch, inputs: ToolInputs, s: SessionMeta, call: Exclude<ResourceCall, { tool: 'board_edit' }>) {
  // Concurrent callers cannot multiply the per-call buffer allowance.
  if (call.tool === 'resource_file') return withFileLocks(['resources:inputs'], () => fileSources(store, inputs, s, call.args))
  const h = toolHouse(store, inputs, s)
  const checkoutKey = h.code && h.projectId && !h.fallback ? toolHouse(store, inputs, s, true).key : undefined
  const allowed = (r: RecordOf) => r.house.key === h.key || (!!r.row.private && r.house.key === checkoutKey)
  if (call.tool === 'pictures_edit')
    return withFileLocks(['resources:inputs'], () => editPictures(store, inputs, s, h, allowed, call.args.set, call.args.ops))
  await watch.scan(h)
  if (call.tool === 'resources_list') {
    const text = call.args.text?.toLowerCase()
    const inside = text ? store.find(text) : undefined
    const stands = new Map<string, boolean>()
    return store
      .all()
      .filter((r) => allowed(r) && madeFor(r) && (!text || r.row.title.toLowerCase().includes(text) || inside!.has(r.row.id)) && store.visible(r, stands))
      .map(({ row: { id, title, kind, changedAt } }) => ({ id, title, kind, changedAt }))
  }
  const r = store.get(call.args.id)
  if (!r || !allowed(r) || !store.visible(r)) throw new Error('No such resource in this house.')
  if (isSet(r)) return { id: r.row.id, title: r.row.title, kind: r.row.kind, ...outlineOf(await readSetFile(store, r)) }
  const bytes = await readBytes(store, r, CALL_BYTES)
  return { id: r.row.id, title: r.row.title, kind: r.row.kind, text: previewWords(r.path, bytes) }
}
