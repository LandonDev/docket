import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  openSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { userInfo } from 'node:os'
import { state } from './mac-wall.mjs'

export function rootsForSweep(rows, home) {
  const roots = new Set([join(home, 'IdeaProjects/temp-code')])
  for (const row of rows) {
    const path = row.path?.replace(/^~\//, home + '/')
    if (!path || !path.startsWith('/')) continue
    const root = resolve(path)
    if (root.startsWith(home + '/') || /^\/Volumes\/[^/]+\//.test(root)) roots.add(root)
  }
  return [...roots]
}

export function originalRoots(db) {
  const rows = db
    .prepare('SELECT path FROM workspaces UNION SELECT cwd AS path FROM projects')
    .all()
  return rootsForSweep(rows, userInfo().homedir)
}

// A change may be the owner's own work. Report it without attributing it
// to the proof, and never print personal paths to the controller.
export function sweep(run) {
  const reference = join(state, 'sweep.start')
  const output = join(state, 'newer.paths')
  if (!run.roots || existsSync(output)) return
  writeFileSync(reference, '', { flag: 'wx', mode: 0o600 })
  const started = new Date(run.started)
  utimesSync(reference, started, started)
  const fd = openSync(output, 'wx', 0o600)
  let skipped = 0
  try {
    for (const root of run.roots) {
      if (!existsSync(root) || realpathSync(root) !== root || !statSync(root).isDirectory()) {
        skipped++
        continue
      }
      const child = spawnSync('/usr/bin/find', ['-x', root, '-newer', reference, '-print0'], {
        stdio: ['ignore', fd, 'ignore'],
        timeout: 30000
      })
      if (child.status !== 0) skipped++
    }
  } finally {
    closeSync(fd)
  }
  const hits = statSync(output).size > 0
  writeFileSync(join(state, 'sweep.json'), JSON.stringify({ hits, skipped }), {
    flag: 'wx',
    mode: 0o600
  })
  if (hits || skipped)
    console.error(
      'File sweep has changes or incomplete roots. Ask the owner. See private sweep.json and newer.paths.'
    )
}
