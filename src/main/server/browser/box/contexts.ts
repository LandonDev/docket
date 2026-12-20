import type { TempCodeOrigins } from '../../remote/tempcodeOrigins'
import type { Cdp } from './cdp'
import type { PreviewGrant } from './fence'
import { startOriginProxy } from './originProxy'

interface Context {
  browserContextId?: string
  close(): Promise<void>
}

/** The default context persists. A thread's fresh context lasts as long as its pages. A preview gets a
 * separate context per verified listener. Every other page still uses the workspace's public-only proxy. */
export class BoxContexts {
  private readonly jars = new Map<string, { refs: number; context: Promise<Context> }>()

  constructor(private readonly origins: () => TempCodeOrigins) {}

  async acquire(cdp: Cdp, thread: string, fresh: boolean, grant?: PreviewGrant): Promise<Context> {
    if (!fresh && !grant) return { close: async () => {} }
    const key = JSON.stringify([thread, fresh, grant?.port.key])
    const jar = this.jars.get(key) ?? { refs: 0, context: this.create(cdp, grant) }
    this.jars.set(key, jar)
    jar.refs++
    let context: Context
    try {
      context = await jar.context
    } catch (err) {
      if (this.jars.get(key) === jar) this.jars.delete(key)
      throw err
    }
    let closed = false
    return {
      browserContextId: context.browserContextId,
      close: async () => {
        if (closed) return
        closed = true
        if (--jar.refs || this.jars.get(key) !== jar) return
        this.jars.delete(key)
        await context.close()
      }
    }
  }

  private async create(cdp: Cdp, grant?: PreviewGrant): Promise<Context> {
    const proxy = grant ? await startOriginProxy(this.origins, () => {}, grant) : null
    try {
      const { browserContextId } = await cdp.send<{ browserContextId: string }>('Target.createBrowserContext', {
        disposeOnDetach: true,
        ...(proxy ? { proxyServer: `socks5://127.0.0.1:${proxy.port}`, proxyBypassList: '<-loopback>' } : {})
      })
      return {
        browserContextId,
        close: async () => {
          proxy?.close()
          await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
        }
      }
    } catch (err) {
      proxy?.close()
      throw err
    }
  }

  reset(): void {
    for (const jar of this.jars.values()) void jar.context.then((c) => c.close(), () => {})
    this.jars.clear()
  }
}
