import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './data.mjs'

function git(...args) {
  return execFileSync('/usr/bin/git', ['--no-optional-locks', '-C', import.meta.dirname, ...args])
}

export function revision() {
  const commit = git('rev-parse', 'HEAD').toString().trim()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid proof revision')
  git('diff', '--quiet', commit, '--', '.')
  return commit
}

export function helperPath(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid proof revision')
  return root + '/box-copy/' + commit + '/proof'
}

export function pinHelper(dir) {
  const commit = revision()
  const target = join(dir, commit)
  mkdirSync(target, { mode: 0o700 })
  for (const file of ['proof', 'data.mjs', 'mac-key.mjs']) {
    writeFileSync(join(target, file), git('show', commit + ':scripts/one-docket-proof/' + file), {
      mode: file === 'proof' ? 0o500 : 0o400,
      flag: 'wx'
    })
  }
  return commit
}
