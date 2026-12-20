import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEPLOY_REF } from '@shared/contract-host'
import { DeployTrigger, enforcesCommit } from './hostJobs'

/** The root side (scripts/box/deploy-runner.sh) against a scratch trigger directory and a fake box-update. */
const RUNNER = resolve(__dirname, '../../../scripts/box/deploy-runner.sh')

let root: string
let dir: string
let fakeUpdate: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-runner-'))
  dir = join(root, 'deploy')
  mkdirSync(dir)
  fakeUpdate = join(root, 'box-update')
  writeFileSync(fakeUpdate, '#!/bin/sh\necho "building $1"\necho "ERROR: simulated" >&2\nexit "${FAKE_EXIT:-0}"\n')
  chmodSync(fakeUpdate, 0o755)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const run = (env: Record<string, string> = {}) =>
  execFileSync('bash', [RUNNER], { env: { ...process.env, TEMP_CODE_DEPLOY_DIR: dir, TEMP_CODE_BOX_UPDATE: fakeUpdate, ...env }, encoding: 'utf8' })
const read = (name: string) => readFileSync(join(dir, name), 'utf8')

describe('deploy-runner.sh', () => {
  it('does nothing without a request', () => {
    run()
    expect(existsSync(join(dir, 'log'))).toBe(false)
  })
  it('runs box-update with the ref, its output in the log, and writes exit last', () => {
    writeFileSync(join(dir, 'request'), 'master\n')
    run()
    expect(existsSync(join(dir, 'request'))).toBe(false)
    expect(read('ref')).toBe('master\n')
    expect(read('log')).toContain('building master\n')
    expect(read('log')).toContain('ERROR: simulated\n')
    expect(read('log')).toContain('== box-update exited 0')
    expect(read('exit')).toBe('0\n')
    writeFileSync(join(dir, 'request'), 'v1.0.273\n')
    run({ FAKE_EXIT: '3' })
    expect(read('ref')).toBe('v1.0.273\n')
    expect(read('log')).not.toContain('building master')
    expect(read('log')).toContain('building v1.0.273')
    expect(read('exit')).toBe('3\n')
  })
  it('his now (host.deploy {now: true}) reaches box-update as BOX_DRAIN=0, once; a plain deploy drains', async () => {
    writeFileSync(fakeUpdate, '#!/bin/sh\necho "drain=$BOX_DRAIN"\n')
    const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5 })
    await trigger.deploy('v1.0.273', 'urgent', undefined, undefined, true)
    expect(read('now')).toBe('1\n')
    expect(trigger.log.snapshot().text).toContain('== now: the restart does not wait for running work')
    run()
    expect(read('log')).toContain('== box-update v1.0.273, now (')
    expect(read('log')).toContain('drain=0\n')
    expect(existsSync(join(dir, 'now'))).toBe(false)
    await new Promise((r) => setTimeout(r, 20))
    await trigger.deploy('v1.0.274', 'plain')
    expect(existsSync(join(dir, 'now'))).toBe(false)
    run()
    expect(read('log')).toContain('drain=1\n')
    trigger.dispose()
  })
  it('refuses any other ref without running box-update, with the same rule the app checks', () => {
    for (const bad of ['main', 'v1.0', 'v2.0.1', 'master; rm -rf /', '../x', 'release-3', 'master\nextra']) {
      writeFileSync(join(dir, 'request'), `${bad}\n`)
      run()
      expect(read('exit')).toBe('2\n')
      expect(read('log')).toContain('refused ref')
      expect(read('log')).not.toContain('building')
      expect(DEPLOY_REF.test(bad.split('\n')[0])).toBe(bad.split('\n')[0] === 'master')
    }
  })

  // R2-S3: a batch's deploy names the commit it released; a branch that moved between the request and the fetch builds nothing.
  describe('a deploy that names its commit', () => {
    const LIB = resolve(__dirname, '../../../scripts/box/box-update-lib.sh')
    /** the helpers as this tree has them (stage 85 and 87 install these) */
    const REPO_HELPERS = { runner: RUNNER, update: resolve(__dirname, '../../../scripts/box/box-update.sh'), lib: LIB }

    it("a box whose installed helpers predate the commit check deploys a bound request unbound, and says which part is old (R3-S2, by R1's ruling)", async () => {
      expect(enforcesCommit(REPO_HELPERS)).toBeNull()
      const old = join(root, 'old-runner')
      writeFileSync(old, '#!/usr/bin/env bash\n"$box_update" "$ref"\n')
      const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: { ...REPO_HELPERS, runner: old } })
      const answer = await trigger.deploy('master', 'the-batch', 'a'.repeat(40))
      // Deployed as the branch is when fetched, as an unbound deploy was before: no `want`, and the answer names the old part.
      expect(answer.unbound).toBe(`the installed deploy runner (${old})`)
      expect(read('request')).toBe('master\n')
      expect(existsSync(join(dir, 'want'))).toBe(false)
      expect(trigger.status().unbound).toBeUndefined()
      trigger.dispose()
      // An old box-update behind a current runner: the same.
      const oldUpdate = join(root, 'old-box-update')
      writeFileSync(oldUpdate, '#!/usr/bin/env bash\necho building "$1"\n')
      expect(enforcesCommit({ ...REPO_HELPERS, update: oldUpdate })).toBe(`the installed box-update (${oldUpdate})`)
    })
    const genv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { env: genv, encoding: 'utf8' }).trim()
    /** origin, a clone that lands on it, and a stand-in box-update: box-update's fetch of the ref, then its check */
    const box = () => {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      git(root, 'init', '-q', '--bare', '-b', 'master', origin)
      git(root, 'clone', '-q', origin, work)
      git(work, 'checkout', '-q', '-b', 'master')
      const land = (name: string): string => {
        writeFileSync(join(work, name), `${name}\n`)
        git(work, 'add', '.')
        git(work, 'commit', '-q', '-m', name)
        git(work, 'push', '-q', 'origin', 'master')
        return git(work, 'rev-parse', 'HEAD')
      }
      const candidate = join(root, 'candidate')
      git(root, 'init', '-q', candidate)
      writeFileSync(
        fakeUpdate,
        `#!/usr/bin/env bash\nset -e\nsource '${LIB}'\ngit -C '${candidate}' fetch --quiet '${origin}' "$1"\nsha=$(git -C '${candidate}' rev-parse 'FETCH_HEAD^{commit}')\necho "SOURCE: clone of $1 at $sha"\nexpect_commit "$1" "$sha" || exit 1\necho "BUILD: $1 $sha"\n`
      )
      return { land }
    }

    it('a landing pushed after the request and before the fetch: nothing is built, and the log says which commit it was', async () => {
      const { land } = box()
      const released = land('a')
      const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: REPO_HELPERS })
      await trigger.deploy('master', 'the-batch', released)
      expect(read('want')).toBe(`${released}\n`)
      // B lands and pushes before the runner fetches master.
      const later = land('b')
      run({ PATH: process.env.PATH ?? '' })
      expect(existsSync(join(dir, 'want'))).toBe(false)
      expect(read('log')).toContain(`== box-update master at ${released}`)
      expect(read('log')).toContain(`ERROR: master is at ${later}, not ${released}, the commit that was released; nothing was deployed`)
      expect(read('log')).not.toContain('BUILD:')
      expect(read('exit')).toBe('1\n')
      expect(trigger.status()).toMatchObject({ phase: 'done', exit: 1, id: 'the-batch' })
      // A deploy of master by hand names no commit: master as it stands is built.
      await trigger.deploy('master', 'by-hand')
      expect(existsSync(join(dir, 'want'))).toBe(false)
      run()
      expect(read('log')).toContain(`BUILD: master ${later}`)
      expect(read('exit')).toBe('0\n')
    })

    it("the commit box-update built is a fact of the run, read from the whole log: past a long build's tail, and by a trigger made after a restart (R4-S4)", async () => {
      const sha = 'e'.repeat(40)
      writeFileSync(fakeUpdate, `#!/usr/bin/env bash\necho "SOURCE: clone of $1 at ${sha}"\nfor i in $(seq 1 400); do echo "build line $i"; done\n`)
      const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: REPO_HELPERS })
      await trigger.deploy('master', 'the-batch', sha)
      run()
      expect(trigger.status()).toMatchObject({ phase: 'done', exit: 0, id: 'the-batch', built: sha })
      trigger.dispose()
      // The host restarted: a new trigger over the same files knows it too.
      const after = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: REPO_HELPERS })
      expect(after.status()).toMatchObject({ phase: 'done', exit: 0, id: 'the-batch', built: sha })
      after.dispose()
    })

    it('the released commit still at the ref builds; a want that is no commit id is refused before box-update runs', async () => {
      const { land } = box()
      const released = land('a')
      const trigger = new DeployTrigger({ dir, version: '1.0.270', pollMs: 5, helpers: REPO_HELPERS })
      await trigger.deploy('master', 'the-batch', released)
      run()
      expect(read('log')).toContain(`BUILD: master ${released}`)
      expect(read('exit')).toBe('0\n')
      writeFileSync(join(dir, 'want'), 'master; rm -rf /\n')
      writeFileSync(join(dir, 'request'), 'master\n')
      run()
      expect(read('exit')).toBe('2\n')
      expect(read('log')).toContain('refused commit')
      expect(read('log')).not.toContain('SOURCE:')
    })
  })
})
