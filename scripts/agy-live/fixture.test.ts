import { describe, expect, it } from 'vitest'
import { fixtureLines } from './fixture'

const log = (...rows: [string, string][]): string => rows.map(([dir, line], t) => JSON.stringify({ t, dir, line })).join('\n')

describe("a live tee log as a fixture", () => {
  it('turns frames into client and agent steps, stderr and the exit, scrubbed', () => {
    const lines = fixtureLines(
      log(
        ['args', 'acp --gemini-dir /p'],
        ['in', '{"jsonrpc":"2.0","id":3,"method":"session/new","params":{"mcpServers":[{"headers":[{"name":"Authorization","value":"Bearer tok123"}]}]}}'],
        ['out', '{"jsonrpc":"2.0","id":3,"result":{"email":"me@x.io"}}'],
        ['err', 'warn: me@x.io'],
        ['exit', '0']
      )
    ).map((l) => JSON.parse(l))
    expect(lines.map((l) => l.dir)).toEqual(['client', 'agent', 'stderr', 'exit'])
    expect(lines[0].frame.params.mcpServers[0].headers[0].value).toBe('Bearer <redacted>')
    expect(lines[1].frame.result.email).toBe('<redacted>')
    expect(lines[2].text).toBe('warn: <email>')
    expect(lines[3].code).toBe(0)
  })
})
