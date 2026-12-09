import { describe, expect, it } from 'vitest'
import { allowOnce, echoAnswer } from './acp-capture'

describe('the capture answers a permission ask', () => {
  it('with allow once, else the first allow, else nothing', () => {
    expect(allowOnce([{ optionId: 'a', kind: 'allow_always' }, { optionId: 'o', kind: 'allow_once' }])).toBe('o')
    expect(allowOnce([{ optionId: 'r', kind: 'reject_once' }, { optionId: 'a', kind: 'allow_always' }])).toBe('a')
    expect(allowOnce([{ optionId: 'r', kind: 'reject_once' }])).toBeNull()
  })
})

describe('the capture’s echo MCP server', () => {
  it('answers initialize, lists echo_back, echoes its text, and answers no notification', () => {
    expect(echoAnswer({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })?.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} } })
    expect((echoAnswer({ id: 2, method: 'tools/list' })?.result as { tools: { name: string }[] }).tools.map((t) => t.name)).toEqual(['echo_back'])
    expect(echoAnswer({ id: 3, method: 'tools/call', params: { arguments: { text: 'hi' } } })?.result).toEqual({ content: [{ type: 'text', text: 'hi' }] })
    expect(echoAnswer({ method: 'notifications/initialized' })).toBeNull()
    expect(echoAnswer({ id: 4, method: 'resources/list' })?.error).toMatchObject({ code: -32601 })
  })
})
