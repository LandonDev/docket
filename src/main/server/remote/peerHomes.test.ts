import { describe, expect, it } from 'vitest'
import { PEER_HOMES_KEY, PeerHomes, macHomeOf, rebaseMacHome, translationBetween } from './peerHomes'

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
    // A PC whose work root is its home has one path for both: it stands for the work root, where its projects are,
    // and both of the other computer's paths land on it.
    const flat = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name' }
    const box = { home: '/srv/agents/home', workRoot: '/srv/agents/work' }
    expect(translationBetween(MAP, flat, box)).toEqual({ roots: {}, prefixes: { 'C:/Users/name': '/srv/agents/work' } })
    expect(translationBetween(MAP, box, flat)).toEqual({ roots: {}, prefixes: { '/srv/agents/work': 'C:/Users/name', '/srv/agents/home': 'C:/Users/name' } })
  })
})
