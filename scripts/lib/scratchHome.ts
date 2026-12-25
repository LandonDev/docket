/** Import this first in a proof that runs the server in its own process: from here on the run's HOME is an empty
 *  folder of its own, so no read of a home finds the person's, and proofEnv's keys are gone. It holds a
 *  git identity only: a Mac makes one up where none is set, Linux refuses the commit. Removed when the process ends. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { proofEnv } from './proofEnv'

export const scratchHome = realpathSync(mkdtempSync(join(tmpdir(), 'tc-proof-home-')))
writeFileSync(join(scratchHome, '.gitconfig'), '[user]\n\tname = Proof\n\temail = proof@example.com\n')
process.env.HOME = scratchHome
process.env.USERPROFILE = scratchHome
const kept = proofEnv()
for (const key of Object.keys(process.env)) if (!(key in kept)) delete process.env[key]
process.once('exit', () => rmSync(scratchHome, { recursive: true, force: true }))
