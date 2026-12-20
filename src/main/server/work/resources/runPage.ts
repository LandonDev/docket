import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { injectHtmlRenderBootstrap } from '@shared/htmlRender'
import { KIT, readParts, type Part } from '@shared/pageKit/schema'
import { renderKitDocument } from '@shared/pageKit/render'
import { unpackRun } from './runFacts'
import type { RecordOf } from './store'

/**
 * A run record drawn as a stored page beside the threads' own (htmlRender.ts `pagesDir`), so the window shows it by
 * the page URL it already knows, with the live theme, the kit's script and its policy, on this host or over the peer
 * link. One folder per record, named by a hash of its id; one page per version of the file, the older ones removed.
 */
const folderOf = (r: RecordOf) => 'run_' + createHash('sha256').update(r.row.id).digest('hex').slice(0, 24)

export async function runPage(root: string | null, r: RecordOf, bytes: Uint8Array) {
  const run = unpackRun(bytes)
  return kitPage(root, r, bytes, run.parts, run.title)
}

/** A filed kit page (the sister's, sisterPage.ts) drawn from the parts its file keeps, the same way as a run record. */
export async function filedKitPage(root: string | null, r: RecordOf, bytes: Uint8Array, parts: unknown) {
  return kitPage(root, r, bytes, readParts(parts, { fromFile: true }), r.row.title)
}

async function kitPage(root: string | null, r: RecordOf, bytes: Uint8Array, parts: Part[], title: string) {
  if (!root) throw new Error('This host keeps no pages.')
  const sessionId = folderOf(r)
  const pageId = 'v' + createHash('sha256').update(bytes).digest('hex').slice(0, 24)
  const dir = join(root, sessionId)
  const name = pageId + '.html'
  const there = await readdir(dir).catch(() => [] as string[])
  if (!there.includes(name)) {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name), injectHtmlRenderBootstrap(renderKitDocument(parts, title)))
  }
  for (const old of there) if (old !== name) await rm(join(dir, old), { force: true })
  return { sessionId, pageId, title, kit: KIT }
}

/** A record or a kit page moved to Trash keeps no page of its words; opening it again after Undo draws a new one. */
export async function dropRunPage(root: string | null, r: RecordOf) {
  if (root) await rm(join(root, folderOf(r)), { recursive: true, force: true })
}
