import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { outFile } from '../../appRoot'
import { withFileLocks } from '../files/write'
import type { Unpacked } from './boardFile'
import type { Picture, packPage, unpackPictures } from './pageFile'

export type ArchiveJob =
  | { kind: 'page'; title: string; html: string }
  | { kind: 'pictures'; title: string; by: string; items: Picture[]; notes?: readonly unknown[]; private?: boolean }
  | { kind: 'readPage' | 'readPictures'; bytes: Uint8Array }
  | { kind: 'readBoard'; bytes: Uint8Array; title: string }

type Answer<T extends ArchiveJob> = T extends { kind: 'readBoard' }
  ? Unpacked
  : T extends { kind: 'readPage' }
  ? string
  : T extends { kind: 'readPictures' }
    ? ReturnType<typeof unpackPictures>
    : ReturnType<typeof packPage>

// Use the built entry on the desktop and box. In Vitest, Node loads the same worker from source.
export function archiveJob<T extends ArchiveJob>(job: T): Promise<Answer<T>> {
  // A board's read has its own lane, so an open never waits behind a big page being packed.
  return withFileLocks(
    [job.kind === 'readBoard' ? 'resources:board-worker' : 'resources:archive-worker'],
    () =>
      new Promise<Answer<T>>((resolve, reject) => {
        const path = process.env.VITEST ? join(__dirname, 'resourceWorker.ts') : outFile('main', 'resourceWorker.js')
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
