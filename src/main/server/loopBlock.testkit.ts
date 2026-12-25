/** Milliseconds this process has worked, whoever else the computer served meanwhile. */
export const workedMs = (): number => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
}

/**
 * Watches the loop until the function it answers is called, which says the longest stretch with no turn, in
 * milliseconds: the lesser of the time that went by and the time this process worked. A busy computer that gives the
 * process no turn is so never counted against the code. `held`: the milliseconds a stubbed slow disk has kept the
 * thread waiting, which is no work and is counted with it.
 */
export function watchLoop(held: () => number = () => 0): () => number {
  const mark = (): { at: number; worked: number } => ({ at: performance.now(), worked: workedMs() + held() })
  let longest = 0
  let last = mark()
  const turn = (): void => {
    const now = mark()
    longest = Math.max(longest, Math.min(now.at - last.at, now.worked - last.worked))
    last = now
  }
  const beat = setInterval(turn, 5)
  return () => {
    clearInterval(beat)
    // the stretch still under way when the work ends has had no beat after it
    turn()
    return longest
  }
}
