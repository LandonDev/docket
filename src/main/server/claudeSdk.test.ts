import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import * as real from '@anthropic-ai/claude-agent-sdk'
import { claudeSdk, createSdkMcpServer, loadClaudeSdk, tool } from './claudeSdk'

describe('the Claude Agent SDK, loaded at first use', () => {
  it('refuses a sync read before the load, then shares one load', async () => {
    expect(() => claudeSdk()).toThrow(/not loaded/)
    expect(() => createSdkMcpServer({ name: 'early' })).toThrow(/not loaded/)
    const [a, b] = await Promise.all([loadClaudeSdk(), loadClaudeSdk()])
    expect(a).toBe(b)
    expect(claudeSdk()).toBe(a)
    expect(a.query).toBe(real.query)
  })

  it('builds a server from the loaded SDK', async () => {
    await loadClaudeSdk()
    const server = createSdkMcpServer({ name: 'probe', version: '0.1.0', tools: [tool('ping', 'Ping.', {}, async () => ({ content: [] }))] })
    expect(server).toMatchObject({ type: 'sdk', name: 'probe' })
    expect(server.instance).toBeTruthy()
  })

  it("makes the SDK's own tool definition, with nothing loaded", () => {
    const shape = { q: z.string() }
    const handler = async () => ({ content: [] })
    for (const extras of [undefined, { alwaysLoad: true }, { searchHint: 'find me' }, { annotations: { readOnlyHint: true }, alwaysLoad: true, searchHint: 'x' }]) {
      expect(tool('t', 'A tool.', shape, handler, extras)).toEqual(real.tool('t', 'A tool.', shape, handler, extras))
    }
  })
})

describe('the process report the SDK reads at each query', () => {
  const own = Object.getOwnPropertyDescriptor(process, 'report')!
  afterEach(() => {
    Object.defineProperty(process, 'report', own)
    vi.resetModules()
  })

  it('looks up no socket names once the SDK is loaded, and still names the C library', async () => {
    Object.assign(process.report, { excludeNetwork: false })
    await loadClaudeSdk()
    expect(process.report).toHaveProperty('excludeNetwork', true)
    const { header } = process.report.getReport() as { header: Record<string, unknown> }
    expect(header).not.toHaveProperty('networkInterfaces')
    if (process.platform === 'linux') expect(header.glibcVersionRuntime).toMatch(/^\d+\.\d+/)
  })

  it('loads where the runtime has no process report', async () => {
    Object.defineProperty(process, 'report', { value: undefined, configurable: true })
    vi.resetModules()
    const fresh = await import('./claudeSdk')
    expect((await fresh.loadClaudeSdk()).query).toBeTypeOf('function')
  })
})
