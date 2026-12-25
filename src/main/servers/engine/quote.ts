import { ServersError } from '@shared/servers/words'
import type { FarShell } from './connection'

/**
 * A word as the far shell reads it: whole, and nothing in it acted on. For the folder a command starts in; the command
 * itself is his or the thread's, and goes as it was written. Backslashes stand outside the quotes, since fish reads
 * them inside.
 */
export const posixWord = (text: string): string => `'${text.replace(/['\\]/g, (c) => `'\\${c}'`)}'`

/** A path a login types: `~/` is its home, and a leading dash is no option. */
export const posixPath = (path: string): string => {
  if (path === '~') return '~'
  if (path.startsWith('~/')) return path.length > 2 ? `~/${posixWord(path.slice(2))}` : '~/'
  return posixWord(path.startsWith('-') ? `./${path}` : path)
}

/** The command with its folder before it: one that is not there stops it, with the shell's own words. */
export function inFolder(shell: FarShell, folder: string | null, command: string): string {
  if (!folder || folder === '~' || folder === '~/') return command
  if (shell === 'posix') return `cd ${posixPath(folder)} || exit 1\n${command}`
  const home = folder.startsWith('~/')
  // SFTP writes a disk of Windows `/C:/…`, and so does the files screen; neither shell takes that slash
  const rest = home ? folder.slice(2) : folder.replace(/^\/(?=[A-Za-z]:)/, '')
  if (shell === 'powershell') {
    const word = `'${rest.replace(/'/g, "''")}'`
    return `Set-Location -LiteralPath ${home ? `(Join-Path $HOME ${word})` : word} -ErrorAction Stop\n${command}`
  }
  // cmd has no quote for a quote, and no Windows path holds one; a percent sign would name a variable
  if (/["%\r\n]/.test(rest)) throw new Error('that folder cannot be named to cmd')
  return `cd /d "${home ? '%USERPROFILE%\\' : ''}${rest.replace(/\//g, '\\')}" && ${command}`
}

/** cmd reads the first line of what sshd hands it and drops the rest without a word, so more than one is refused. */
export function oneLineForCmd(shell: FarShell, command: string): string {
  if (shell !== 'cmd' || !/[\r\n]/.test(command.trim())) return command
  throw new ServersError('failed', { what: 'The command', detail: 'cmd there runs one line, and this has more. Put & between them, or make PowerShell that server\'s shell' })
}
