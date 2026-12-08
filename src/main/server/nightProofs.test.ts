import { describe, expect, it, vi } from 'vitest'
import { COMPUTER_DUE_FILE, NIGHT_IDLE_S, type ComputerDue } from '@shared/computerProofsDue'
import { checkoutRefusal, nightGateArgs, NightProofs, TC_EVENT_MARK, TOUCH_SOURCE, type NightChild, type NightProofsDeps } from './nightProofs'

const due: ComputerDue = { version: '1.0.480', head: 'abc123', release: 'v1.0.479', what: 'src/main/server/computer/run.ts', at: 1 }

/** A child the test drives: say a line, exit; `stopped` counts the runner's stops. */
function fakeChild(): NightChild & { say(line: string): void; exit(): void; stopped: number } {
  const lines: ((l: string) => void)[] = []
  const exits: (() => void)[] = []
  let gone = false
  const c = {
    stopped: 0,
    onLine: (fn: (l: string) => void) => void lines.push(fn),
    onExit: (fn: () => void) => (gone ? fn() : void exits.push(fn)),
    stop: () => {
      c.stopped++
    },
    say: (line: string) => lines.forEach((fn) => fn(line)),
    exit: () => {
      if (gone) return
      gone = true
      exits.forEach((fn) => fn())
    }
  }
  return c
}

function setup(over: Partial<NightProofsDeps> & { record?: ComputerDue | null; head?: string; dirty?: boolean } = {}) {
  const touch = fakeChild()
  const gate = fakeChild()
  const tell = vi.fn()
  const startGate = vi.fn(() => gate)
  const files: Record<string, string> = {}
  if (over.record !== null) files[`/repo/.git/temp-code-gate/${COMPUTER_DUE_FILE}`] = JSON.stringify(over.record ?? due)
  const deps: NightProofsDeps = {
    checkout: () => '/repo',
    git: async (args) => (args[0] === 'rev-parse' && args[1] === '--absolute-git-dir' ? '/repo/.git\n' : args[0] === 'rev-parse' ? `${over.head ?? due.head}\n` : over.dirty ? ' M a.ts\n' : ''),
    away: () => true,
    presence: () => ({ screen: 'unlocked', power: 'awake', at: 0 }),
    idleS: () => NIGHT_IDLE_S,
    busy: () => null,
    watchTouch: async () => touch,
    startGate,
    tell,
    readFile: (path) => files[path] ?? null,
    ...over
  }
  return { night: new NightProofs(deps), touch, gate, tell, startGate }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('the night run', () => {
  it('starts the gate on the four screen rows only once the touch watch is ready, and tells him a red row in one line', async () => {
    const { night, touch, gate, tell, startGate } = setup()
    const tick = night.tick()
    await settle()
    expect(startGate).not.toHaveBeenCalled()
    touch.say('ready')
    await tick
    expect(startGate).toHaveBeenCalledWith('/repo', ['run', 'gate', '--tier', 'publish', '--computer', '--only', 'e2e-tc-computer,e2e-computer-bridge,e2e-computer-preview,computer-bench', '--after-release=v1.0.479'])
    gate.say('proof ✗ e2e-computer-bridge failed twice, log /repo/.git/temp-code-gate/logs/e2e-computer-bridge.log')
    gate.exit()
    expect(touch.stopped).toBe(1)
    expect(tell).toHaveBeenCalledWith('The computer proofs for v1.0.480 went red: e2e-computer-bridge. Log: /repo/.git/temp-code-gate/logs/e2e-computer-bridge.log')
  })

  it('a touch from him stops the gate at once, tells him nothing, and leaves the rows due', async () => {
    const { night, touch, gate, tell } = setup()
    const tick = night.tick()
    await settle()
    touch.say('ready')
    await tick
    touch.say('person')
    expect(gate.stopped).toBe(1)
    gate.say('proof ✗ e2e-tc-computer exit 143, log /l')
    gate.exit()
    expect(tell).not.toHaveBeenCalled()
    expect(night.last).toBe('stopped by his touch; still due')
  })

  it('a touch watch that dies mid-run stops the gate too: the proofs never go on unwatched', async () => {
    const { night, touch, gate } = setup()
    const tick = night.tick()
    await settle()
    touch.say('ready')
    await tick
    touch.exit()
    expect(gate.stopped).toBe(1)
  })

  it('never starts the gate when the watch cannot start', async () => {
    const { night, startGate } = setup({ watchTouch: async () => null })
    await night.tick()
    expect(startGate).not.toHaveBeenCalled()
    const refused = setup()
    const tick = refused.night.tick()
    await settle()
    refused.touch.say('refused')
    refused.touch.exit()
    await tick
    expect(refused.startGate).not.toHaveBeenCalled()
    expect(refused.night.last).toBe('the touch watch could not start')
  })

  it('waits while he is at the Mac, Away is off, a publish runs, or the checkout is not the due commit', async () => {
    for (const [over, why] of [
      [{ idleS: () => 30 }, 'the Mac has been idle 30s of 300s'],
      [{ away: () => false }, 'Away is off for Code'],
      [{ busy: () => 'a publish is running' }, 'a publish is running'],
      [{ record: null }, 'nothing is due'],
      [{ head: 'def456' }, "the release checkout is not at v1.0.480's commit; the next publish's proofs set it again"],
      [{ dirty: true }, 'the release checkout has uncommitted changes']
    ] as const) {
      const { night, startGate } = setup(over)
      await night.tick()
      expect(startGate).not.toHaveBeenCalled()
      expect(night.last).toBe(why)
    }
  })

  it('the gate and the checkout rule, and the watch skips the marked events the service posts', () => {
    expect(nightGateArgs(due)).toContain('--computer')
    expect(checkoutRefusal({ head: 'abc123', dirty: false }, due)).toBeNull()
    expect(TOUCH_SOURCE).toContain(`let mark: Int64 = ${TC_EVENT_MARK}`)
    expect(TC_EVENT_MARK).toBe(0x74636370)
    expect(TOUCH_SOURCE).toContain('.eventSourceUserData) == mark { return }')
  })
})
