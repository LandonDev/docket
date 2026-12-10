/**
 * A thread's app tools on the app's own HTTP endpoint (appMcpHttp.ts), loaded
 * with the first thread that asks: null when it cannot serve this one, and the
 * driver hands its harness the bridge child's stdio entry as before.
 */
export async function httpAppTools(sessionId: string, entry: Record<string, unknown> | null): Promise<{ url: string; token: string; close(): void } | null> {
  if (!entry) return null
  try {
    const { appToolsOverHttp } = await import('../../appMcpHttp')
    return await appToolsOverHttp(sessionId, entry)
  } catch {
    return null
  }
}
