import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { renderKitDocument } from '@shared/pageKit/render'
import { readParts, type Part } from '@shared/pageKit/schema'
import { GUEST_RESOURCE_BYTES, type GuestResourceView } from '@shared/work/guestResource'
import { SHARE_REFUSALS } from '@shared/work/guestRoles'
import { archiveJob } from './archiveJobs'
import { readBytes } from './file'
import type { Host } from './house'
import { PART_ENTRY, sealedPage } from './pageFile'
import { setDocOf } from './pictures'
import { Store, type RecordOf } from './store'

/**
 * What a guest link shows of a resource (docs/agents/resources.md "Share"): a page drawn again by the host from its
 * kit parts, or a picture set's pictures with their labels and captions. Never a page's own markup, a set's notes or
 * who made it, nor anything else of his: the view holds its pictures inline and reaches nothing.
 */

/** A page or picture set's file as stored, read whole for its view: past this it is not shared. */
export const SHARE_FILE_BYTES = 2 * GUEST_RESOURCE_BYTES

/** The page or picture set filed at a path: live, in reach, never private or in Trash. */
export function resourceAt(ctx: Host, path: string): RecordOf | null {
  try {
    const real = realpathSync(path)
    const store = new Store(ctx)
    const id = store.db.prepare('SELECT id FROM resources WHERE at IN (?,?) AND gone_at IS NULL').get(path, real)?.id
    const r = id === undefined ? undefined : store.get(String(id))
    if (!r || realpathSync(r.path) !== real || (r.row.kind !== 'page' && r.row.kind !== 'pictures') || r.row.private || !store.visible(r)) return null
    return r
  } catch {
    return null
  }
}

/** Why the resource at a path may not be shared, or null when a link may show it: a page only when kit parts drew it. */
export function shareRefusal(ctx: Host, path: string): string | null {
  const r = resourceAt(ctx, path)
  return !r ? SHARE_REFUSALS.notResource : r.row.kind === 'page' && !r.kit ? SHARE_REFUSALS.freePage : null
}

/** The resource filed at a path that a link may show (shareRefusal), or null. */
export function sharedResource(ctx: Host, path: string): RecordOf | null {
  const r = resourceAt(ctx, path)
  return r && (r.row.kind !== 'page' || r.kit) ? r : null
}

const dataUrl = (entry: string, bytes: Uint8Array) => `data:image/${entry.slice(entry.lastIndexOf('.') + 1)};base64,${Buffer.from(bytes).toString('base64')}`

export async function shareView(ctx: Host, r: RecordOf): Promise<GuestResourceView> {
  const info = await lstat(r.path)
  if (info.size > SHARE_FILE_BYTES) throw new Error(SHARE_REFUSALS.tooLarge)
  const bytes = await readBytes(new Store(ctx), r, SHARE_FILE_BYTES)
  const kind = r.row.kind === 'page' ? 'page' : 'pictures'
  const got = await archiveJob({ kind: 'share', bytes, of: kind, max: GUEST_RESOURCE_BYTES })
  if ('tooLarge' in got) throw new Error(SHARE_REFUSALS.tooLarge)
  const title = r.row.title
  if (kind === 'pictures') {
    const set = setDocOf(JSON.parse(got.json))
    if (set.private) throw new Error(SHARE_REFUSALS.privateSet)
    const pictures = set.pictures.flatMap((p) => {
      const img = got.images[p.entry]
      return img ? [{ label: p.label, caption: p.caption, w: p.w, h: p.h, src: dataUrl(p.entry, img) }] : []
    })
    return { kind, title, pictures }
  }
  const doc = JSON.parse(got.json) as { parts?: unknown }
  if (!Array.isArray(doc.parts)) throw new Error(SHARE_REFUSALS.freePage)
  let parts: Part[]
  try {
    parts = readParts(doc.parts, { fromFile: true })
  } catch {
    throw new Error(SHARE_REFUSALS.freePage)
  }
  // Each picture is drawn with a mark of this call's own, sealed, then given its bytes: no picture is ever read as markup.
  const nonce = randomBytes(12).toString('hex')
  const urls: string[] = []
  const drawn = parts.map((part): Part => {
    if (part.kind !== 'pictures') return part
    return {
      ...part,
      pictures: part.pictures.map((p) => {
        const entry = PART_ENTRY.exec(p.src)?.[1]
        const img = entry && got.images[entry]
        if (!entry || !img) throw new Error(SHARE_REFUSALS.freePage)
        urls.push(dataUrl(entry, img))
        return { ...p, src: `data:image/png;base64,TC${nonce}N${urls.length - 1}E` }
      })
    }
  })
  const sealed = sealedPage(renderKitDocument(drawn, title)).html
  const html = sealed.replace(new RegExp(`data:image/png;base64,TC${nonce}N(\\d+)E`, 'g'), (_, i: string) => urls[Number(i)])
  return { kind, title, html }
}
