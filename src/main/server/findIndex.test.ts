import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unwrapBashCommand } from '@shared/bashMarks'
import { plainCommand } from '@shared/runWords'
import { ago, readFind } from '../../../scripts/find-index.mjs'
import { findEnv, findPrelude } from './findIndex'
import { wrapBashCommand } from './processGuard'

const SCRIPT = resolve('scripts/find-index.sh')
const linux = process.platform === 'linux' && existsSync('/usr/bin/find')
const root = process.getuid?.() === 0

describe('which finds the index may answer', () => {
  const terms = (line: string): string[] | null => (readFind(line.split(' '))?.terms ?? null)?.map((t: { pattern: string }) => t.pattern) ?? null

  it('reads a by-name find, whatever tests follow it', () => {
    expect(terms('/ -name a.jar')).toEqual(['a.jar'])
    expect(terms('/ /srv -xdev -maxdepth 4 -type f -iname a* -not -path */x/* -print')).toEqual(['a*'])
    expect(terms('/ ( -name a -o -name b ) -type d')).toEqual(['a', 'b'])
    expect(terms('/ -path */lib/* -name a')).toEqual(['a'])
    expect(readFind(['/', '-mindepth', '1', '-maxdepth', '3', '-name', 'a'])).toMatchObject({ min: 1, max: 3, expr: ['-true', '-true', '-name', 'a'] })
  })

  it('leaves alone one that can match by no name, acts, prunes, follows links or asks about time', () => {
    for (const line of ['/ -type f', '/ -name a -o -type d', '/ -not -name a', '/ -name a -delete', '/ -name a -exec rm {} ;', '/ -path /proc -prune -o -name a -print', '-L / -name a', '/ -name a -mmin -5', '/ -name a -newer /etc/hosts', '/ -name a -printf %P', '/ -name', '/ ( -name a', '-name a'])
      expect(readFind(line.split(' ')), line).toBeNull()
  })

  it('says an age in few words', () => {
    expect([ago(1), ago(12 * 60_000), ago(3 * 3600_000)]).toEqual(['1 min', '12 min', '3 h'])
  })
})

describe('the prelude', () => {
  const index = resolve('package.json')

  it('goes ahead of a by-name find alone, on a Linux host with the index, and never shows', () => {
    const command = 'cd x && find / \\\n  -name "a b.jar" 2>/dev/null | head'
    const prelude = findPrelude(command, index, 'linux')
    expect(prelude).toBe(`. '${SCRIPT}'; `)
    expect(unwrapBashCommand(wrapBashCommand(prelude + command, 'c', 't', 'i'))).toBe(command)
    // What every reader of a running command reads (waits, labels, the book): the model's own words.
    expect(plainCommand(wrapBashCommand(prelude + command, 'c', 't', 'i'))).toBe(command)
    expect(findPrelude('find . -type f', index, 'linux')).toBe('')
    expect(findPrelude(command, '/no/such/index', 'linux')).toBe('')
    for (const other of ['darwin', 'win32'] as const) expect(findPrelude(command, index, other)).toBe('')
  })

  it('reaches Codex by BASH_ENV, and leaves his own', () => {
    expect(findEnv({}, index, 'linux')).toEqual({ BASH_ENV: SCRIPT })
    expect(findEnv({ BASH_ENV: '/his' }, index, 'linux')).toEqual({})
    expect(findEnv({}, index, 'darwin')).toEqual({})
  })
})

/**
 * The whole path in a real bash with the real find, on a small tree. Two programs are stand-ins on PATH: `plocate`
 * over a list of paths (a CI host has none), and the shell's own `find` function, which says it was asked.
 */
describe.runIf(linux)('find in an agent’s shell', () => {
  let dir: string
  let home: string

  const make = (path: string, text = ''): string => {
    const file = join(home, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    return file
  }
  /** Takes the index of the tree as it stands. */
  const index = (ageMs = 12 * 60_000): void => {
    const all = spawnSync('/usr/bin/find', [home], { encoding: 'utf8' }).stdout
    writeFileSync(join(dir, 'index'), all)
    const at = new Date(Date.now() - ageMs)
    utimesSync(join(dir, 'index'), at, at)
  }
  const run = (command: string, cwd = home): { out: string[]; err: string; walked: boolean } => {
    const own = `find() { echo walked >>'${dir}/walks'; command find "$@"; }; `
    rmSync(join(dir, 'walks'), { force: true })
    // To a file, as Claude Code's own shell has it; node's own pipes are sockets, which open no second time.
    const err = openSync(join(dir, 'err'), 'w')
    const r = spawnSync('bash', ['-c', `${own}. '${SCRIPT}'; ${command}`], {
      cwd,
      stdio: ['ignore', 'pipe', err],
      encoding: 'utf8',
      env: { ...process.env, HOME: home, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, DOCKET_FILE_INDEX: join(dir, 'index'), DOCKET_FILE_LOOK_MS: '20000' }
    })
    closeSync(err)
    return { out: r.stdout.split('\n').filter(Boolean).sort(), err: readFileSync(join(dir, 'err'), 'utf8'), walked: existsSync(join(dir, 'walks')) }
  }

  beforeEach(() => {
    // Not /tmp, which the wrapper never answers for, and not in this checkout, where a find is the shell's own.
    dir = realpathSync(mkdtempSync('/var/tmp/find-index-'))
    home = join(dir, 'home')
    mkdirSync(join(dir, 'bin'))
    writeFileSync(
      join(dir, 'bin', 'plocate'),
      // plocate's own rule for two patterns with a wildcard: the whole path meets both.
      `#!/usr/bin/env bash
while [[ $1 != -- ]]; do case $1 in -d) db=$2; shift ;; -l) shift ;; -i) shopt -s nocasematch ;; esac; shift; done
while IFS= read -r p; do [[ $p == $2 && $p == $3 ]] && printf '%s\\0' "$p"; done <"$db"; true`
    )
    chmodSync(join(dir, 'bin', 'plocate'), 0o755)
    make('one/src/App.java', 'x')
    make('two/src/App.java')
    make('two/node_modules/pkg/index.js')
  })
  afterEach(() => {
    chmodSync(home, 0o755)
    rmSync(dir, { recursive: true, force: true })
  })

  it('is answered from the index, by the caller’s own expression, printed as find prints it', () => {
    index()
    const a = run('find ~ -name App.java 2>/dev/null')
    expect(a).toMatchObject({ out: [join(home, 'one/src/App.java'), join(home, 'two/src/App.java')], walked: false })
    expect(a.err).toBe('find: answered from a file index 12 min old. Newer files, /tmp and .git folders are not in it: `command find` reads the disk.\n')
    expect(run('find ./ -type f -iname "app.JAVA" -size +0 | cat').out).toEqual(['./one/src/App.java'])
    expect(run('find ~ -maxdepth 2 -name src -printf "%f\\n"').out).toEqual(['src', 'src'])
    expect(run('X=$(find ~ -name pkg); echo "<$X>"').out).toEqual([`<${join(home, 'two/node_modules/pkg')}>`])
  })

  it('never says "not found" from the index: a file made since is found by the walk', () => {
    index()
    const late = make('one/Late.java')
    expect(run('find ~ -name Late.java')).toMatchObject({ out: [late], err: '', walked: true })
    // Named in the index, but no path there passes the other tests.
    expect(run('find ~ -name App.java -type d')).toMatchObject({ out: [], walked: true })
  })

  it('finds a newer copy in the caller’s own checkout beside the older ones, and drops what is gone', () => {
    mkdirSync(join(home, 'one/.git'))
    index()
    const late = make('one/target/App.java')
    rmSync(join(home, 'two/src/App.java'))
    const a = run('find ~ -name App.java', join(home, 'one/src'))
    expect(a).toMatchObject({ out: [join(home, 'one/src/App.java'), late], walked: false })
    expect(a.err).toContain('12 min old and a look in this checkout')
  })

  it('asks no index that is a day old, or none', () => {
    index(25 * 3600_000)
    expect(run('find ~ -name App.java').walked).toBe(true)
    rmSync(join(dir, 'index'))
    expect(run('find ~ -name App.java')).toMatchObject({ walked: true, err: '' })
  })

  it('keeps the last whole index and its age when a refresh dies at the file limit, and walks for what it lacks', () => {
    index()
    const before = statSync(join(dir, 'index')).mtimeMs
    const late = make('one/Late.java')
    // updatedb writes beside the index and renames at the end; at the limit it says so and leaves.
    writeFileSync(join(dir, 'bin', 'updatedb.plocate'), '#!/bin/sh\necho "$4/walk: Too many open files" >&2; exit 1')
    chmodSync(join(dir, 'bin', 'updatedb.plocate'), 0o755)
    const r = spawnSync('bash', [resolve('scripts/box/file-index.sh'), home, join(dir, 'index')], { env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(statSync(join(dir, 'index')).mtimeMs).toBe(before)
    expect(readdirSync(dir).filter((n) => n.startsWith('index.'))).toEqual([])
    expect(run('find ~ -name App.java').err).toContain('12 min old')
    expect(run('find ~ -name Late.java')).toMatchObject({ out: [late], walked: true })
    // The first refresh of all died: no index, so every find walks.
    rmSync(join(dir, 'index'))
    expect(run('find ~ -name Late.java')).toMatchObject({ out: [late], walked: true })
  })

  it('leaves a find in a checkout, in /tmp or with no name to the shell’s own', () => {
    index()
    mkdirSync(join(home, 'one/.git'))
    expect(run('find . -name App.java', join(home, 'one')).walked).toBe(true)
    expect(run('find /tmp -maxdepth 0 -name tmp').walked).toBe(true)
    expect(run('find ~ -type d').walked).toBe(true)
    // The index holds no .git folder.
    for (const name of ['.git', '.*', '.gi[st]']) expect(run(`find ~ -name '${name}'`).walked, name).toBe(true)
    expect(run('find ~ -path "*/one/.git"').walked).toBe(true)
  })

  it('goes through no link find would not follow', () => {
    index()
    symlinkSync(home, join(dir, 'link'))
    expect(run(`HOME='${dir}/link'; find '${dir}/link' -name App.java`)).toMatchObject({ out: [], walked: true })
    expect(run(`HOME='${dir}/link'; find '${dir}/link/' -name index.js`)).toMatchObject({ out: [join(dir, 'link/two/node_modules/pkg/index.js')], walked: false })
  })

  it.skipIf(root)('tells no path the caller could not list, though the index holds it', () => {
    make('shut/deep/App.java')
    index()
    // Passable but not listable: a stat of the full path works, and the path itself is still a secret.
    chmodSync(join(home, 'shut'), 0o311)
    try {
      const a = run('find ~ -name App.java')
      expect(a.walked).toBe(false)
      expect(a.out.join() + a.err).not.toContain('shut')
      expect(run('find ~ -path "*/deep/*" -name App.java').out).toEqual([])
    } finally {
      chmodSync(join(home, 'shut'), 0o755)
    }
  })
})
