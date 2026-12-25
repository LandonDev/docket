import { parentPort, workerData } from 'node:worker_threads'
import { nameThread } from '../threadName'
import { serveMemoryWalk } from './memoryWalk'

/**
 * Entry of the memory walk's worker thread (out/main/memoryWalkWorker.js, a main entry beside index.js;
 * memoryWalk.ts `workerWalker` starts it): memory sync's walk of this host's memory files, their reads and digests
 * and the first read of state.json run here, never on the host's loop.
 */
if (!parentPort) throw new Error('the memory walk runs only as a worker thread')
nameThread('memory-walk')
serveMemoryWalk(parentPort, (workerData as { cachePath: string }).cachePath)
