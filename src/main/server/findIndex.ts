import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { appRoot } from './appRoot'
import { shellQuote } from './processGuard'

/**
 * A by-name `find` over the whole disk, answered from the Linux host's file-name index (docs/box.md "Finding a file by
 * name"). The host reads no shell text: it puts scripts/find-index.sh ahead of a command that says such a find, and
 * the shell itself hands `find` its words. That script decides, and runs the find as written wherever the index
 * cannot answer. Only where root has made the index (scripts/box/86-file-index.sh); never on a Mac or a PC.
 */
export const FILE_INDEX = '/var/cache/docket-files/files.db'

const BY_NAME = /\bfind\b[\s\S]*\s-i?(?:name|path|wholename)\s/

const script = (): string => join(appRoot(), 'scripts', 'find-index.sh')

const on = (index: string, platform: NodeJS.Platform): boolean => platform === 'linux' && existsSync(index) && existsSync(script())

/** What goes ahead of a Bash call's command: nothing unless it searches by name and this host has the index. */
export function findPrelude(command: string, index = FILE_INDEX, platform: NodeJS.Platform = process.platform): string {
  return BY_NAME.test(command) && on(index, platform) ? `. ${shellQuote(script())}; ` : ''
}

/** The same for a harness with no hook on a call (Codex): every bash it starts reads BASH_ENV first. His own stays. */
export function findEnv(env: NodeJS.ProcessEnv, index = FILE_INDEX, platform: NodeJS.Platform = process.platform): Record<string, string> {
  return !env.BASH_ENV && on(index, platform) ? { BASH_ENV: script() } : {}
}
