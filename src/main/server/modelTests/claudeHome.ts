import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { trialAttemptOf, trialWall } from './fence'

/**
 * A Claude model-test attempt's own CLAUDE_CONFIG_DIR (docs/agents/model-tests.md "The wall"), as Codex attempts
 * have their own home. It holds his global CLAUDE.md and his skills, copied with their links followed, so an attempt
 * works under his rules; and none of his settings, hooks, plugins, MCP servers, `.claude.json`, transcripts or
 * sign-in. It signs in through the gateway; only a host with no gateway (the in-process proof) copies his sign-in in.
 * Claude Code loads the user tier alone from it (the driver's `settingSources`), so a settings file the attempt
 * writes in its folder is never read.
 */
export function ensureTrialClaudeConfig(dir: string, his: string, signIn: boolean): string {
  mkdirSync(dir, { recursive: true })
  // What the host writes is written anew at each start; what Claude Code keeps there itself (transcripts, its state) stays.
  for (const name of ['CLAUDE.md', 'settings.json', 'skills', 'agents', 'commands', 'plugins', 'hooks', '.credentials.json']) rmSync(join(dir, name), { recursive: true, force: true })
  writeFileSync(join(dir, 'settings.json'), '{}\n')
  if (existsSync(join(his, 'CLAUDE.md'))) copyFileSync(join(his, 'CLAUDE.md'), join(dir, 'CLAUDE.md'))
  if (existsSync(join(his, 'skills'))) {
    try {
      cpSync(join(his, 'skills'), join(dir, 'skills'), { recursive: true, dereference: true })
    } catch {
      /* a skill that cannot be read is left out */
    }
  }
  if (signIn && existsSync(join(his, '.credentials.json'))) copyFileSync(join(his, '.credentials.json'), join(dir, '.credentials.json'))
  return dir
}

/** The config of this attempt (its helpers share it), under the trials root the outer wall hides from every other attempt. */
export function trialClaudeConfig(sessionId: string, his: string): string {
  const host = trialWall()
  const attempt = trialAttemptOf(sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  return ensureTrialClaudeConfig(join(host.trialsRoot, 'homes', `${attempt}-claude`), his, host.signInVisible)
}
