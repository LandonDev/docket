import { describe, expect, it } from 'vitest'
import { parseMapping, pathKey, remapper, windowsPath } from './pathMap'

const map = parseMapping(
  JSON.stringify({
    roots: { '/Users/landon/IdeaProjects/temp-code': '/srv/agents/work/temp-code' },
    prefixes: { '/Users/landon/IdeaProjects': '/srv/agents/work', '/Users/landon': '/srv/agents/home' }
  })
)

describe('remapper.text', () => {
  const r = remapper(map)
  it('rewrites every mapped path in a text, the longest source first', () => {
    const text = 'cd /Users/landon/IdeaProjects/temp-code/src && cat /Users/landon/IdeaProjects/other/a.md ~ /Users/landon/.claude/x'
    expect(r.text(text)).toBe('cd /srv/agents/work/temp-code/src && cat /srv/agents/work/other/a.md ~ /srv/agents/home/.claude/x')
  })
  it('only on a path boundary on both sides', () => {
    expect(r.text('/Users/landonx/a and /opt/Users/landon/b')).toBe('/Users/landonx/a and /opt/Users/landon/b')
    // temp-code-prod is not the temp-code root: it falls to the IdeaProjects prefix.
    expect(r.text('/Users/landon/IdeaProjects/temp-code-prod/x')).toBe('/srv/agents/work/temp-code-prod/x')
    expect(r.text('"/Users/landon"')).toBe('"/srv/agents/home"')
  })
  it('agrees with path() on a single path', () => {
    for (const p of ['/Users/landon/IdeaProjects/temp-code', '/Users/landon/IdeaProjects/x/y', '/Users/landon/Library/z']) expect(r.text(p)).toBe(r.path(p))
  })
  it('leaves a text with nothing mapped alone, and an empty map changes nothing', () => {
    expect(r.text('/etc/hosts')).toBe('/etc/hosts')
    expect(remapper({ roots: {}, prefixes: {} }).text('/Users/landon/a')).toBe('/Users/landon/a')
  })
})

describe('Windows paths (lane G3)', () => {
  it('spells a Windows path one way on every host, and a POSIX path as POSIX', () => {
    expect(windowsPath('C:\\Users\\name')).toBe(true)
    expect(windowsPath('c:/x')).toBe(true)
    expect(windowsPath('/Users/landon')).toBe(false)
    expect(pathKey('c:\\Users\\name\\')).toBe('C:/Users/name')
    expect(pathKey('C:/Users//name/./IdeaProjects')).toBe('C:/Users/name/IdeaProjects')
    expect(pathKey('C:\\')).toBe('C:/')
    expect(pathKey('/Users/landon/')).toBe('/Users/landon')
  })

  const fromPc = remapper({ roots: {}, prefixes: { 'C:/Users/name/IdeaProjects': '/srv/agents/work', 'C:\\Users\\name': '/srv/agents/home' } })
  it('reads a Windows source in any of its three spellings and any case, and lands its parts with /', () => {
    expect(fromPc.text('see C:\\Users\\name\\.claude\\hooks\\a.sh now')).toBe('see /srv/agents/home/.claude/hooks/a.sh now')
    // Inside JSON a backslash is written twice.
    expect(fromPc.text('{"command": "C:\\\\Users\\\\name\\\\.claude\\\\x.ps1"}')).toBe('{"command": "/srv/agents/home/.claude/x.ps1"}')
    expect(fromPc.text('c:/users/NAME/IdeaProjects/temp-code/src/a.ts')).toBe('/srv/agents/work/temp-code/src/a.ts')
    expect(fromPc.text('"C:/Users/name"')).toBe('"/srv/agents/home"')
  })
  it('only on a path boundary, and leaves other drives and homes alone', () => {
    expect(fromPc.text('C:\\Users\\namex\\a D:\\Users\\name\\b xC:\\Users\\name')).toBe('C:\\Users\\namex\\a D:\\Users\\name\\b xC:\\Users\\name')
  })
  it('writes a path that lands on a PC with / between its parts', () => {
    const toPc = remapper({ roots: {}, prefixes: { '/Users/landon': 'C:\\Users\\name' } })
    expect(toPc.text('"command": "bash /Users/landon/.claude/hooks/a.sh"')).toBe('"command": "bash C:/Users/name/.claude/hooks/a.sh"')
  })
})
