/**
 * The gate's signed-off record: what a green run of scripts/gate.ts proved,
 * and of which commit. A batch's release (release.ts `--green-from`) takes it
 * instead of running the same rows again on the same commit.
 *
 * It sits in the state folder of the checkout the gate ran in
 * (`<git-dir>/temp-code-gate/record.json`) and names the commit, its tree, the
 * SHA-256 of its bun.lock, the rows that passed and a digest of the `out/` the
 * build left. Every gate run removes it at its start and writes it only when
 * it ends green on a checkout that was exactly one commit before and after:
 * no tracked file changed and no file git does not know, `node_modules`
 * aside. So a red run, a run that died and a checkout with somebody's edit in
 * it leave none.
 *
 * A record never says what a release needs. gate.ts selects the rows as it
 * always does (the tier, `--since`, the host) and, under `--reuse`, leaves out
 * those the record holds; a row it lacks runs. Whoever reads one asks
 * `recordRefusal` first, and any answer but null means the whole gate runs.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const RECORD_FILE = 'record.json'

export interface GateRecord {
  v: 1
  commit: string
  tree: string
  /** SHA-256 of bun.lock; null where the commit has none */
  lock: string | null
  /** the rows that passed on this commit, by name */
  rows: string[]
  /** outDigest of the `out/` the `build` row left; null when no build is among the rows */
  out: string | null
  at: string
}

const git = (repo: string, args: string[]): string =>
  execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    // A hook's GIT_* would point these at the hook's own index.
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 256 * 1024 * 1024
  })

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

export function lockHash(repo: string): string | null {
  try {
    return sha256(readFileSync(join(repo, 'bun.lock')))
  } catch {
    return null
  }
}

/** One hash of every file under `out/`, by path and bytes; null when there is none to read. */
export function outDigest(repo: string): string | null {
  const root = join(repo, 'out')
  try {
    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => !e.isDirectory())
      .map((e) => join(e.parentPath, e.name))
      .sort()
    if (!files.length) return null
    const h = createHash('sha256')
    for (const file of files) h.update(`${sha256(readFileSync(file))} ${file.slice(root.length + 1)}\n`)
    return h.digest('hex')
  } catch {
    return null
  }
}

/** The commit a checkout is, exactly, or why it is not one. An installed `node_modules` (a link in the app's own
 *  checkouts, which .gitignore's rule for a folder does not cover) is no file of anybody's. */
export function exactCommit(repo: string): { commit: string; tree: string } | { why: string } {
  try {
    const [commit, tree] = git(repo, ['rev-parse', 'HEAD', 'HEAD^{tree}']).trim().split('\n')
    const extra = git(repo, ['status', '--porcelain', '-z', '--untracked-files=all'])
      .split('\0')
      .filter((l) => l && !/^\?\? (.*\/)?node_modules\/?$/.test(l))
    if (extra.length) return { why: `it holds what its commit does not (${extra[0].slice(3)}${extra.length > 1 ? ` and ${extra.length - 1} more` : ''})` }
    return { commit, tree }
  } catch {
    return { why: 'git could not read it' }
  }
}

export function readRecord(dir: string): GateRecord | null {
  try {
    const r = JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8')) as GateRecord
    const whole = r?.v === 1 && typeof r.commit === 'string' && typeof r.tree === 'string' && Array.isArray(r.rows) && r.rows.every((n) => typeof n === 'string')
    return whole ? r : null
  } catch {
    return null
  }
}

export function dropRecord(dir: string): void {
  rmSync(join(dir, RECORD_FILE), { force: true })
}

/** Writes the record of a green run, `began` being the checkout as the run found it. Answers why there is none. */
export function writeRecord(repo: string, dir: string, began: ReturnType<typeof exactCommit>, rows: readonly string[]): string | null {
  if ('why' in began) return began.why
  const now = exactCommit(repo)
  if ('why' in now) return now.why
  if (now.commit !== began.commit) return `it moved from ${began.commit.slice(0, 10)} to ${now.commit.slice(0, 10)} while the gate ran`
  const record: GateRecord = { v: 1, ...now, lock: lockHash(repo), rows: [...new Set(rows)].sort(), out: rows.includes('build') ? outDigest(repo) : null, at: new Date().toISOString() }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, RECORD_FILE), JSON.stringify(record, null, 2) + '\n')
  return null
}

/** Why the record in `dir` does not stand for `commit` in the checkout at `repo`, or null when it does. */
export function recordRefusal(repo: string, dir: string, commit: string): string | null {
  const record = readRecord(dir)
  if (!record) return 'the gate left no record there'
  if (record.commit !== commit) return `its record is of ${record.commit.slice(0, 10)}, not ${commit.slice(0, 10)}`
  const now = exactCommit(repo)
  if ('why' in now) return `its checkout is not the commit: ${now.why}`
  if (now.commit !== commit || now.tree !== record.tree) return `its checkout is at ${now.commit.slice(0, 10)}, not ${commit.slice(0, 10)}`
  if (lockHash(repo) !== record.lock) return 'bun.lock is not the one its gate ran on'
  if (record.rows.includes('build') && (!record.out || outDigest(repo) !== record.out)) return 'out/ is not the build its gate left'
  return null
}
