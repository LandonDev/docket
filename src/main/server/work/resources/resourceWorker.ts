import { parentPort, workerData } from 'node:worker_threads'
import { packPage, packPictures, shareEntries, unpackPage } from './pageFile.ts'
import type { ArchiveJob } from './archiveJobs'

// One job. Never accept a path or a module name from the sender.
const job: ArchiveJob = workerData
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
    case 'share':
      parentPort!.postMessage({ result: shareEntries(job.bytes, job.of, job.max) })
      break
  }
} catch {
  parentPort!.postMessage({ error: true })
}
