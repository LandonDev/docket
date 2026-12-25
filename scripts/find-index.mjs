#!/usr/bin/env node
/**
 * `find-index.mjs <shell pid> <its stderr> <find's own arguments>`: a by-name find from a wide folder, answered from the host's
 * file-name index (plocate) in place of a walk of the disk. scripts/find-index.sh calls it; docs/box.md "Finding a
 * file by name".
 *
 * The index only proposes. plocate gives every path that could match, a live look in the caller's own checkout adds
 * what was made there since, and the real find then runs the caller's whole expression on each of those paths
 * (`-maxdepth 0`), so -type, -path, -size and the rest mean what they always mean.
 *
 * It never says "not found": with no match under a wide root it exits 99 with nothing printed, and the caller runs
 * the find as written. With a match it says how old the index is on the shell's own stderr, since a copy made
 * elsewhere after the index is missing from the answer, and so is one in the places file-index.sh leaves out. Exit 99 is also its word for any expression it does not read
 * (-prune, -exec, -delete, -L, a test on time), for no index or an old one, and for too many matches.
 *
 * It runs as the caller, in the caller's own sandbox, with no more rights: every folder above a path, up to the
 * root, is opened first, and a path under one the caller could not list is dropped in silence, as is one it cannot stat.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, opendirSync, readdirSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NOT_MINE = 99
export const DEFAULT_INDEX = '/var/cache/docket-files/files.db'
/** An index older than this (its timer stopped) is not asked. */
const MAX_AGE_MS = 24 * 3600_000
/** More paths than this and the walk is as good: such a name is everywhere, so `| head` ends it at once. */
const MAX_PATHS = 20_000
const LOOK_MS = Number(process.env.DOCKET_FILE_LOOK_MS) || 500
const FIND = '/usr/bin/find'

const NAMED = { '-name': false, '-iname': true, '-path': false, '-ipath': true, '-wholename': false, '-iwholename': true }
/** Tests with one argument that hold for a path whatever folder the search began in. */
const TESTS1 = new Set(['-type', '-size', '-perm', '-user', '-group', '-regex', '-iregex'])
const TESTS0 = new Set(['-true', '-empty', '-executable', '-readable', '-writable', '-print', '-print0', '-ls', '-quit'])

/**
 * find's arguments → its roots, its depths, the expression to run on each candidate, and `terms`: names of which every
 * match must meet one. Null for anything else.
 */
export function readFind(args) {
  let i = 0
  const roots = []
  while (i < args.length && !/^[-(!]/.test(args[i])) roots.push(args[i++])
  if (!roots.length) return null
  const out = { roots, min: 0, max: Infinity, sameDisk: false, expr: [], terms: null }
  const depths = {}
  const next = () => {
    if (i >= args.length) throw NOT_MINE
    return args[i++]
  }
  const either = (a, b) => (a && b ? [...a, ...b] : null)
  // Each reader answers the terms its part needs one of, or null when it can match a path by no name.
  const list = () => {
    let terms = both()
    while (args[i] === '-o' || args[i] === '-or') {
      out.expr.push(args[i++])
      terms = either(terms, both())
    }
    return terms
  }
  const both = () => {
    let terms = one()
    while (i < args.length && args[i] !== '-o' && args[i] !== '-or' && args[i] !== ')') {
      if (args[i] === '-a' || args[i] === '-and') out.expr.push(args[i++])
      // Either side alone covers an AND: a name before a path, since a path's pattern is the looser of the two.
      const more = one()
      if (!terms || (more && terms.some((t) => t.path) && !more.some((t) => t.path))) terms = more ?? terms
    }
    return terms
  }
  const one = () => {
    const a = next()
    if (a === '!' || a === '-not') {
      out.expr.push(a)
      one()
      return null
    }
    if (a === '(') {
      out.expr.push(a)
      const terms = list()
      if (next() !== ')') throw NOT_MINE
      out.expr.push(')')
      return terms
    }
    if (a in NAMED) {
      const pattern = next()
      out.expr.push(a, pattern)
      return [{ pattern, anyCase: NAMED[a], path: !a.endsWith('-name') && !a.endsWith('-iname') }]
    }
    if (a === '-maxdepth' || a === '-mindepth') {
      const n = next()
      if (!/^\d+$/.test(n) || (a in depths && depths[a] !== n)) throw NOT_MINE
      depths[a] = n
      out[a === '-maxdepth' ? 'max' : 'min'] = Number(n)
      out.expr.push('-true')
      return null
    }
    if (a === '-xdev' || a === '-mount') {
      out.sameDisk = true
      out.expr.push('-true')
      return null
    }
    if (a === '-printf') {
      const format = next()
      // %P, %H and %d are about the root the search began in, which a candidate no longer has.
      if (/%[^a-zA-Z%]*[PHd]/.test(format)) throw NOT_MINE
      out.expr.push(a, format)
      return null
    }
    if (TESTS1.has(a)) {
      out.expr.push(a, next())
      return null
    }
    if (TESTS0.has(a)) {
      out.expr.push(a)
      return null
    }
    throw NOT_MINE
  }
  try {
    out.terms = list()
  } catch (err) {
    if (err === NOT_MINE) return null
    throw err
  }
  return i === args.length && out.terms ? out : null
}

/** Whether a name pattern can mean `.git`, whose folders the index leaves out by name; a pattern not read here can. */
function meansGit({ pattern, path }) {
  if (path) return pattern.includes('.git')
  try {
    return new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`, 'i').test('.git')
  } catch {
    return true
  }
}

const literal = (path) => path.replace(/[*?[\]\\]/g, '\\$&')
const lstat = (path) => lstatSync(path, { throwIfNoEntry: false })

/** NUL-separated paths off a command, null when it failed or had too many. */
function paths(command, args, ok) {
  const r = spawnSync(command, args, { encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 64 << 20 })
  if (r.error || !ok(r.status)) return null
  const all = r.stdout.toString('utf8').split('\0')
  all.pop()
  return all.length > MAX_PATHS ? null : all
}

/** The checkout this folder is in, null outside one. */
function checkoutOf(cwd) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(resolve(dir, '.git'))) return dir
    if (dir === dirname(dir)) return null
  }
}

/** Whether the caller could walk to this folder from `top`: it opens it and each one between. */
function listable(dir, top, seen) {
  if (seen.has(dir)) return seen.get(dir)
  let ok = dir === top || listable(dirname(dir), top, seen)
  if (ok) {
    try {
      opendirSync(dir).closeSync()
    } catch {
      ok = false
    }
  }
  seen.set(dir, ok)
  return ok
}

/** The answer under one root as find would print it; null when the index cannot give one. */
function answer(find, root, live, index) {
  const abs = resolve(root)
  const top = lstat(root)
  // find does not follow a link it is given; the walk ends at once.
  if (!top?.isDirectory()) return null
  // The index holds real paths: a root reached through a link is asked by its real path and printed as written.
  const real = realpathSync(abs)
  const under = real === '/' ? '/' : `${real}/`
  const shown = root.endsWith('/') ? root : `${root}/`
  const found = new Set()
  for (const term of find.terms) {
    // A path pattern is about the text find prints: the index's own only where the two are the same.
    if (term.path && shown !== under) return null
    const wanted = term.path ? term.pattern : `*/${term.pattern}`
    const got = paths('plocate', ['-d', index, '-0', '-l', String(MAX_PATHS + 1), ...(term.anyCase ? ['-i'] : []), '--', `${literal(under)}*`, wanted], (code) => code === 0 || code === 1)
    if (!got) return null
    for (const path of got) found.add(path)
  }
  if (live && `${live.dir}/`.startsWith(under)) for (const path of live.paths) found.add(path)
  found.delete(real)
  const seen = new Map()
  const list = find.min === 0 ? [root] : []
  for (const path of found) {
    const rest = path.slice(under.length)
    if (!path.startsWith(under) || !rest) continue
    const depth = rest.split('/').length
    if (depth < find.min || depth > find.max) continue
    const stat = listable(dirname(path), real, seen) && lstat(path)
    if (stat && (!find.sameDisk || stat.dev === top.dev)) list.push(shown + rest)
  }
  const r = spawnSync(FIND, ['-files0-from', '-', '-maxdepth', '0', ...find.expr], { input: list.join('\0'), stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 256 << 20 })
  return !r.error && r.stdout.length ? r.stdout : null
}

/**
 * What this checkout holds now: work in progress is newer than any index. Half a second at most, since a checkout can
 * hold others; `whole` says whether it got through. node_modules is an install's, and the index has it.
 */
function lookIn(dir, terms) {
  if (!dir) return null
  const named = terms.flatMap((t, n) => [...(n ? ['-o'] : []), `-${t.anyCase ? 'i' : ''}${t.path ? 'path' : 'name'}`, t.pattern])
  const args = [dir, '(', '-name', 'node_modules', '-o', '-name', '.git', ')', '-prune', '-o', '(', ...named, ')', '-print0']
  const r = spawnSync(FIND, args, { encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'], timeout: LOOK_MS, maxBuffer: 64 << 20 })
  const paths = (r.stdout ?? Buffer.alloc(0)).toString('utf8').split('\0')
  // The last is empty, or cut short.
  paths.pop()
  return { dir, paths, whole: !r.error }
}

/** How long ago, in the fewest words. */
export const ago = (ms) => (ms < 90 * 60_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${Math.round(ms / 3600_000)} h`)

/** Writes whole, waiting on a full pipe; a reader that has gone (`| head`) ends it quietly. */
function print(bytes) {
  try {
    writeFileSync(1, bytes)
  } catch (err) {
    if (err.code !== 'EPIPE') throw err
  }
}

/**
 * One line on the stderr the shell began with. While a function runs under `2>/dev/null` bash keeps the real one on
 * another descriptor, so it is found by what it is (`pipe:[…]`, a file), not by its number.
 */
function tell(shell, stderr, line) {
  try {
    const fds = `/proc/${shell}/fd`
    const fd = stderr !== '/dev/null' && readdirSync(fds).find((n) => readlinkSync(`${fds}/${n}`) === stderr)
    if (fd) writeFileSync(`${fds}/${fd}`, line, { flag: 'a' })
  } catch {
    // A socket opens no second time: this find's own stderr, then.
    try {
      writeFileSync(2, line)
    } catch {
      // Closed: the answer stands.
    }
  }
}

function main([shell, stderr, ...args]) {
  const index = process.env.DOCKET_FILE_INDEX || DEFAULT_INDEX
  const find = readFind(args)
  if (!find || find.terms.some(meansGit)) return NOT_MINE
  const age = Date.now() - (statSync(index, { throwIfNoEntry: false })?.mtimeMs ?? 0)
  if (age > MAX_AGE_MS) return NOT_MINE
  const live = lookIn(checkoutOf(realpathSync(process.cwd())), find.terms)
  const answers = []
  for (const root of find.roots) {
    const got = answer(find, root, live, index)
    if (!got) return NOT_MINE
    answers.push(got)
  }
  for (const got of answers) print(got)
  tell(shell, stderr, `find: answered from a file index ${ago(age)} old${live?.whole ? ' and a look in this checkout' : ''}. Newer files, /tmp and .git folders are not in it: \`command find\` reads the disk.\n`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch {
    process.exitCode = NOT_MINE
  }
}
