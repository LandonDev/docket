import { setTimeout as sleep } from 'node:timers/promises'

type EventRow = { seq: number; event: { type: string; requestId?: string; toolName?: string; title?: string } }

/** Full access still asks the owner. Answer only this fake server's new card on the requesting thread. */
export async function withAddonApproval<I>(
  rpc: <T>(inst: I, method: string, params: unknown, timeoutMs?: number) => Promise<T>,
  inst: I,
  method: 'app.addonAdd' | 'app.addonSignIn',
  params: { sessionId: string; name: string; [field: string]: unknown },
  beforePress?: () => Promise<void>
): Promise<string> {
  const { sessionId, name } = params
  const add = method === 'app.addonAdd'
  const tool = add ? 'addon_add' : 'addon_sign_in'
  const title = add ? `Add the add-on ${name}` : `Sign in to ${name}?`
  const events = (afterSeq: number) => rpc<EventRow[]>(inst, 'session.events', { sessionId, afterSeq })
  const after = (await events(0)).reduce((max, r) => Math.max(max, r.seq), 0)
  async function press() {
    const end = Date.now() + 60_000
    while (Date.now() < end) {
      const card = (await events(after)).find(r => r.seq > after && r.event.type === 'approval-request')?.event
      if (card) {
        if (!card.requestId || card.toolName !== tool || card.title !== title) throw new Error(`Unexpected approval while waiting for ${title}`)
        await beforePress?.()
        await rpc(inst, 'session.approve', { sessionId, requestId: card.requestId, allow: true })
        return
      }
      await sleep(250)
    }
    throw new Error(`No approval card for ${title}`)
  }
  const [answer] = await Promise.all([rpc<string>(inst, method, params, add ? 120_000 : 240_000), press()])
  return answer
}
