import { lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { registerReadOnlyFile } from '../files/hooks'
import { saveFile, versionWord } from '../files/save'
import { makeFile, versionOf, withFileLocks } from '../files/write'
import type { MadeSession } from '../../resources/today'
import { maker } from './filing'
import { fenced, houseOf } from './house'
import { archiveJob } from './archiveJobs'
import { runFacts, runFiles, type RunSources } from './runFacts'
import { zipRun } from './runFile'
import { fileRef, homeRow, type RecordOf, type Store } from './store'
import { textThumbs } from './thumbs'

/**
 * A batch's run record (`.tcrun`): the app writes it from what the host holds, at most once a minute while the batch
 * runs and once more when it ends. No thread writes it: `file()` refuses the extension, Files opens it only to read,
 * and a write from a shell is replaced by the next rewrite.
 */
export const RUN_EVERY = 60_000
export const RUN_NAME = 'Run record.tcrun'
/** How long a record waits for the worker's zip before the loop makes it, as it did before the worker had it. */
export const ZIP_WAIT_MS = 3_000
export const RUN_REFUSED = 'Only Docket writes run records.'
export const isRunRecord = (path: string) => /\.tcrun$/i.test(path)
export const runId = (masterId: string) => 'run:' + masterId

export function refuseRunWrites() {
  return registerReadOnlyFile((_ctx, file) =>
    isRunRecord(file.path) ? { reason: 'Docket writes this record as the batch runs.', refused: RUN_REFUSED, moveRefused: RUN_REFUSED } : null
  )
}

export interface RunInputs {
  sources: RunSources
  /** Every thread on this host, for the master's house and its name. */
  sessions(): ReadonlyMap<string, MadeSession>
  zone(): string | undefined
}

/** Zipped off the loop; here when the worker fails or is late, so a batch's last record is never lost to it. */
function zipped(files: Record<string, string>): Promise<Uint8Array> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The worker is late.')), ZIP_WAIT_MS)
  })
  return Promise.race([archiveJob({ kind: 'run', files }), late])
    .catch(() => zipRun(files))
    .finally(() => clearTimeout(timer))
}

/** Writes one master's record now, over whatever lies at its path. Null when the master or its batch is gone. */
export async function writeRun(store: Store, inputs: RunInputs, masterId: string, now = Date.now()): Promise<RecordOf | null> {
  const id = runId(masterId)
  return withFileLocks(['resource:' + id], async () => {
    const all = inputs.sessions()
    const master = all.get(masterId)
    const old = store.get(id)
    if (!master || old?.trash) return null
    const facts = await runFacts(inputs.sources, masterId, now)
    if (!facts) return null
    const { ctx } = store
    const h = old?.house ?? houseOf(ctx, master, all)
    const zone = inputs.zone()
    const { files, words } = runFiles(facts, zone)
    const bytes = await zipped(files)
    let path = old?.path ?? join(h.folder, RUN_NAME)
    // Git's ignore check runs once, when the record is first made (or made again), not on each minute's write.
    const there = fenced(ctx, h, path, false, !old || !lstatSync(path, { throwIfNoEntry: false }))
    const fence = { roots: [h.folder] }
    if (there && old) {
      // His file or a shell's: the record wins, by the version it holds now.
      const saved = await saveFile(fence, refKey(fileRef(ctx, path)), path, bytes, versionWord(await versionOf(path)))
      if ('conflict' in saved) throw new Error('The run record changed while it was written.')
    } else {
      // A name taken by a file Docket did not write keeps that file: the record takes the next free name.
      path = await makeFile(fence, h.folder, basename(path), bytes)
    }
    const stamp = fenced(ctx, h, path)!.mtimeMs
    const row: MadeRow = {
      id,
      kind: 'run',
      title: facts.title,
      by: maker(master),
      house: homeRow(h),
      madeAt: old?.row.madeAt ?? facts.startedAt,
      changedAt: now,
      open: { at: 'saved' },
      filed: true
    }
    const r: RecordOf = { house: h, row, path, stamp, source: 'run' }
    store.put(r, words)
    if (!old) store.mark(r, 'made')
    store.savePreviews(row, textThumbs(row, words))
    return r
  })
}

/** Rewrites each master's record at most once in `every` while its batch runs, and once more when it ends. */
export class RunRecords {
  private readonly last = new Map<string, number>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly ended = new Set<string>()
  private closed = false
  constructor(
    private readonly store: Store,
    private readonly inputs: RunInputs,
    private readonly every = RUN_EVERY,
    private readonly now = Date.now
  ) {}

  /** A push from the master's batch: `finished` when the batch has ended. */
  changed(masterId: string, finished: boolean) {
    if (this.closed) return
    if (finished) {
      if (this.ended.has(masterId)) return
      this.ended.add(masterId)
      this.cancel(masterId)
      return void this.write(masterId)
    }
    this.ended.delete(masterId)
    if (this.timers.has(masterId)) return
    const wait = Math.max(0, (this.last.get(masterId) ?? -Infinity) + this.every - this.now())
    if (!wait) return void this.write(masterId)
    const timer = setTimeout(() => {
      this.timers.delete(masterId)
      void this.write(masterId)
    }, wait)
    // A record waiting for its minute keeps no host up.
    ;(timer as { unref?: () => void }).unref?.()
    this.timers.set(masterId, timer)
  }

  /** Something else the record shows moved (a review): a running batch's record takes it on its minute. */
  touched(masterId: string) {
    if (!this.ended.has(masterId)) this.changed(masterId, false)
  }

  dispose() {
    this.closed = true
    for (const id of [...this.timers.keys()]) this.cancel(id)
  }

  private cancel(masterId: string) {
    clearTimeout(this.timers.get(masterId))
    this.timers.delete(masterId)
  }

  private async write(masterId: string) {
    this.last.set(masterId, this.now())
    try {
      await writeRun(this.store, this.inputs, masterId, this.now())
    } catch (e) {
      console.warn('[resources] Could not write a run record:', e instanceof Error ? e.message : e)
    }
  }
}
