import { describe, expect, it } from 'vitest'
import { HOME_NAMES, PEER_HOMES_KEY, PeerHomes, macHomeOf, memoryTranslationBetween, rebaseMacHome, translationBetween } from './peerHomes'
import { remapper } from '../pathMap'
import { translateMemoryPath } from './memorySet'

const store = () => {
  const rows: Record<string, string> = {}
  return { rows, getSetting: (k: string) => rows[k] ?? null, setSetting: (k: string, v: string | null) => void (v === null ? delete rows[k] : (rows[k] = v)) }
}
const MAP = { roots: { '/Users/landon/IdeaProjects/temp-code': '/srv/agents/work/temp-code' }, prefixes: { '/Users/landon': '/srv/agents/home' } }

describe('a home per computer', () => {
  it('keeps the last home each computer named, a Windows drive path too, and tells its listeners once per change', () => {
    const s = store()
    const homes = new PeerHomes(s)
    let heard = 0
    homes.onChange(() => heard++)
    homes.note('env_mini', '/Users/lj', '/Users/lj/IdeaProjects')
    homes.note('env_mini', '/Users/lj')
    homes.note('env_pc', 'C:\\Users\\landon')
    expect(heard).toBe(2)
    expect(homes.of('env_mini')).toEqual({ environmentId: 'env_mini', home: '/Users/lj', workRoot: '/Users/lj/IdeaProjects' })
    expect(homes.of('env_pc')?.home).toBe('C:\\Users\\landon')
    // A Windows home maps too (lane G3); a home that is neither POSIX nor a drive path does not.
    homes.note('env_odd', 'relative/home')
    expect(homes.list().map((h) => h.environmentId)).toEqual(['env_mini', 'env_pc'])
    // The record memory sync started is the same one, read again by a new instance.
    expect(JSON.parse(s.rows[PEER_HOMES_KEY]!).env_mini.home).toBe('/Users/lj')
    expect(new PeerHomes(s).of('env_mini')?.workRoot).toBe('/Users/lj/IdeaProjects')
  })

  it('moves the shipped map\'s Mac side onto another Mac user\'s home', () => {
    expect(rebaseMacHome(MAP, '/Users/lj')).toEqual({ roots: { '/Users/lj/IdeaProjects/temp-code': '/srv/agents/work/temp-code' }, prefixes: { '/Users/lj': '/srv/agents/home' } })
    expect(rebaseMacHome(MAP, '/Users/landon')).toEqual(MAP)
    expect(rebaseMacHome(MAP, '/srv/agents/home')).toBe(MAP)
    expect(macHomeOf('/srv/agents/home', '/Users/lj')).toBe('/Users/lj')
  })

  it('translates between two Macs by their homes and work roots alone, and Mac to box through the rebased map', () => {
    expect(translationBetween(MAP, { home: '/Users/landon', workRoot: '/Users/landon/IdeaProjects' }, { home: '/Users/lj', workRoot: '/Users/lj/Code' })).toEqual({
      roots: {},
      prefixes: { '/Users/landon/IdeaProjects': '/Users/lj/Code', '/Users/landon': '/Users/lj' }
    })
    const toBox = translationBetween(MAP, { home: '/Users/lj' }, { home: '/srv/agents/home', workRoot: '/srv/agents/work' })
    expect(toBox.roots['/Users/lj/IdeaProjects/temp-code']).toBe('/srv/agents/work/temp-code')
    expect(toBox.prefixes['/Users/lj']).toBe('/srv/agents/home')
  })

  it('translates to and from a Windows home by the homes and work roots, spelled with /', () => {
    const pc = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name\\IdeaProjects' }
    expect(translationBetween(MAP, pc, { home: '/srv/agents/home', workRoot: '/srv/agents/work' })).toEqual({
      roots: {},
      prefixes: { 'C:/Users/name/IdeaProjects': '/srv/agents/work', 'C:/Users/name': '/srv/agents/home' }
    })
    expect(translationBetween(MAP, { home: '/Users/landon', workRoot: '/Users/landon/IdeaProjects' }, pc)).toEqual({
      roots: {},
      prefixes: { '/Users/landon/IdeaProjects': 'C:/Users/name/IdeaProjects', '/Users/landon': 'C:/Users/name' }
    })
    // Two PCs with one home: nothing to translate.
    expect(translationBetween(MAP, { home: 'c:/Users/name' }, { home: 'C:\\Users\\name' })).toEqual({ roots: {}, prefixes: {} })
  })

  it('reads a home that is also the work root as the home for harness sync and the skills store, exactly as before', () => {
    // What origin/master gave on 2026-12-22, to the letter: harness sync hashes this map (`tx`), and a changed hash
    // lands every file that PC wrote again.
    const flat = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name' }
    const box = { home: '/srv/agents/home', workRoot: '/srv/agents/work' }
    expect(JSON.stringify(translationBetween(MAP, flat, box))).toBe('{"roots":{},"prefixes":{"C:/Users/name":"/srv/agents/home"}}')
    expect(JSON.stringify(translationBetween(MAP, box, flat))).toBe('{"roots":{},"prefixes":{"/srv/agents/work":"C:/Users/name","/srv/agents/home":"C:/Users/name"}}')
    expect(JSON.stringify(translationBetween(MAP, flat, { home: '/Users/landon', workRoot: '/Users/landon/IdeaProjects' }))).toBe('{"roots":{},"prefixes":{"C:/Users/name":"/Users/landon"}}')
    const text = remapper(translationBetween(MAP, flat, box)).text
    expect(text('bash C:\\Users\\name\\.claude\\hooks\\x.sh')).toBe('bash /srv/agents/home/.claude/hooks/x.sh')
  })

  it('reads it as the work root for memory, where the projects are, and what lives in a home as the home', () => {
    const flat = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name' }
    const box = { home: '/srv/agents/home', workRoot: '/srv/agents/work' }
    const map = memoryTranslationBetween(MAP, flat, box)
    expect(map.prefixes['C:/Users/name']).toBe('/srv/agents/work')
    for (const name of HOME_NAMES) expect(map.prefixes[`C:/Users/name/${name}`]).toBe(`/srv/agents/home/${name}`)
    const text = remapper(map).text
    expect(text('Build in C:\\Users\\name\\shop\\src; the hook is C:\\Users\\name\\.claude\\hooks\\x.sh, config C:/Users/name/.codex/config.toml'))
      .toBe('Build in /srv/agents/work/shop/src; the hook is /srv/agents/home/.claude/hooks/x.sh, config /srv/agents/home/.codex/config.toml')
    // The project folder pairs with the project under the work root, and comes back as itself; a folder for a cwd
    // under ~/.claude stays the home's.
    const back = memoryTranslationBetween(MAP, box, flat)
    const there = translateMemoryPath('.claude/projects/-srv-agents-work-shop/memory/a.md', back)
    expect(there).toBe('.claude/projects/C--Users-name-shop/memory/a.md')
    expect(translateMemoryPath(there, map)).toBe('.claude/projects/-srv-agents-work-shop/memory/a.md')
    expect(translateMemoryPath('.claude/projects/C--Users-name--claude-scratch/memory/a.md', map)).toBe('.claude/projects/-srv-agents-home--claude-scratch/memory/a.md')
    // Every other pair reads as `translationBetween` does: a PC with a work root of its own, a Mac and the box, the box to that PC.
    const pc = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name\\IdeaProjects' }
    const mac = { home: '/Users/landon', workRoot: '/Users/landon' }
    for (const [from, to] of [[pc, box], [mac, box], [box, mac], [box, flat], [mac, { home: '/Users/landon', workRoot: '/Users/landon' }]] as const) expect(memoryTranslationBetween(MAP, from, to)).toEqual(translationBetween(MAP, from, to))
  })
})
