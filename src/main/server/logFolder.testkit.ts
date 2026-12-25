import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A temp folder for a test whose tasks write logs. On Linux a run's own temp folder is in /dev/shm
 * (scripts/lib/testRunFolder.ts), and the host takes nothing under /dev for a log (waitEnd.ts, portLog.ts).
 */
export const logFolder = (name: string): Promise<string> => mkdtemp(join(process.platform === 'linux' ? '/tmp' : tmpdir(), name))
