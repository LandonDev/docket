import type { Client } from 'ssh2'

/**
 * ssh2 asks for a terminal and waits for the answer before it asks for the shell: one road there and back more than
 * OpenSSH takes, which sends both at once. This sends the shell's request straight after, and a server that gives no
 * terminal fails the opening as it did before. None of it has a name in ssh2's types; the package is pinned.
 */
type Answer = (failed: boolean | Error) => void
interface Inner {
  _protocol: { pty(id: number, ...rest: unknown[]): void }
  _chanMgr: { _channels: Record<number, { _callbacks: Answer[]; outgoing: { id: number }; close(): void } | null> }
}

export function askAtOnce(client: Client): void {
  const { _protocol: protocol, _chanMgr: channels } = client as unknown as Inner
  const send = protocol.pty.bind(protocol)
  protocol.pty = (id, ...rest) => {
    send(id, ...rest)
    const channel = Object.values(channels._channels).find((c) => c?.outgoing?.id === id && c._callbacks?.length)
    const goOn = channel?._callbacks.pop()
    if (!channel || !goOn) return
    channel._callbacks.push((refused) => {
      if (!refused) return
      // the shell it would open has no terminal to run in: whoever waits for it hears that instead
      const last = channel._callbacks.length - 1
      const opened = channel._callbacks[last]
      if (opened) channel._callbacks[last] = () => {}
      channel.close()
      opened?.(refused === true ? new Error('Unable to request a pseudo-terminal') : refused)
    })
    goOn(false)
  }
}
