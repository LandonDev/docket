import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as channels from '../src/shared/bootChannels'

/**
 * The channels a window's preload sends before the server's half of main has loaded (src/shared/bootChannels.ts)
 * must be answered by the boot shell's own files: a name listed there and registered only in serverMain.ts would
 * reach main before its handler and fail. Read from source, names as literals or as bootChannels.ts constants.
 */
const SHELL_FILES = ['src/main/index.ts', 'src/main/windows.ts', 'src/main/dialogs.ts', 'src/main/menu.ts', 'src/main/notice.ts']
const SERVER_FILE = 'src/main/serverMain.ts'
const CONSTANTS = Object.entries(channels).filter((e): e is [string, string] => typeof e[1] === 'string')

function registered(file: string): Set<string> {
  const source = readFileSync(resolve(__dirname, '..', file), 'utf8')
  const names = new Set<string>()
  for (const [, arg] of source.matchAll(/ipcMain\.(?:handle|on|once)\(\s*([^,]+),/g)) {
    const literal = /^'([^']+)'$/.exec(arg.trim())
    if (literal) names.add(literal[1])
    else for (const [name, value] of CONSTANTS) if (arg.trim() === name) names.add(value)
  }
  return names
}

describe('the boot channels', () => {
  const shell = new Set(SHELL_FILES.flatMap((file) => [...registered(file)]))
  const server = registered(SERVER_FILE)

  it('are each answered by the boot shell', () => {
    expect([...channels.BOOT_CHANNELS].filter((name) => !shell.has(name))).toEqual([])
  })

  it('are never answered by the server half alone', () => {
    expect([...channels.BOOT_CHANNELS].filter((name) => server.has(name))).toEqual([])
  })

  it('reads the server half’s own registrations', () => {
    expect(server.has(channels.LAUNCH_SNAPSHOT_TOUCH)).toBe(true)
    expect(server.has('launch-mirror:write')).toBe(true)
  })
})
