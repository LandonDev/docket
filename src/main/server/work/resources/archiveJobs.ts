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

// Use the built entry on the desktop and box. In Vitest, Node loads the same worker from source.
export function archiveJob<T extends ArchiveJob>(job: T): Promise<Answer<T>> {
  // A board's read and a run record's zip have lanes of their own, so neither waits behind a big page being packed.
  return withFileLocks(
    [job.kind === 'readBoard' ? 'resources:board-worker' : job.kind === 'run' ? 'resources:run-worker' : 'resources:archive-worker'],
    () =>
      new Promise<Answer<T>>((resolve, reject) => {
        const path = process.env.VITEST ? fileURLToPath(new URL('./resourceWorker.ts', import.meta.url)) : outFile('main', 'resourceWorker.js')
        // The host only needs the first picture for the thumbnail. The other buffers, allocated
        // by streamBytes, belong to this job alone. Hand them over instead of copying the batch.
        const transferList = job.kind === 'pictures' ? job.items.slice(1).map((p) => p.data.buffer as ArrayBuffer) : []
        const worker = new Worker(path, { workerData: job, transferList, resourceLimits: { maxOldGenerationSizeMb: 256 } })
        let answered = false
        const fail = () => reject(new Error('This resource could not be processed within the preview limits.'))
        const timer = setTimeout(() => {
          fail()
          void worker.terminate()
        }, 15000)
        worker.once('error', fail)
        worker.once('message', (reply: { error?: boolean; result: Answer<T> }) => {
          answered = true
          if (reply.error) fail()
          else resolve(reply.result)
        })
        worker.once('exit', () => {
          clearTimeout(timer)
          if (!answered) fail()
        })
      })
  )
}
