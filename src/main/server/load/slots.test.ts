import { describe, expect, it } from 'vitest'
import { slotHolders, slotWatch, type SlotsIo } from './slots'

const ROOT = '/sys/fs/cgroup'
/** A made-up group tree: each group's `pids.current`, which counts the groups under it, and the slice's cap. */
const io = (groups: Record<string, number>, max = 16_000): SlotsIo => ({
  readFile: async (path) => {
    if (path === '/proc/self/cgroup') return '0::/work.slice/docket.service/server\n'
    if (path === `${ROOT}/work.slice/pids.max`) return `${max}\n`
    if (path.endsWith('/pids.max')) return 'max\n'
    const held = groups[path.slice(ROOT.length, -'/pids.current'.length)]
    return path.endsWith('/pids.current') && held !== undefined ? `${held}\n` : null
  },
  dirs: async (path) => Object.keys(groups).filter((g) => g.slice(0, g.lastIndexOf('/')) === path.slice(ROOT.length)).map((g) => g.slice(g.lastIndexOf('/') + 1))
})
const tree = (lab: number): Record<string, number> => ({
  '/work.slice': 3_200 + 12 + lab,
  '/work.slice/docket.service': 3_200,
  '/work.slice/docket.service/server': 200,
  '/work.slice/docket.service/jobs': 3_000,
  '/work.slice/user@7.service': 12 + lab,
  '/work.slice/user@7.service/app.slice': 12 + lab,
  '/work.slice/user@7.service/app.slice/lab.service': lab,
  '/work.slice/user@7.service/app.slice/agent.service': 12
})

describe('who holds the process slots', () => {
  it('lists the groups by their own slots, wherever each sits, and none for only holding others', async () => {
    expect(await slotHolders(io(tree(9_900)), '/work.slice')).toEqual([
      { name: 'user@7.service/app.slice/lab.service', slots: 9_900 },
      { name: 'docket.service/jobs', slots: 3_000 },
      { name: 'docket.service/server', slots: 200 },
      { name: 'user@7.service/app.slice/agent.service', slots: 12 }
    ])
  })

  it('says one line past 80% of the cap, and again only after the count fell well under it', async () => {
    const said: string[] = []
    let lab = 9_000
    const watch = slotWatch({ readFile: (p) => io(tree(lab)).readFile(p), dirs: (p) => io(tree(lab)).dirs(p) }, (line) => said.push(line))
    const at = async (n: number): Promise<number> => {
      lab = n
      await watch()
      return said.length
    }
    expect(await at(9_000)).toBe(0)
    expect(await at(9_900)).toBe(1)
    expect(said[0]).toBe('[slots] 13,112 of 16,000 process slots in work.slice. Most: user@7.service/app.slice/lab.service 9,900, docket.service/jobs 3,000, docket.service/server 200')
    expect(await at(12_000)).toBe(1)
    // 79%, then over again: the same trouble, not a new one.
    expect(await at(9_500)).toBe(1)
    expect(await at(9_900)).toBe(1)
    expect(await at(5_000)).toBe(1)
    expect(await at(9_900)).toBe(2)
  })

  it('says nothing where no group has a cap, or none can be read', async () => {
    const said: string[] = []
    await slotWatch({ readFile: async () => null, dirs: async () => null }, (line) => said.push(line))()
    expect(said).toEqual([])
  })
})
