import { execFileSync } from 'node:child_process'

function git(...args) {
  return execFileSync('/usr/bin/git', ['--no-optional-locks', '-C', import.meta.dirname, ...args])
}

export function revision() {
  const commit = git('rev-parse', 'HEAD').toString().trim()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid proof revision')
  git('diff', '--quiet', commit, '--', '.')
  return commit
}
