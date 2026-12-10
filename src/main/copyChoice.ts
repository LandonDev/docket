import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FreshOutcome } from './freshMove'
import type { ReplaceState } from '../shared/hardware'

/**
 * The copy's choice (docs/agents/several-computers.md "A copied install"). Asked after Electron's ready and before
 * the vault, the server or any window opens, when this data was made on another computer (`environment.json` holds
 * another machine's stamp), or when a host turned this computer away as another's (`identity-held`) and the app
 * started again to ask.
 *
 * Make This Its Own Computer sets everything copied aside (startFresh.ts, then freshMove.ts at the next boot). Quit
 * quits. Where this data holds a host's own key, a third, quiet choice asks the host to let this computer replace the
 * other; only a press on the other computer's Settings page or on the phone allows it, and the copy's next launch
 * goes on as that computer. A headless host is never asked: it keeps its data, says so in the log, and
 * `tc-local identity.own` makes it this machine's.
 */

/** Written by a running app a host turned away as another computer's; read and removed at the next launch. */
export const COPY_HELD_MARK = 'copy-choice.json'

export type CopyAnswer = 'own' | 'quit' | 'replace'

export interface CopyCase {
  /** `copied`: this data was made on another computer. `held`: a host said another computer holds this identity. */
  why: 'copied' | 'held'
  /** The host's words when it turned this computer away. */
  heldWords: string | null
  /** Why the last try did not finish (a set-aside that stopped, Aliax open, a host out of reach). */
  stopped: string | null
  request: ReplaceState
  /** A host this data holds a key for can take a replace request. */
  canReplace: boolean
}

export interface CopyDialog {
  message: string
  detail: string
  buttons: string[]
  answers: CopyAnswer[]
  defaultId: number
  cancelId: number
}

/** What this launch must ask, or null to go on. */
export function copyCase(input: { copied: boolean; heldWords: string | null; fresh: FreshOutcome | null; canReplace: boolean }): CopyCase | null {
  if (!input.copied && !input.heldWords && !input.fresh?.held) return null
  return {
    why: input.copied ? 'copied' : 'held',
    heldWords: input.heldWords,
    stopped: input.fresh?.held ?? null,
    request: 'none',
    canReplace: input.canReplace
  }
}

const MAKE_OWN =
  'Make This Its Own Computer sets everything copied aside in a folder in your home folder and starts Docket afresh; then join this computer with a setup link. Your folders and checkouts stay, and nothing changes on the other computer.'

/** The dialog's words and buttons for one case. */
export function copyDialog(c: CopyCase): CopyDialog {
  const lines: string[] = []
  if (c.stopped) lines.push(c.stopped)
  if (c.why === 'copied') lines.push('Its sign-ins, threads and keys belong to the other computer. Opening them here could sign that computer out.')
  else if (c.heldWords) lines.push(c.heldWords.replace(/^identity-held:\s*/, ''))
  if (c.request === 'waiting') lines.push('You asked to replace the other computer. Allow it on that computer’s Settings page or on your phone, then open Docket here again.')
  if (c.request === 'declined') lines.push('Your request to replace the other computer was declined.')
  lines.push(MAKE_OWN)
  const answers: CopyAnswer[] = ['own', 'quit', ...(c.canReplace && c.request !== 'waiting' ? (['replace'] as const) : [])]
  const words: Record<CopyAnswer, string> = { own: 'Make This Its Own Computer', quit: 'Quit', replace: 'Ask to Replace the Other Computer' }
  return {
    message: c.why === 'copied' ? 'This computer’s Docket data came from another computer.' : 'Another computer holds this computer’s identity.',
    detail: lines.join('\n\n'),
    buttons: answers.map((a) => words[a]),
    answers,
    defaultId: 0,
    cancelId: 1
  }
}

/** `TEMP_CODE_COPY_CHOICE` answers for a proof, in an isolated instance only (one with TEMP_CODE_USER_DATA). */
export function scriptedAnswer(env: NodeJS.ProcessEnv): CopyAnswer | null {
  if (!env.TEMP_CODE_USER_DATA) return null
  const said = env.TEMP_CODE_COPY_CHOICE?.trim()
  return said === 'own' || said === 'quit' || said === 'replace' ? said : null
}

/** The mark a running app writes when a host turns it away as another computer's (`identity-held`). */
export function writeHeldMark(userData: string, words: string, now = Date.now()): void {
  writeFileSync(join(userData, COPY_HELD_MARK), JSON.stringify({ v: 1, words, at: now }) + '\n', { mode: 0o600 })
}

/** Read and remove the mark: it asks once, and a launch the host takes again goes on. */
export function takeHeldMark(userData: string): string | null {
  const path = join(userData, COPY_HELD_MARK)
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { words?: unknown }
    return typeof parsed.words === 'string' && parsed.words ? parsed.words : 'identity-held: another computer holds this identity.'
  } catch {
    return null
  } finally {
    rmSync(path, { force: true })
  }
}

export interface ReplaceLink {
  /** Where the request stands on the hosts this data holds keys for. */
  state(): Promise<ReplaceState>
  /** File it; throws with words when no host took it. */
  request(): Promise<void>
}

export interface CopyChoiceDeps {
  headless: boolean
  env: NodeJS.ProcessEnv
  copied: boolean
  heldWords: string | null
  fresh: FreshOutcome | null
  /** Null where this data holds no host's own key (a given or managed computer's is sealed to its machine). */
  replace: ReplaceLink | null
  /** The native dialog: the index of the button pressed. */
  ask: (dialog: CopyDialog) => Promise<number>
  /** Why the set-aside cannot run now (Aliax holds the vault), or null. */
  busy: () => string | null
  /** The replace was allowed: this data is this computer's now. */
  takeIdentity: () => void
  startFresh: () => void
  quit: () => void
  log: (line: string) => void
}

/** Ask, and act on the answer. `go`: start the app; `leaving`: it quits or starts again. */
export async function runCopyChoice(deps: CopyChoiceDeps): Promise<'go' | 'leaving'> {
  const c = copyCase({ copied: deps.copied, heldWords: deps.heldWords, fresh: deps.fresh, canReplace: !!deps.replace })
  if (!c) return 'go'
  if (deps.headless) {
    deps.log(
      c.why === 'copied'
        ? 'environment.json holds another machine’s stamp: this data was made on another computer. Kept as it is; `tc-local identity.own` makes it this machine’s.'
        : `a host turned this computer away: ${deps.heldWords}`
    )
    return 'go'
  }
  if (deps.replace) {
    c.request = await deps.replace.state().catch(() => 'none' as const)
    if (c.request === 'allowed') {
      deps.takeIdentity()
      deps.log('the other computer allowed the replace: this computer holds the identity now')
      return 'go'
    }
  }
  let scripted = scriptedAnswer(deps.env)
  for (;;) {
    const dialog = copyDialog(c)
    const answer = scripted ?? dialog.answers[await deps.ask(dialog)] ?? 'quit'
    // A proof's answer is taken once; after that the next round quits, never loops.
    scripted = scripted ? 'quit' : null
    deps.log(`the copy's choice: ${answer}`)
    if (answer === 'quit') {
      deps.quit()
      return 'leaving'
    }
    if (answer === 'own') {
      const busy = deps.busy()
      if (!busy) {
        deps.startFresh()
        return 'leaving'
      }
      c.stopped = busy
      continue
    }
    try {
      await deps.replace!.request()
      c.request = 'waiting'
      c.stopped = null
    } catch (err) {
      c.stopped = `The request did not reach the box: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}
