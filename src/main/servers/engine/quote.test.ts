import { describe, expect, it } from 'vitest'
import { inFolder, oneLineForCmd } from './quote'

describe("a command for Windows' shells", () => {
  it('starts in a folder written as SFTP writes it, as well as in one he types', () => {
    for (const folder of ['/C:/Program Files', 'C:/Program Files', 'C:\\Program Files']) expect(inFolder('cmd', folder, 'dir')).toBe('cd /d "C:\\Program Files" && dir')
    expect(inFolder('powershell', '/C:/it\'s', 'dir')).toBe("Set-Location -LiteralPath 'C:/it''s' -ErrorAction Stop\ndir")
    expect(inFolder('cmd', '~/a/b', 'dir')).toBe('cd /d "%USERPROFILE%\\a\\b" && dir')
    expect(inFolder('posix', '/C:/a', 'ls')).toBe("cd '/C:/a' || exit 1\nls")
  })

  it('is refused by cmd past its first line, which is all that would run', () => {
    expect(() => oneLineForCmd('cmd', 'echo one\necho two')).toThrow(/^servers\/failed: The command failed: cmd there runs one line, and this has more\. Put & between them/)
    expect(oneLineForCmd('cmd', 'echo one\n')).toBe('echo one\n')
    for (const shell of ['powershell', 'posix'] as const) expect(oneLineForCmd(shell, 'a\nb')).toBe('a\nb')
  })
})
