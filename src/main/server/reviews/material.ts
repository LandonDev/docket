import { execFile } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { cleanCommand } from '../childPriority'

/*
 * What a reviewer would have asked git for, written by the host into its checkout (docs/agents/reviews.md "The
 * reviewer"): a seat has no shell, so the whole diff, the commits and the stat wait for it in `.docket-review/`.
 * git runs here with fixed arguments and two commits the host read itself, never a string a model shaped.
 */

export const MATERIAL_DIR = '.docket-review'
const run = promisify(execFile)
const SHA = /^[0-9a-f]{7,64}$/
/** The most of a change a review hands over. */
export const MATERIAL_MAX_BYTES = 64 * 1024 * 1024
export const MATERIAL_TOO_BIG = 'the change is over 64 MB, too large to hand to reviewers whole: split it into smaller branches, or review it by hand'

/** `git diff --stat` and the whole diff of base..head, with no external diff, textconv, pager or colour. */
export async function materialOf(repo: string, base: string, head: string, run_: typeof run = run): Promise<{ stat: string; diff: string }> {
  const run = run_
  if (!SHA.test(base) || !SHA.test(head)) throw new Error('a review reads two commits by their ids')
  const git = async (...args: string[]): Promise<string> => {
    try {
      const c = cleanCommand('git', ['-C', repo, '-c', 'core.pager=cat', '-c', 'diff.external=', ...args])
      return (await run(c.file, c.args, { maxBuffer: MATERIAL_MAX_BYTES, env: { ...process.env, GIT_PAGER: 'cat', GIT_EXTERNAL_DIFF: '' } })).stdout
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error(MATERIAL_TOO_BIG)
      throw err
    }
  }
  const [stat, diff] = await Promise.all([git('diff', '--no-color', '--no-ext-diff', '--no-textconv', '--stat=200', `${base}..${head}`), git('diff', '--no-color', '--no-ext-diff', '--no-textconv', `${base}..${head}`)])
  return { stat, diff }
}

/** Writes the material into the round's checkout. A file or link the change put at that place is removed first, so
 *  nothing is written through a link the builder committed. */
export function writeMaterial(dir: string, files: { diff: string; commits: string; stat: string }): void {
  const at = join(dir, MATERIAL_DIR)
  rmSync(at, { recursive: true, force: true })
  mkdirSync(at, { mode: 0o700 })
  writeFileSync(join(at, 'diff.patch'), files.diff, { flag: 'wx' })
  writeFileSync(join(at, 'commits.txt'), files.commits, { flag: 'wx' })
  writeFileSync(join(at, 'stat.txt'), files.stat, { flag: 'wx' })
}
