import type { Server, ServerTerminal } from '@shared/contract-servers'
import { posixPath, posixWord } from '../engine/quote'

/**
 * The command a terminal starts with; undefined is the login's own shell, with its greeting. Anything else goes
 * through `sh -c`, since the login's shell may not read these words (fish), and ends in that shell as a login one.
 */
const LOGIN = 'exec "${SHELL:-/bin/sh}" -l'

export const tmuxName = (terminalId: string): string => `docket-${terminalId.replace(/[^A-Za-z0-9_-]/g, '-')}`

export function startCommand(server: Pick<Server, 'startIn' | 'facts'>, t: Pick<ServerTerminal, 'id' | 'tmux'>, again = false): string | undefined {
  // Windows' shells know none of this: a terminal there starts in the login's home
  if ((!server.startIn && !t.tmux) || server.facts?.os?.startsWith('Windows')) return undefined
  // a folder that is gone says so and leaves him in his home
  const go = server.startIn && !again ? `cd ${posixPath(server.startIn)}; ` : ''
  // its own session has no bar: Docket's window says what it is. One that ended is not made anew
  const run = !t.tmux ? LOGIN : again ? `exec tmux attach-session -d -t ${posixWord(`=${tmuxName(t.id)}`)}` : `exec tmux new-session -s ${posixWord(tmuxName(t.id))} ';' set-option status off`
  return `exec sh -c ${posixWord(go + run)}`
}
export const endTmux = (terminalId: string): string => `exec sh -c ${posixWord(`tmux kill-session -t ${posixWord(`=${tmuxName(terminalId)}`)}`)}`
