// What of a command line may leave the host (docs/agents/what-is-running.md
// "Safety"): the program and at most two words, never the line. A command
// line can hold a token as an argument, a password in a URL, a key in a
// `KEY=value` in front of the command; a list of full arguments would be the
// first screen to show them. So a word is kept only when it can name what
// runs (a script, a package, a subcommand), and everything that could carry
// a secret is cut: assignments, flags and the word a short or secret-named
// flag takes, a URL's user, path and query, `Bearer` strings, JWTs, and any
// run of 20 or more key-like characters. The full command stays where he can
// already read it, the call's own row in the transcript.

/** The most a shown command is long. */
export const SHOWN_MAX = 80

/** A command line's words, the first whole even when it is a quoted path with spaces. */
export function wordsOf(args: string): string[] {
  const text = args.trimStart()
  if (text.startsWith('"')) {
    const end = text.indexOf('"', 1)
    if (end > 0) return [text.slice(1, end), ...text.slice(end + 1).trim().split(/\s+/).filter(Boolean)]
  }
  return text.split(/\s+/).filter(Boolean)
}

/** A path's last part: "/usr/bin/java" is "java". */
export const fileOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
/** A flag whose next word is its value and may be a secret, even with an `=` elsewhere: any short flag, and a long one named for one. */
const TAKES_SECRET = /^-[A-Za-z]$|^--?[\w-]*(?:token|key|secret|pass|pwd|auth|cred|bearer|header|cookie|user|login)[\w-]*$/i
const JWT = /eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/
/**
 * What a key looks like: twenty or more key characters with a digit among them, a run of twelve or more hex digits
 * (a 16-character hex key, a hash), or thirty-two or more key characters with no digit at all. A word of a path or a
 * package is shorter, or has a dot or a slash.
 */
const KEY_LIKE = /(?=[A-Za-z0-9_+=-]*\d)[A-Za-z0-9_+=-]{20,}|[0-9a-f]{12,}|[0-9A-F]{12,}|[A-Za-z_+=-]{32,}/
const URL = /^[a-z][a-z0-9+.-]*:\/\//i
const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])

/** One word as it may be shown, or null when it must not be. */
function shownWord(word: string): string | null {
  if (ASSIGNMENT.test(word) || word.startsWith('-')) return null
  if (URL.test(word)) {
    // Scheme and host alone: the user, the path and the query are where a URL's secrets are.
    const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^@/\s]*@)?([^/?#\s]+)/i.exec(word)
    return m && !KEY_LIKE.test(m[2]) ? `${m[1]}${m[2]}` : null
  }
  // A path names its file; a secret is no path, so one hiding in a path's last part is still tested below.
  const last = /[\\/]/.test(word) ? fileOf(word) : word
  if (!last || JWT.test(last) || KEY_LIKE.test(last) || EMAIL.test(last) || /^Bearer$/i.test(last)) return null
  // A bare number names nothing (a port, a size, a PIN).
  if (/^\d+$/.test(last)) return null
  // Quotes and shell marks belong to a command's text, not to a name.
  if (/["'`$;|&<>(){}\\*]/.test(last)) return null
  return last
}

/**
 * A command line as a list may show it: the program by its file's name, then at most `more` words that could name
 * what it runs, each cut by the rules above; at most SHOWN_MAX characters. "" for a line with no program.
 */
export function shownCommand(args: string, more = 2): string {
  const words = wordsOf(args)
  // `KEY=value` in front of a command, and `env` before them, are no part of what runs.
  let at = 0
  while (at < words.length && (ASSIGNMENT.test(words[at]) || fileOf(words[at]) === 'env')) at++
  const program = shownWord(fileOf(words[at] ?? '').replace(/\.exe$/i, ''))
  if (!program) return ''
  // A shell's `-c` words are the model's command, any text at all.
  if (SHELLS.has(program) && words.includes('-c')) return program
  const kept: string[] = []
  for (let i = at + 1; i < words.length && kept.length < more; i++) {
    const word = words[i]
    // A flag with no `=` may take the next word as its value; a value names nothing and may be a secret.
    if (/^Bearer$/i.test(word) || TAKES_SECRET.test(word) || (word.startsWith('-') && !word.includes('='))) {
      i++
      continue
    }
    const shown = shownWord(word)
    if (shown) kept.push(shown)
  }
  return [program, ...kept].join(' ').slice(0, SHOWN_MAX)
}
