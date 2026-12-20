import type { MadeRow } from '@shared/contract-resources-made'
import type { SessionMeta } from '@shared/events'
import { readParts, type Part } from '@shared/pageKit/schema'
import { renderKitDocument } from '@shared/pageKit/render'
import { injectHtmlRenderBootstrap } from '@shared/htmlRender'
import { SISTER_TITLE } from '@shared/sister'
import { archiveJob } from './archiveJobs'
import { file } from './file'
import { withFileLocks } from '../files/write'
import { validId, type Inputs } from './filing'
import { PAGE_BYTES, checkDaily } from './limits'
import type { RecordOf, Store } from './store'
import { toolHouse } from './tools'

/** A part that reads a file of the computer: she files only words, so a picture anywhere in her page is refused. */
function picturesIn(parts: readonly Part[]): boolean {
  return parts.some((p) => {
    if (p.kind === 'pictures') return true
    if (p.kind === 'fold') return picturesIn(p.parts)
    if (p.kind === 'tabs') return p.tabs.some((t) => picturesIn(t.parts))
    if (p.kind === 'compare') return p.before.kind === 'pictures' || p.after.kind === 'pictures'
    return false
  })
}

/** Every word of her parts with a link's `](` broken, as a run record's (runFacts.ts `safe`): the kit draws
 *  `[words](https://…)` as a link, and her page links nowhere, as her answers do not (sister.md "No link out"). */
function unlinked(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(/\]\(/g, ']\u2060(')
  if (Array.isArray(v)) return v.map(unlinked)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unlinked(x)]))
  return v
}

/** Her parts as the kit may draw them: read, links broken, no picture. Filing throws what it refused; opening a
 *  file (`fromFile`) checks again what is on disk now, since the file may have changed since she filed it. */
export function herParts(raw: unknown, fromFile = false): Part[] {
  const parts = readParts(unlinked(raw), { fromFile })
  if (picturesIn(parts)) throw new Error('A page she files holds words only: leave out pictures.')
  return parts
}

/** Her page fence's shorthands (sister/prompt.ts) in the house kit's shapes, so the parts she is taught file as they
 *  draw: `{bars, unit?}` is a bars chart, and one score alone is a fact. Anything else goes to `readParts` as it is. */
function fromFence(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw
  return raw.map((p) => {
    if (!p || typeof p !== 'object') return p
    const o = p as Record<string, unknown>
    if (Array.isArray(o.bars)) return { chart: { kind: 'bars', rows: o.bars, ...(typeof o.unit === 'string' ? { unit: o.unit } : {}) } }
    if (Array.isArray(o.scores) && o.scores.length === 1) {
      const one = o.scores[0] as { value?: unknown; label?: unknown }
      return { facts: [[String(one?.label ?? ''), String(one?.value ?? '')]] }
    }
    return p
  })
}

/**
 * The sister's one act (docs/agents/sister.md "Her one act"): a kit page of her words, filed into her master's
 * Resources through `file()`, the path every thread's filing takes. The master comes from the host, never from her;
 * the page is new every time (no id), so she overwrites nothing; it is stamped as hers, so her day's bytes are hers.
 */
export async function fileSisterPage(
  store: Store,
  inputs: Inputs,
  master: SessionMeta,
  sister: Pick<SessionMeta, 'id' | 'model' | 'provider' | 'reasoning'>,
  title: string,
  rawParts: unknown
): Promise<RecordOf> {
  if (!validId(sister.id) || sister.id === master.id) throw new Error('No such sister.')
  const wire = unlinked(fromFence(rawParts))
  const parts = herParts(wire)
  const name = title.trim().slice(0, 200) || 'Untitled'
  // The house theme goes in with the page, as every filed page's does: the saved reader adds none.
  const html = injectHtmlRenderBootstrap(renderKitDocument(parts, name))
  // The file keeps her parts beside the page, so both count against the page's size and her day.
  const bytes = Buffer.byteLength(html) + Buffer.byteLength(JSON.stringify(wire))
  if (bytes > PAGE_BYTES) throw new Error('A page can be at most 2 MB.')
  checkDaily(store.db, sister.id, bytes)
  const by: MadeRow['by'] = { sessionId: sister.id, title: SISTER_TITLE, model: sister.model, provider: sister.provider, reasoning: sister.reasoning ?? null }
  // Under the lock every thread's filing takes (tools.ts `resource_file`), so two pages of one title never race for a name.
  return withFileLocks(['resources:inputs'], async () => file(store, {
    house: toolHouse(store, inputs, master),
    by,
    source: 'tool',
    title: name,
    ext: '.tcpage',
    sourceBytes: bytes,
    ...(await archiveJob({ kind: 'page', title: name, html, parts: wire }))
  }))
}
