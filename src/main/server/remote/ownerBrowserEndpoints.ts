import type { BrowserEndpoints } from '@shared/browserEndpoints'

export const BROWSER_ENDPOINT_ACK_MS = 3_000

/** Publish owner routes only after peers can fence them. The native peer sockets stay open. */
export class OwnerBrowserEndpoints {
  current: BrowserEndpoints | undefined
  private revision = 0

  invalidate(): void {
    this.current = undefined
    this.revision++
  }

  async publish(
    endpoints: BrowserEndpoints,
    hasPeers: boolean,
    announce: () => Promise<boolean>[]
  ): Promise<void> {
    this.invalidate()
    const revision = this.revision
    if (hasPeers) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, BROWSER_ENDPOINT_ACK_MS)
        void Promise.allSettled(announce()).then((answers) => {
          if (answers.every((answer) => answer.status === 'fulfilled' && answer.value)) {
            clearTimeout(timer)
            resolve()
          }
        })
      })
    }
    if (this.revision === revision) this.current = endpoints
  }
}
