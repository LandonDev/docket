import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { pathOf, withPath } from './loginShell'

/**
 * What a Claude thread's Bash calls start with. The CLI runs the file that CLAUDE_ENV_FILE names ahead of every command
 * in the person's own shell. On a Mac that is zsh, which drops a whole
 * command when one glob in it matches nothing (`grep x *.foo`, `--include=*.ts`), where bash runs it as written: agents
 * write for bash. A real file on disk, since a shell cannot read inside the app's archive.
 */
const SHELL_ENV = `# zsh drops a command whose glob matches nothing; bash runs it as written.
if [ -n "\${ZSH_VERSION-}" ]; then setopt nonomatch; fi
`

let file: string | null = null

/** At boot: the file, in the host's data folder. A folder that cannot be written costs the option alone. */
export function writeShellEnv(dataDir: string): void {
  // No zsh there: Git Bash or cmd.exe.
  if (process.platform === 'win32') return
  const path = join(dataDir, 'shell-env.sh')
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, SHELL_ENV)
    file = path
  } catch (err) {
    file = null
    console.warn(`[shell] ${path} was not written: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** A Claude harness's environment with that file named (his own CLAUDE_ENV_FILE wins), and with ~/.bun/bin at the end of
 *  its PATH where it holds bun and the host's PATH lacks it: that folder alone, never the login shell's whole PATH, which
 *  would put other agents' CLIs in reach. */
export function claudeShellEnv(env: NodeJS.ProcessEnv, bunDir = join(homedir(), '.bun', 'bin')): NodeJS.ProcessEnv {
  const path = pathOf(env)
  const bun = !path.split(delimiter).includes(bunDir) && existsSync(bunDir)
  const out = bun ? withPath(env, [path, bunDir].filter(Boolean).join(delimiter)) : { ...env }
  if (file && !out.CLAUDE_ENV_FILE) out.CLAUDE_ENV_FILE = file
  return out
}

/** On the result of a command started in the background: what its end does, so the agent never sits beside it. */
export const JOB_STARTED =
  'Its end wakes you, in this turn or after it. Go on with work that does not need it; with none left, end your turn and say what still runs. Do not sleep, loop or tail to wait for it.'

/** PostToolUse on Bash: that line, on a background start that went through. */
export async function jobStartedHook(input: unknown): Promise<{ continue: true; hookSpecificOutput?: { hookEventName: 'PostToolUse'; additionalContext: string } }> {
  const i = input as { tool_input?: { run_in_background?: unknown }; tool_response?: { backgroundTaskId?: unknown } } | null
  if (!i?.tool_input?.run_in_background || !i.tool_response?.backgroundTaskId) return { continue: true }
  return { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: JOB_STARTED } }
}
