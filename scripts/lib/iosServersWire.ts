/** What scripts/ios-servers-host.ts says to its two children, the Servers service and the host. */
export interface Row {
  name: string
  port: number
  user: string
  userKey: string
  group?: string
  access?: 'off' | 'ask' | 'free'
  /** signs in through the system's own ssh, with the key of the made-up home */
  openssh?: boolean
}
export type Ask = { n: number; call: { thread?: string; method: string; params: unknown } } | { n: number; say: { thread: string; text: string } } | { n: number; touch: { serverId: string } }

/** Answers the launcher's asks, and ends with it. */
export function serve(answer: (ask: never) => Promise<unknown>, stop: () => Promise<unknown>): void {
  process.on('message', (m: Ask) => {
    void answer(m as never).then(
      (result) => process.send!({ n: m.n, result }),
      (err: Error) => process.send!({ n: m.n, error: err.message })
    )
  })
  process.on('disconnect', () => void stop().finally(() => process.exit()))
}
