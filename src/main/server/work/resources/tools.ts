import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { realpathSync } from 'node:fs'
import type { ResourceCall } from '@shared/contract-resources-made'
import type { SessionMeta } from '@shared/events'
import { within, sharedOf } from '../files/policy'
import { checkPath, houseOf, type House } from './house'
import { checkedBytes, file, previewWords, readBytes } from './file'
import { packPage, packPictures, pictureType } from './pageFile'
import { maker, threadMap, validId, type Inputs } from './filing'
import type { Store } from './store'
import type { FolderWatch } from './watch'

export type ToolInputs = Inputs & { ownFile(id: string, path: string): Promise<boolean> }
export function toolHouse(store: Store, inputs: Inputs, s: SessionMeta) {
  const all = threadMap(inputs)
  const caller = all.get(s.id)
  if (!caller || !validId(s.id)) throw new Error('No such thread.')
  return houseOf(store.ctx, caller, all)
}
async function source(store: Store, inputs: ToolInputs, s: SessionMeta, h: House, name: string) {
  checkPath(name)
  const path = resolve(s.cwd, name)
  const proofRoot = join(homedir(), '.one-docket-proof')
  const proof = within(path, proofRoot)
  const data = await checkedBytes(path, async (real) => {
    if (real !== path || path.split(sep).some((p) => p.toLowerCase() === '.git')) return false
    if (sharedOf(store.ctx, { at: 'file', host: store.ctx.host, path: real })) return false
    if (proof) return h.code && !!h.projectId && within(real, join(proofRoot, s.id))
    const base = h.fallback ? join(h.root, '.temp-code', 'resources') : join(h.root, 'Resources')
    if (within(real, base) && dirname(real) !== h.folder) return false
    if (!h.code && !within(real, h.root)) return false
    if (!h.code && realpathSync(s.cwd) !== h.root && !within(realpathSync(s.cwd), h.root)) return false
    return inputs.ownFile(s.id, real)
  })
  return { data, path, proof }
}

export async function resourceTool(store: Store, watch: FolderWatch, inputs: ToolInputs, s: SessionMeta, call: ResourceCall) {
  const h = toolHouse(store, inputs, s)
  if (call.tool === 'resource_file') {
    const a = call.args
    if (!!a.path === !!a.paths) throw new Error('Pass path or paths.')
    const files: Awaited<ReturnType<typeof source>>[] = []
    for (const name of a.paths ?? [a.path!]) files.push(await source(store, inputs, s, h, name))
    const first = files[0]
    const ext = extname(first.path).toLowerCase()
    if (files.some((f) => /\.(tcrun|tcpage|tcpics|tcboard)$/i.test(f.path)))
      throw new Error('Choose the source material. Docket writes the archive.')
    const title = a.title || basename(first.path, ext)
    const at = Date.now()
    const base = { house: h, title, source: 'tool' as const, by: maker(s), at }
    let saved
    if (a.paths || a.kind === 'pictures' || files.some((f) => f.proof) || /^\.(png|webp|gif|jpe?g)$/.test(ext)) {
      const items = files.map((f, i) => ({ data: f.data, caption: basename(f.path), id: String(i), at, note: a.note }))
      pictureType(first.data)
      saved = await file(store, {
        ...base,
        ...packPictures(
          title,
          s.id,
          items,
          [],
          files.some((f) => f.proof)
        ),
        ext: '.tcpics',
        private: files.some((f) => f.proof),
        picture: first.data,
        count: { n: items.length, noun: items.length === 1 ? 'picture' : 'pictures' }
      })
    } else if (a.kind === 'page' || /^\.html?$/.test(ext)) {
      saved = await file(store, { ...base, ext: '.tcpage', ...packPage(title, first.data.toString('utf8')) })
    } else {
      saved = await file(store, {
        ...base,
        kind: a.kind === 'plan' || a.kind === 'report' ? a.kind : undefined,
        bytes: first.data,
        ext: ext || '.txt',
        words: previewWords(first.path, first.data)
      })
    }
    return { id: saved.row.id }
  }
  await watch.scan(h)
  if (call.tool === 'resources_list') {
    const text = call.args.text?.toLowerCase()
    return store
      .all()
      .filter((r) => r.house.key === h.key && (!text || r.row.title.toLowerCase().includes(text)) && store.visible(r))
      .map(({ row: { id, title, kind, changedAt } }) => ({ id, title, kind, changedAt }))
  }
  const r = store.get(call.args.id)
  if (!r || r.house.key !== h.key || !store.visible(r)) throw new Error('No such resource in this house.')
  const bytes = await readBytes(store, r)
  return { id: r.row.id, title: r.row.title, kind: r.row.kind, text: previewWords(r.path, bytes) }
}
