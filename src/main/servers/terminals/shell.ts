import { ServerPathSchema, TERMINAL_SCROLLBACK, type Server, type ServerTerminal } from '@shared/contract-servers'
import { posixPath, posixWord } from '../engine/quote'

/**
 * The command a terminal starts with; undefined is the login's own shell, with its greeting. Anything else goes
 * through `sh -c`, since the login's shell may not read these words (fish), and ends in that shell as a login one.
 */
const LOGIN = 'exec "${SHELL:-/bin/sh}" -l'

export const tmuxName = (terminalId: string): string => `docket-${terminalId.replace(/[^A-Za-z0-9_-]/g, '-')}`

/**
 * Docket's sessions are on a tmux server of their own (`tmux -L docket` there), so none of this reaches his sessions and
 * his config does not reach these. The PATH is the one `facts` looked on (engine/facts.ts).
 */
const TMUX_PATH = 'PATH=$PATH:/opt/homebrew/bin:/usr/local/bin; '
const TMUX = 'tmux -u -L docket -f /dev/null'
/** As if tmux were not there: no bar, no prefix key, no wait after Escape, colours whole. It tells no folder. */
const TMUX_SET: readonly (readonly [string, string])[] = [
  ['-g status', 'off'],
  ['-g prefix', 'None'],
  ['-s escape-time', '10'],
  ['-g history-limit', String(TERMINAL_SCROLLBACK)],
  ['-g default-terminal', 'screen-256color'],
  // on the terminal's own screen, not the alternate one, and moved by line feeds: what scrolls off stays above it, to be read
  ['-g terminal-overrides', ',xterm*:Tc:smcup@:rmcup@:indn@']
]
const tmuxNew = (name: string): string => `exec ${TMUX} start-server ${TMUX_SET.map(([option, value]) => `';' set-option ${option} ${posixWord(value)}`).join(' ')} ';' new-session -s ${posixWord(name)}`
/**
 * The kept screen starts afresh: first the lines tmux kept above, pushed off the screen, then the session draws itself.
 * A session that ended meanwhile leaves the screen as it was, with tmux's word for it below. Until tmux reads the keys,
 * nothing shows them and Ctrl+C is a key like any other: what is typed now is for the session.
 */
const tmuxAgain = (name: string, rows: number): string =>
  `stty -echo -icanon -isig -ixon -icrnl -iexten 2>/dev/null; if ${TMUX} has-session -t ${posixWord(`=${name}`)} 2>/dev/null; then printf '\\033c'; ${TMUX} capture-pane -p -e -S - -E -1 -t ${posixWord(`=${name}:`)} 2>/dev/null; printf '\\033[0m\\033[${rows};1H${'\\n'.repeat(rows)}'; fi; exec ${TMUX} attach-session -d -t ${posixWord(`=${name}`)}`

export function startCommand(server: Pick<Server, 'startIn' | 'facts'>, t: Pick<ServerTerminal, 'id' | 'tmux' | 'rows'>, again = false, folder = server.startIn): string | undefined {
  // Windows' shells know none of this: a terminal there starts in the login's home
  if ((!folder && !t.tmux) || server.facts?.os?.startsWith('Windows')) return undefined
  // a folder that is gone says so and leaves him in his home
  const go = folder && !again ? `cd ${posixPath(folder)}; ` : ''
  // a session that ended is not made anew
  const run = !t.tmux ? LOGIN : TMUX_PATH + (again ? tmuxAgain(tmuxName(t.id), t.rows) : tmuxNew(tmuxName(t.id)))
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

export const endTmux = (terminalId: string): string => `exec sh -c ${posixWord(`${TMUX_PATH}${TMUX} kill-session -t ${posixWord(`=${tmuxName(terminalId)}`)}`)}`
