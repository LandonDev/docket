// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { HostGlyph, hostMarkMenuIcon } from './HostGlyph'
import { resetHostFactsForTest, takeMarks } from '../lib/hostFacts'
import { hashedColorIndex } from '../lib/hostMarks'
import { TAB_GROUP_COLORS } from '../lib/tabGroups'

/** The registry as the glyph reads it: the hosts, each one's saved platform and live hello. */
const h = vi.hoisted(() => ({
  environments: [] as { id: string; name: string; platform?: string }[],
  hellos: new Map<string, { build?: { platform: string }; environmentId?: string }>(),
  transports: new Map<string, string>(),
  listeners: new Set<() => void>(),
  native: 'darwin'
}))

vi.mock('../lib/connection/status', () => ({
  useEnvironments: () => h.environments,
  useEnvironmentStatus: (id: string) => ({ transport: 'open', lastHello: h.hellos.get(id) ?? null })
}))
vi.mock('../lib/connection/registry', () => ({
  LOCAL_ENVIRONMENT_ID: 'local',
  registry: {
    statusOf: (id: string) => ({ transport: h.transports.get(id) ?? 'open', nextRetryAt: null, lastHello: h.hellos.get(id) ?? null }),
    statuses: () => new Map(),
    environment: (id: string) => h.environments.find((e) => e.id === id),
    environmentsSnapshot: () => h.environments,
    link: () => undefined,
    subscribe: (fn: () => void) => {
      h.listeners.add(fn)
      return () => h.listeners.delete(fn)
    }
  }
}))
vi.mock('../lib/native', () => ({ nativePlatform: () => h.native }))

const TWO = [
  { id: 'local', name: 'This Mac' },
  { id: 'env_box', name: 'The box' }
]
const glyph = (c: HTMLElement) => c.querySelector('[data-host-glyph]')

afterEach(() => {
  cleanup()
  h.environments = []
  h.hellos.clear()
  h.transports.clear()
  h.native = 'darwin'
  resetHostFactsForTest()
})

describe('HostGlyph', () => {
  it("draws the computer's mark: its default colour by its own id, then the colour and symbol he picked", () => {
    h.environments = [TWO[0], { ...TWO[1], platform: 'linux' }]
    const { container, rerender } = render(<HostGlyph environmentId="env_box" />)
    const svg = () => glyph(container)!.querySelector('svg')!
    expect(svg().style.color).not.toBe('')
    expect(TAB_GROUP_COLORS[hashedColorIndex('env_box')]).not.toBe(TAB_GROUP_COLORS[0])
    act(() => takeMarks('env_box', { env_box: { color: '#12ab9f', symbol: 'ghost' } }))
    rerender(<HostGlyph environmentId="env_box" />)
    // A mascot drawn in his colour: the pixel sprite, not the server icon.
    expect(svg().getAttribute('shape-rendering')).toBe('crispEdges')
    expect(svg().style.color).toBe('rgb(18, 171, 159)')
  })

  it("this window's own computer waits for its id before it takes a colour, then takes its mark by that id", () => {
    h.environments = TWO
    const { container, rerender } = render(<HostGlyph environmentId="local" />)
    expect(glyph(container)!.querySelector('svg')!.style.color).toBe('')
    h.hellos.set('local', { environmentId: 'env_mac' })
    act(() => takeMarks('env_box', { env_mac: { color: 2 } }))
    rerender(<HostGlyph environmentId="local" />)
    expect(glyph(container)!.querySelector('svg')!.style.color).not.toBe('')
  })

  it('draws nothing while the window knows one host, or for a row with no host', () => {
    h.environments = [TWO[0]]
    expect(glyph(render(<HostGlyph environmentId="local" />).container)).toBeNull()
    h.environments = TWO
    expect(glyph(render(<HostGlyph environmentId={undefined} />).container)).toBeNull()
  })

  it('a laptop for a Mac, a server for anything else, the host name on hover', () => {
    h.environments = [TWO[0], { ...TWO[1], platform: 'linux' }]
    const mac = glyph(render(<HostGlyph environmentId="local" />).container)!
    expect(mac.getAttribute('data-host-kind')).toBe('mac')
    // The name on hover is a Tip, never a title=; the glyph's own name stays.
    expect(mac.getAttribute('title')).toBeNull()
    expect(mac.getAttribute('aria-label')).toBe('This Mac')
    expect(mac.className).toContain('text-muted-foreground')
    expect(mac.querySelector('svg')).not.toBeNull()
    const box = glyph(render(<HostGlyph environmentId="env_box" />).container)!
    expect(box.getAttribute('data-host-kind')).toBe('server')
    expect(box.getAttribute('aria-label')).toBe('The box')
  })

  it('a desktop for a Windows PC', () => {
    h.environments = [TWO[0], { ...TWO[1], platform: 'win32' }]
    const pc = glyph(render(<HostGlyph environmentId="env_box" />).container)!
    expect(pc.getAttribute('data-host-kind')).toBe('pc')
    expect(pc.querySelector('svg')).not.toBeNull()
  })

  it('reads the live hello first, the saved platform before it, and preload for this machine', () => {
    // Saved as a Mac (a mirror paint before the socket), then the hello says linux.
    h.environments = [TWO[0], { ...TWO[1], platform: 'darwin' }]
    const { container } = render(<HostGlyph environmentId="env_box" />)
    expect(glyph(container)!.getAttribute('data-host-kind')).toBe('mac')
    act(() => {
      h.hellos.set('env_box', { build: { platform: 'linux' } })
      for (const fn of h.listeners) fn()
    })
    expect(glyph(container)!.getAttribute('data-host-kind')).toBe('server')
    // This machine before its hello: preload's platform.
    h.native = 'linux'
    expect(glyph(render(<HostGlyph environmentId="local" />).container)!.getAttribute('data-host-kind')).toBe('server')
    // A host nothing is known of yet is a server.
    expect(glyph(render(<HostGlyph environmentId="env_box2" />).container)!.getAttribute('aria-label')).toBe('env_box2')
  })

  it('a row may say more than the name on hover', () => {
    h.environments = TWO
    const g = glyph(render(<HostGlyph environmentId="env_box" title="The box is offline" />).container)!
    expect(g.getAttribute('aria-label')).toBe('The box is offline')
  })

  it("says a computer's state on hover when it is not simply online, in the one wording", () => {
    h.environments = TWO
    h.transports.set('env_box', 'offline')
    expect(glyph(render(<HostGlyph environmentId="env_box" />).container)!.getAttribute('aria-label')).toBe('The box is offline')
    h.transports.set('env_box', 'unauthorized')
    expect(glyph(render(<HostGlyph environmentId="env_box" />).container)!.getAttribute('aria-label')).toBe('The box no longer lets this computer in')
    expect(glyph(render(<HostGlyph environmentId="local" />).container)!.getAttribute('aria-label')).toBe('This Mac')
  })
})

describe('hostMarkMenuIcon', () => {
  it('gives one component per computer for the window, so a menu keeps its glyphs across renders', () => {
    expect(hostMarkMenuIcon('env_box')).toBe(hostMarkMenuIcon('env_box'))
    expect(hostMarkMenuIcon('env_box')).not.toBe(hostMarkMenuIcon('env_mini'))
  })
})
