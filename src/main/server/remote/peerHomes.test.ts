import { describe, expect, it } from 'vitest'
import { PEER_HOMES_KEY, PeerHomes, livesInHome, macHomeOf, memoryTranslation, rebaseMacHome, translationBetween } from './peerHomes'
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

  it('says by a name at the top of such a home whether it is the home\'s own or a checkout: a rule, with two short lists', () => {
    // Any dot-name is the home's, a tool nobody listed too; `.github` alone is a checkout's name.
    for (const name of ['.claude', '.claude.json', '.codex', '.bun', '.npmrc', '.npm', '.gradle', '.m2', '.cargo', '.gitconfig', '.zshrc', '.a-tool-of-next-year']) expect(livesInHome(name), name).toBe(true)
    expect(livesInHome('.github')).toBe(false)
    // The folders the system makes in every home, in any case; any other name is a checkout.
    for (const name of ['Desktop', 'Downloads', 'Documents', 'Library', 'AppData', 'desktop', 'APPDATA']) expect(livesInHome(name), name).toBe(true)
    for (const name of ['shop', 'temp-code', 'tools', 'Desktops', 'IdeaProjects', 'public-site', 'music-app']) expect(livesInHome(name), name).toBe(false)
    // A checkout this host has by that very name is a checkout; a dot-name stays the home's whatever the work root holds.
    expect(livesInHome('Music', ['Music'])).toBe(false)
    expect(livesInHome('.claude', ['.claude'])).toBe(true)
  })

  it('reads it for memory by that rule: a checkout under the work root, the home\'s own under the home', () => {
    const flat = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name' }
    const box = { home: '/srv/agents/home', workRoot: '/srv/agents/work' }
    const here = memoryTranslation(MAP, flat, box)
    expect(here.text('Build in C:\\Users\\name\\shop\\src; the hook is C:\\Users\\name\\.claude\\hooks\\x.sh, config C:/Users/name/.codex/config.toml'))
      .toBe('Build in /srv/agents/work/shop/src; the hook is /srv/agents/home/.claude/hooks/x.sh, config /srv/agents/home/.codex/config.toml')
    // A name no list holds (the review's example: a box note's ~/.bun/bin, edited on the PC, must come back as the home's).
    expect(here.text('PATH has C:\\Users\\name\\.bun\\bin and C:\\Users\\name\\.a-tool-of-next-year\\bin; see C:\\Users\\name\\.npmrc.'))
      .toBe('PATH has /srv/agents/home/.bun/bin and /srv/agents/home/.a-tool-of-next-year/bin; see /srv/agents/home/.npmrc.')
    expect(here.text('saved to C:\\Users\\name\\Downloads\\a.zip, shown on c:/users/name/desktop. Tools are in C:\\Users\\name\\tools\\bin (cd C:\\Users\\name).'))
      .toBe('saved to /srv/agents/home/Downloads/a.zip, shown on /srv/agents/home/desktop. Tools are in /srv/agents/work/tools/bin (cd /srv/agents/work).')
    // In JSON a PC's separators are written twice; `.github` is a checkout; a longer name is not the home's.
    expect(here.text('{"cwd":"C:\\\\Users\\\\name\\\\.github\\\\workflows","other":"C:\\\\Users\\\\namesake\\\\x","cache":"C:\\\\Users\\\\name\\\\.cache\\\\x"}'))
      .toBe('{"cwd":"/srv/agents/work/.github/workflows","other":"C:\\\\Users\\\\namesake\\\\x","cache":"/srv/agents/home/.cache/x"}')
    // The project folder pairs with the project under the work root, and comes back as itself.
    const there = memoryTranslation(MAP, box, flat)
    const dir = (enc: string): string => `.claude/projects/${enc}/memory/a.md`
    expect(there.path(dir('-srv-agents-work-shop'))).toBe(dir('C--Users-name-shop'))
    expect(here.path(dir('C--Users-name-shop'))).toBe(dir('-srv-agents-work-shop'))
    expect(here.path(dir('C--Users-name'))).toBe(dir('-srv-agents-work'))
    // A cwd under a dot-name or a system folder of the home stays the home's, listed or not; `.github` is a checkout.
    expect(here.path(dir('C--Users-name--claude-scratch'))).toBe(dir('-srv-agents-home--claude-scratch'))
    expect(here.path(dir('C--Users-name--bun-install'))).toBe(dir('-srv-agents-home--bun-install'))
    expect(here.path(dir('C--Users-name-Desktop-site'))).toBe(dir('-srv-agents-home-Desktop-site'))
    expect(here.text('open C:\\Users\\name\\Desktop\\site')).toBe('open /srv/agents/home/Desktop/site')
    // A checkout whose name starts like a system folder, in lower case, is a checkout: its folder and a path in its
    // notes agree, and the box's folder for it comes back from the PC as itself, so it is sent.
    for (const name of ['public-site', 'music-app', 'links-api', 'documents-service']) {
      expect(here.path(dir(`C--Users-name-${name}`)), name).toBe(dir(`-srv-agents-work-${name}`))
      expect(here.text(`cd C:\\Users\\name\\${name}\\src`), name).toBe(`cd /srv/agents/work/${name}/src`)
      expect(here.path(there.path(dir(`-srv-agents-work-${name}`))), name).toBe(dir(`-srv-agents-work-${name}`))
    }
    // The names at the top of this host's work root settle what the encoded name leaves open.
    const knows = memoryTranslation(MAP, flat, box, ['Desktop-site', 'Music', '.claude', 'shop'])
    expect(knows.path(dir('C--Users-name-Desktop-site'))).toBe(dir('-srv-agents-work-Desktop-site'))
    expect(knows.path(dir('C--Users-name-Desktop-site-src'))).toBe(dir('-srv-agents-work-Desktop-site-src'))
    expect(knows.path(dir('C--Users-name-Desktop-other'))).toBe(dir('-srv-agents-home-Desktop-other'))
    expect(knows.path(dir('C--Users-name-Music-x'))).toBe(dir('-srv-agents-work-Music-x'))
    expect(knows.text('in C:\\Users\\name\\Music\\x and C:\\Users\\name\\Desktop-site\\src')).toBe('in /srv/agents/work/Music/x and /srv/agents/work/Desktop-site/src')
    expect(knows.path(dir('C--Users-name--claude-scratch'))).toBe(dir('-srv-agents-home--claude-scratch'))
    expect(knows.text('C:\\Users\\name\\.claude\\hooks')).toBe('/srv/agents/home/.claude/hooks')
    expect(here.path(dir('C--Users-name--github'))).toBe(dir('-srv-agents-work--github'))
    expect(here.path(dir('C--Users-other-shop'))).toBe(dir('C--Users-other-shop'))
    expect(here.path('.claude/plans/p.md')).toBe('.claude/plans/p.md')
    // Two Macs, the sender's work root its home: the same rule.
    const macs = memoryTranslation(MAP, { home: '/Users/a', workRoot: '/Users/a' }, { home: '/Users/b', workRoot: '/Users/b/Code' })
    expect(macs.text('cd /Users/a/shop; see /Users/a/.zshrc and /Users/a/Library/Logs')).toBe('cd /Users/b/Code/shop; see /Users/b/.zshrc and /Users/b/Library/Logs')
    // Every other pair reads as `translationBetween` does: a PC with a work root of its own, a Mac and the box, the box to that PC.
    const pc = { home: 'C:\\Users\\name', workRoot: 'C:\\Users\\name\\IdeaProjects' }
    const mac = { home: '/Users/landon', workRoot: '/Users/landon' }
    const sample = 'a C:\\Users\\name\\.bun\\bin b C:\\Users\\name\\IdeaProjects\\shop c /Users/landon/.bun d /Users/landon/IdeaProjects/temp-code/src e /srv/agents/work/shop f /srv/agents/home/.bun'
    for (const [from, to] of [[pc, box], [mac, box], [box, mac], [box, flat], [mac, { home: '/Users/landon', workRoot: '/Users/landon' }]] as const) {
      const plain = translationBetween(MAP, from, to)
      const mine = memoryTranslation(MAP, from, to)
      expect(mine.text(sample)).toBe(remapper(plain).text(sample))
      for (const enc of ['C--Users-name-IdeaProjects-shop', '-Users-landon-IdeaProjects-temp-code', '-srv-agents-work-shop', '-srv-agents-home--bun']) expect(mine.path(dir(enc))).toBe(translateMemoryPath(dir(enc), plain))
    }
  })
})
