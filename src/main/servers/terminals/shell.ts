import { ServerPathSchema, type Server, type ServerTerminal } from '@shared/contract-servers'
import { posixPath, posixWord } from '../engine/quote'

/**
 * The command a terminal starts with; undefined is the login's own shell, with its greeting. Anything else goes
 * through `sh -c`, since the login's shell may not read these words (fish), and ends in that shell as a login one.
 */
const LOGIN = 'exec "${SHELL:-/bin/sh}" -l'

export const tmuxName = (terminalId: string): string => `docket-${terminalId.replace(/[^A-Za-z0-9_-]/g, '-')}`

export function startCommand(server: Pick<Server, 'startIn' | 'facts'>, t: Pick<ServerTerminal, 'id' | 'tmux'>, again = false, folder = server.startIn): string | undefined {
  // Windows' shells know none of this: a terminal there starts in the login's home
  if ((!folder && !t.tmux) || server.facts?.os?.startsWith('Windows')) return undefined
  // a folder that is gone says so and leaves him in his home
  const go = folder && !again ? `cd ${posixPath(folder)}; ` : ''
  // its own session has no bar: Docket's window says what it is. One that ended is not made anew
  const run = !t.tmux ? LOGIN : again ? `exec tmux attach-session -d -t ${posixWord(`=${tmuxName(t.id)}`)}` : `exec tmux new-session -s ${posixWord(tmuxName(t.id))} ';' set-option status off`
  return `exec sh -c ${posixWord(go + run)}`
}
/**
 * Where a shell stands, as it tells its terminal: OSC 7's address, or the title Debian's, Ubuntu's and Red Hat's own
 * settings write at each prompt ("root@web-1: ~/shop"). It is the server's word: good for opening its files there, no more.
 */
export function folderSaid(by: 'address' | 'title', said: string): string | null {
  let folder: string | undefined
  if (by === 'title') folder = /^[^\s@:]+@[^\s:]+: ?(~(?:\/.*)?|\/.*)$/.exec(said)?.[1]
  else
    try {
      const at = new URL(said)
      if (at.protocol === 'file:') folder = decodeURIComponent(at.pathname)
    } catch {
      return null
    }
  // bash cuts a long one with dots (PROMPT_DIRTRIM)
  return folder && !/(^|\/)\.\.\.(\/|$)/.test(folder) && ServerPathSchema.safeParse(folder).success ? folder : null
}

export const endTmux = (terminalId: string): string => `exec sh -c ${posixWord(`tmux kill-session -t ${posixWord(`=${tmuxName(terminalId)}`)}`)}`
