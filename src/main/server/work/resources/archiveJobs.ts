import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { outFile } from '../../appRoot'
import { withFileLocks } from '../files/write'
import type { Unpacked } from './boardFile'
import type { Picture, packPage } from './pageFile'
import type { PictureSetDoc } from '@shared/contract-resources-pictures'
import type { packSet, parseSet } from './setFile'

export type ArchiveJob =
  | { kind: 'page'; title: string; html: string; parts?: unknown }
  | { kind: 'pictures'; title: string; by: string; items: Picture[]; notes?: readonly unknown[]; private?: boolean }
  | { kind: 'readBoard'; bytes: Uint8Array; title: string }
  | { kind: 'readPage'; bytes: Uint8Array }
  | { kind: 'readSet'; raw: Uint8Array; method: 0 | 8; size: number }
  | { kind: 'packSet'; doc: PictureSetDoc; entries: Record<string, Uint8Array> }
  | { kind: 'run'; files: Record<string, string> }

type Answer<T extends ArchiveJob> = T extends { kind: 'readBoard' }
  ? Unpacked
  : T extends { kind: 'readPage' }
  ? { html: string; parts: unknown }
  : T extends { kind: 'readSet' }
    ? ReturnType<typeof parseSet>
    : T extends { kind: 'packSet' }
      ? ReturnType<typeof packSet>
      : T extends { kind: 'run' }
        ? Uint8Array
        : ReturnType<typeof packPage>

type Reply = { error?: boolean; result: unknown }
const JOB_MS = 15_000
const NOT_DONE = 'This resource could not be processed within the preview limits.'

/**
 * One worker a lane, kept for the next job, never one a job: a worker thread that ends with work still queued for the
 * engine's helper threads waits for them, and they can be stuck for good, each on a thread that waits too. From then on
 * such a thread never ends and keeps its memory, and `terminate()` does not end it (docs/agents/resources.md).
 */
const kept = new Map<string, Worker>()
/** Workers given up and not yet gone. At this many no more are made: a job fails, and a run record is zipped on the loop. */
const leaving = new Set<Worker>()
export const LEAVING_MAX = 3
let told = false

function giveUp(lane: string, worker: Worker) {
  if (kept.get(lane) !== worker) return
  kept.delete(lane)
  leaving.add(worker)
  void worker.terminate()
}

function workerOf(lane: string): Worker {
  const there = kept.get(lane)
  if (there) return there
  if (leaving.size >= LEAVING_MAX) {
    if (!told) console.warn(`[resources] ${leaving.size} worker threads were told to end and have not: no more are made until one is gone`)
    told = true
    throw new Error(NOT_DONE)
  }
  // Use the built entry on the desktop and box. In Vitest, Node loads the same worker from source.
  const path = process.env.VITEST ? fileURLToPath(new URL('./resourceWorker.ts', import.meta.url)) : outFile('main', 'resourceWorker.js')
  const worker = new Worker(path, { resourceLimits: { maxOldGenerationSizeMb: 256 } })
  worker.on('error', () => giveUp(lane, worker))
  worker.on('exit', () => {
    leaving.delete(worker)
    if (kept.get(lane) === worker) kept.delete(lane)
  })
  kept.set(lane, worker)
  return worker
}

export function archiveJob<T extends ArchiveJob>(job: T): Promise<Answer<T>> {
  // A board's read and a run record's zip have lanes of their own, so neither waits behind a big page being packed.
  const lane = job.kind === 'readBoard' ? 'resources:board-worker' : job.kind === 'run' ? 'resources:run-worker' : 'resources:archive-worker'
  return withFileLocks(
    [lane],
    () =>
      new Promise<Answer<T>>((resolve, reject) => {
        // The host only needs the first picture for the thumbnail. The other buffers, allocated
        // by streamBytes, belong to this job alone. Hand them over instead of copying the batch.
        const transferList = job.kind === 'pictures' ? job.items.slice(1).map((p) => p.data.buffer as ArrayBuffer) : []
        const worker = workerOf(lane)
        const end = (reply?: Reply) => {
          clearTimeout(timer)
          worker.off('message', end).off('error', failed).off('exit', failed)
          // Between jobs it keeps no process up.
          worker.unref()
          if (reply && !reply.error) resolve(reply.result as Answer<T>)
          else reject(new Error(NOT_DONE))
        }
        const failed = () => end()
        const timer = setTimeout(() => {
          giveUp(lane, worker)
          failed()
        }, JOB_MS)
        worker.on('message', end).on('error', failed).on('exit', failed)
        worker.ref()
        try {
          worker.postMessage(job, transferList)
        } catch {
          failed()
        }
      })
  )
}
