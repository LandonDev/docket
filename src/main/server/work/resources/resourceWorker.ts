import { parentPort } from 'node:worker_threads'
import { nameThread } from '../../threadName.ts'
import { unpackBoard } from './boardFile.ts'
import { packPage, packPictures, unpackPage } from './pageFile.ts'
import { zipRun } from './runFile.ts'
import { inflateEntry, packSet, parseSet } from './setFile.ts'
import type { ArchiveJob } from './archiveJobs'

nameThread('resource-job')
// One job at a time (archiveJobs.ts). Never accept a path or a module name from the sender.
parentPort!.on('message', (job: ArchiveJob) => {
  try {
    switch (job.kind) {
      case 'page': {
        const result = packPage(job.title, job.html, job.parts)
        parentPort!.postMessage({ result }, [result.bytes.buffer as ArrayBuffer])
        break
      }
      case 'pictures': {
        const result = packPictures(job.title, job.by, job.items, job.notes, job.private)
        parentPort!.postMessage({ result }, [result.bytes.buffer as ArrayBuffer])
        break
      }
      case 'readPage':
        parentPort!.postMessage({ result: unpackPage(job.bytes) })
        break
      case 'readBoard':
        parentPort!.postMessage({ result: unpackBoard(job.bytes, job.title) })
        break
      case 'readSet':
        parentPort!.postMessage({ result: parseSet(inflateEntry(job.raw, job.method, job.size)) })
        break
      case 'packSet': {
        const result = packSet(job.doc, job.entries)
        parentPort!.postMessage({ result }, [result.bytes.buffer as ArrayBuffer])
        break
      }
      case 'run': {
        const result = zipRun(job.files)
        parentPort!.postMessage({ result }, [result.buffer as ArrayBuffer])
        break
      }
    }
  } catch {
    parentPort!.postMessage({ error: true })
  }
})
