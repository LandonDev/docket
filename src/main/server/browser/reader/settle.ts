import type { WaitOptions, WaitReport } from '@shared/computer/protocol'
import type { CdpLink } from './link'

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

const PROBE = 'document.readyState + "|" + location.href + "|" + document.getElementsByTagName("*").length'

/**
 * The smart wait (§7), for a page: until the document is complete and its address and element count have not moved
 * for `quietMs`, at most `maxMs`. Moved from the box service.
 */
export async function settle(link: CdpLink, sid: string, w: Pick<WaitOptions, 'minMs' | 'quietMs' | 'maxMs'>, signal?: AbortSignal, now: () => number = performance.now.bind(performance)): Promise<WaitReport> {
  const start = now()
  const waited = (): number => Math.round(now() - start)
  await sleep(w.minMs, signal)
  if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
  let quietSince = now()
  let last = ''
  while (now() - start < w.maxMs) {
    if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
    const r = await link.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid).catch(() => ({ result: { value: 'loading' } }))
    const value = r.result.value ?? ''
    if (value !== last) {
      last = value
      quietSince = now()
    }
    if (value.startsWith('complete') && now() - quietSince >= w.quietMs) return { waitedMs: waited(), settled: true, busy: false, reason: 'quiet' }
    await sleep(50, signal)
  }
  return { waitedMs: waited(), settled: false, busy: false, reason: 'max' }
}
