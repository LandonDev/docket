import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { Cdp } from '../box/cdp'
import { PipeLink } from './pipeLink'

function pair() {
  const input = new PassThrough()
  const output = new PassThrough()
  const pipe = new PipeLink(input, output)
  const sent: number[] = []
  input.on('data', (b) => sent.push(JSON.parse(String(b).slice(0, -1)).id))
  return { pipe, output, sent }
}

describe('the private debugging pipe', () => {
  it('keeps ids and session events apart across partial UTF-8 and joined frames', async () => {
    const { pipe, output, sent } = pair()
    const a = await Cdp.open(pipe)
    const b = await Cdp.open(pipe)
    const first = a.send('Target.attachToTarget')
    const second = b.send('Browser.getVersion')
    expect(sent).toEqual([1, 2])
    const bytes = Buffer.from('{"id":2,"result":{"title":"🌿"}}\0{"id":1,"result":{"sessionId":"one"}}\0')
    output.write(bytes.subarray(0, bytes.indexOf('🌿') + 1))
    output.write(bytes.subarray(bytes.indexOf('🌿') + 1))
    expect(await second).toEqual({ title: '🌿' })
    expect(await first).toEqual({ sessionId: 'one' })
    const seen = vi.fn()
    const other = vi.fn()
    a.on('Page.loadEventFired', seen)
    b.on('Page.loadEventFired', other)
    output.write('{"sessionId":"one","method":"Page.loadEventFired"}\0')
    expect(seen).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
    a.close()
    expect(b.alive).toBe(true)
    const pending = b.send('Target.getTargets')
    pipe.close()
    await expect(pending).rejects.toThrow('gone')
    expect(b.alive).toBe(false)
  })

  it('drops late answers and closes on a broken frame', async () => {
    const { pipe, output } = pair()
    const client = await Cdp.open(pipe)
    await expect(client.send('Test', {}, undefined, 1)).rejects.toThrow('longer')
    output.write('{"id":1,"result":{}}\0')
    const next = client.send('Test')
    output.write('bad\0')
    await expect(next).rejects.toThrow('gone')
    await expect(Cdp.open(pipe)).rejects.toThrow('gone')
  })
})
