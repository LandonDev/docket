/**
 * A setup link Docket was opened with (docs/agents/pc-setup.md "From nothing"): the installers'
 * `--setup-link=<link>` argument, or a `docket://setup?link=<link>` link clicked anywhere. Main reads
 * the argument at launch and from a second launch, and the link from macOS's open-url; it holds the
 * last one here until the window takes it (`devices.setup.run` op `launch`), once.
 *
 * The link is a secret: nothing here logs it, and a refusal's words never hold it.
 */

export const SETUP_SCHEME = 'docket'
export const SETUP_ARG = '--setup-link'

/** The link inside `docket://setup?link=<encoded https link>`, or null for any other address. */
export function setupLinkOfUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${SETUP_SCHEME}:`) return null
  // `docket://setup?…` parses with `setup` as the host; `docket:setup?…` as the path.
  const where = (parsed.host || parsed.pathname).replace(/^\/+|\/+$/g, '')
  if (where !== 'setup') return null
  const link = parsed.searchParams.get('link')?.trim()
  return link ? link : null
}

/** The setup link a command line carries: `--setup-link=<link>`, `--setup-link <link>`, or a `docket://setup` address (Windows and Linux pass it so). */
export function setupLinkOfArgv(argv: readonly string[]): string | null {
  let found: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith(`${SETUP_ARG}=`)) found = arg.slice(SETUP_ARG.length + 1).trim() || found
    else if (arg === SETUP_ARG && i + 1 < argv.length) found = argv[++i].trim() || found
    else if (arg.startsWith(`${SETUP_SCHEME}:`)) found = setupLinkOfUrl(arg) ?? found
  }
  return found
}

/** What the window hears: the link to open, or why this install refuses one. */
export type SetupLaunch = { link: string } | { refused: string }

export const LINKED_WORDS = 'This computer is linked already. Remove it on the Mac that set it up, or remove its host in Settings, before using a setup link.'

/** The launch link's answer: refused when this install is linked already (a giver's pins, or any saved host). */
export function launchAnswer(link: string, linked: boolean): SetupLaunch {
  return linked ? { refused: LINKED_WORDS } : { link }
}

let held: string | null = null
const listeners = new Set<() => void>()

/** Main's half: hold the newest link and tell the server a window should take it. */
export function holdSetupLink(link: string | null): void {
  if (!link) return
  held = link
  for (const fn of listeners) fn()
}

/** The server's half: the held link, once. */
export function takeSetupLink(): string | null {
  const link = held
  held = null
  return link
}

/** Called each time a link is held (the server pushes `device-setup-launch` to its windows). */
export function onSetupLink(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
