import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { read, root, runMode } from './data.mjs'

// Each launch uses a new caller-held marker. Keep only its digest on disk in
// the run. Do not pass the marker to the rebuild, namespace or app processes.
export function claim(name) {
  const marker = process.env.OD_PROOF_OWNER
  if (!/^[0-9a-f]{32}$/.test(marker)) throw Error('Set a fresh OD_PROOF_OWNER for this run')
  delete process.env.OD_PROOF_OWNER
  return createHash('sha256')
    .update(name + '/' + marker)
    .digest('hex')
}

export function ownedRun(name) {
  const mode = runMode(name)
  const dir = root + '/' + name
  if (realpathSync(dir) !== dir) throw Error('Unexpected run path')
  const run = read(dir + '/run.json')
  if (run.name !== name || run.mode !== mode || run.ownerHash !== claim(name))
    throw Error('Wrong proof owner or run')
  return run
}
