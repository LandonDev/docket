import type { MadeRow } from '@shared/contract-resources-made'
import type { SessionMeta } from '@shared/events'
import { readParts, type Part } from '@shared/pageKit/schema'
import { renderKitDocument } from '@shared/pageKit/render'
import { SISTER_TITLE } from '@shared/sister'
import { archiveJob } from './archiveJobs'
import { file } from './file'
import { validId, type Inputs } from './filing'
import { PAGE_BYTES } from './limits'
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
  const parts = readParts(rawParts)
  if (picturesIn(parts)) throw new Error('A page she files holds words only: leave out pictures.')
  const name = title.trim().slice(0, 200) || 'Untitled'
  const html = renderKitDocument(parts, name)
  const htmlBytes = Buffer.byteLength(html)
  if (htmlBytes > PAGE_BYTES) throw new Error('A page can be at most 2 MB.')
  const by: MadeRow['by'] = { sessionId: sister.id, title: SISTER_TITLE, model: sister.model, provider: sister.provider, reasoning: sister.reasoning ?? null }
  return file(store, {
    house: toolHouse(store, inputs, master),
    by,
    source: 'tool',
    title: name,
    ext: '.tcpage',
    sourceBytes: htmlBytes,
    ...(await archiveJob({ kind: 'page', title: name, html }))
  })
}
