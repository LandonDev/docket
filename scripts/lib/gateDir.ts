import { execFileSync } from 'node:child_process'
import { isAbsolute, join, resolve } from 'node:path'

/** Names the gate's state folder for a run whose own checkout will not outlive it. */
export const GATE_DIR_ENV = 'TEMP_CODE_GATE_DIR'

/**
 * The gate's state folder: rows-green.json, computer-due.json, each step's log, the proofs' and the Windows pass's
 * logs, the computer bench's baseline. It is `<git-dir>/temp-code-gate`, one for each worktree, so two threads'
 * gates never share a build barrier or a log.
 *
 * A release is built in a tree made for the run and removed after it (src/main/server/releaseTree.ts), and a tree's
 * own git dir goes with it. So the app names the folder that lasts, the release checkout's own
 * (`TEMP_CODE_GATE_DIR`, an absolute path): what a publish leaves for the next one (the rows that passed, the
 * computer proofs the night owes) and every log a proof line names are still there when the tree is gone.
 */
export function gateStateDir(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  gitDir: (root: string) => string = (r) => execFileSync('git', ['-C', r, 'rev-parse', '--git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
): string {
  const told = env[GATE_DIR_ENV]
  if (told && isAbsolute(told)) return told
  return join(resolve(root, gitDir(root)), 'temp-code-gate')
}
