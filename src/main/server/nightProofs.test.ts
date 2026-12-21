import { describe, expect, it, vi } from 'vitest'
import { COMPUTER_DUE_FILE, NIGHT_IDLE_S, type ComputerDue } from '@shared/computerProofsDue'
import { NIGHT_PREP, NIGHT_PREP_FAILED, NIGHT_RETRY_MS, nightCommand, nightGateArgs, NightProofs, TC_EVENT_MARK, TOUCH_SOURCE, type NightChild, type NightProofsDeps } from './nightProofs'

const HEAD = 'abc123'.padEnd(40, '0')
const due: ComputerDue = { version: '1.0.480', head: HEAD, release: 'v1.0.479', what: 'src/main/server/computer/run.ts', at: 1 }
const TREE = '/trees/publish/night-1.0.480'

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

function setup(over: Partial<NightProofsDeps> & { record?: ComputerDue | null; noTree?: string; offMaster?: boolean } = {}) {
  const touch = fakeChild()
  const gate = fakeChild()
  const tell = vi.fn()
  const startGate = vi.fn((_cwd: string, _args: string[], _gateDir: string) => gate)
  const files: Record<string, string> = {}
  const DUE = `/repo/.git/temp-code-gate/${COMPUTER_DUE_FILE}`
  if (over.record !== null) files[DUE] = JSON.stringify(over.record ?? due)
  /** the clean trees: what was asked for, what was dropped, and the hook a publish calls to take the slot */
  const made: { repo: string; sha: string; name: string }[] = []
  const dropped: string[] = []
  let yields: (() => void) | undefined
  const gitCalls: string[][] = []
  let clock = 1_000_000
  const deps: NightProofsDeps = {
    checkout: () => '/repo',
    git: async (args) => {
      gitCalls.push(args)
      if (args[0] === 'merge-base' && over.offMaster) throw new Error('exit 1')
      return '/repo/.git\n'
    },
    trees: {
      make: async (ask) => {
        made.push({ repo: ask.repo, sha: ask.sha, name: ask.name })
        if (over.noTree) throw new Error(over.noTree)
        yields = ask.yields
        return { dir: `/trees/publish/${ask.name}`, drop: async () => void dropped.push(`/trees/publish/${ask.name}`) }
      }
    },
    now: () => clock,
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
  return { night: new NightProofs(deps), touch, gate, tell, startGate, made, dropped, gitCalls, settleRecord: (to: ComputerDue | null) => (to ? (files[DUE] = JSON.stringify(to)) : delete files[DUE]), publishNeedsTheTree: () => yields?.(), later: (ms: number) => (clock += ms) }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('the night run', () => {
  it('starts the gate on the four screen rows only once the touch watch is ready, in a clean tree of the due commit, and tells him a red row in one line', async () => {
    const { night, touch, gate, tell, startGate, made, dropped, gitCalls, settleRecord } = setup()
    const tick = night.tick()
    await settle()
    expect(startGate).not.toHaveBeenCalled()
    expect(made).toEqual([])
    touch.say('ready')
    await tick
    // A tree of that commit made for the run, off the release checkout's repository: the checkout itself is never
    // asked where it stands or what it holds (it may be far behind, with files of his).
    expect(made).toEqual([{ repo: '/repo', sha: HEAD, name: 'night-1.0.480' }])
    expect(gitCalls).toEqual([['rev-parse', '--absolute-git-dir'], ['merge-base', '--is-ancestor', HEAD, 'refs/remotes/origin/master']])
    // The gate runs in the tree; its state stays in the checkout's own git dir, which outlives the tree.
    expect(startGate).toHaveBeenCalledWith(TREE, ['run', 'gate', '--tier', 'publish', '--computer', '--only', 'e2e-tc-computer,e2e-computer-bridge,e2e-computer-preview,computer-bench', '--after-release=v1.0.479'], '/repo/.git/temp-code-gate')
    expect(dropped).toEqual([])
    gate.say('proof ✗ e2e-computer-bridge failed twice, log /repo/.git/temp-code-gate/logs/e2e-computer-bridge.log')
    // The gate's own settle: red on this release.
    settleRecord({ ...due, red: { for: due.version, at: 2, rows: ['e2e-computer-bridge'], log: null } })
    gate.exit()
    expect(touch.stopped).toBe(1)
    expect(dropped).toEqual([TREE])
    expect(tell).toHaveBeenCalledWith('The computer proofs for v1.0.480 went red: e2e-computer-bridge. Log: /repo/.git/temp-code-gate/logs/e2e-computer-bridge.log')
  })

  it('a publish that needs the tree stops the run: the rows stay due, he is told nothing, and the tree goes', async () => {
    const { night, touch, gate, tell, dropped, publishNeedsTheTree, startGate } = setup()
    const tick = night.tick()
    await settle()
    touch.say('ready')
    await tick
    publishNeedsTheTree()
    expect(gate.stopped).toBe(1)
    gate.say('proof ✗ e2e-tc-computer exit 143, log /l')
    gate.exit()
    expect(dropped).toEqual([TREE])
    expect(tell).not.toHaveBeenCalled()
    expect(night.last).toBe('stopped for a publish; still due')
    // Not held against the rows: the next quiet minute runs them again.
    const again = night.tick()
    await settle()
    touch.say('ready')
    await again
    expect(startGate).toHaveBeenCalledTimes(2)
  })

  it('a run that settles nothing (no tree, a tree that could not be prepared, a gate that died) is not tried again for half an hour', async () => {
    const noTree = setup({ noTree: 'no clean tree at abc1230000: only 3.1 GB free on the disk that holds /trees/publish, and a release tree needs 15.0 GB: free some space, then run it again' })
    const first = noTree.night.tick()
    await settle()
    noTree.touch.say('ready')
    await first
    expect(noTree.startGate).not.toHaveBeenCalled()
    expect(noTree.touch.stopped).toBe(1)
    expect(noTree.night.last).toContain('only 3.1 GB free')
    await noTree.night.tick()
    expect(noTree.made).toHaveLength(1)
    expect(noTree.night.last).toBe('a run for v1.0.480 settled nothing 0 min ago; it is tried again after 30 min')
    noTree.later(NIGHT_RETRY_MS)
    const again = noTree.night.tick()
    await settle()
    noTree.touch.say('ready')
    await again
    expect(noTree.made).toHaveLength(2)

    // The tree could not be made ready: the gate never started, the tree is removed, and it waits.
    const bare = setup()
    const tick = bare.night.tick()
    await settle()
    bare.touch.say('ready')
    await tick
    bare.gate.say(NIGHT_PREP_FAILED)
    bare.gate.exit()
    expect(bare.dropped).toEqual([TREE])
    expect(bare.tell).not.toHaveBeenCalled()
    expect(bare.night.last).toBe(NIGHT_PREP_FAILED)
    await bare.night.tick()
    expect(bare.startGate).toHaveBeenCalledTimes(1)

    // Green: the gate cleared the record, and nothing is held against the commit.
    const green = setup()
    const run = green.night.tick()
    await settle()
    green.touch.say('ready')
    await run
    green.settleRecord(null)
    green.gate.exit()
    expect(green.night.last).toBe('ran for v1.0.480')
    await green.night.tick()
    expect(green.night.last).toBe('nothing is due')
  })

  it('a gate that cannot start gives the tree back at once: no publish waits on a slot nobody uses', async () => {
    const { night, touch, dropped, made } = setup({
      startGate: () => {
        throw new Error('spawn /bin/zsh EAGAIN')
      }
    })
    const tick = night.tick()
    await settle()
    touch.say('ready')
    await tick
    expect(made).toHaveLength(1)
    expect(dropped).toEqual([TREE])
    expect(touch.stopped).toBe(1)
    expect(night.last).toBe('the gate could not start: spawn /bin/zsh EAGAIN')
    // Held against the commit for half an hour, as any run that settled nothing.
    await night.tick()
    expect(made).toHaveLength(1)
  })

  it("the night's command makes the tree ready first, quietly, and says so when it cannot", () => {
    const command = nightCommand(['run', 'gate', "it's"])
    expect(command.startsWith(`${NIGHT_PREP} || { echo '${NIGHT_PREP_FAILED}'; exit 1; }; `)).toBe(true)
    expect(command.endsWith(`'bun' 'run' 'gate' 'it'\\''s'`)).toBe(true)
    // Packages, Electron's own files when that commit's script has them, then the build the proofs read.
    expect(NIGHT_PREP).toBe(
      `bun install --frozen-lockfile >/dev/null 2>&1 && { sh -c '. scripts/lib/release-install.sh && install_publish_extras /dev/null' >/dev/null 2>&1 || true; } && TEMP_CODE_REQUIRE_NATIVE=1 bunx electron-vite build >/dev/null 2>&1`
    )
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

  it('waits while he is at the Mac, Away is off, a publish runs, or nothing is due; no tree is made for any of them', async () => {
    for (const [over, why] of [
      [{ idleS: () => 30 }, 'the Mac has been idle 30s of 300s'],
      [{ away: () => false }, 'Away is off for Code'],
      [{ busy: () => 'a publish is running' }, 'a publish is running'],
      [{ record: null }, 'nothing is due'],
      // A record is only a file: a commit origin's master does not hold is never built or run.
      [{ offMaster: true }, "v1.0.480's commit is not on origin's master, as this Mac last fetched it"],
      [{ record: { ...due, head: 'HEAD' } }, "v1.0.480's commit is not on origin's master, as this Mac last fetched it"]
    ] as const) {
      const { night, startGate, made } = setup(over)
      await night.tick()
      expect(startGate).not.toHaveBeenCalled()
      expect(made).toEqual([])
      expect(night.last).toBe(why)
    }
  })

  it('the gate, and the watch skips the marked events the service posts', () => {
    expect(nightGateArgs(due)).toContain('--computer')
    expect(TOUCH_SOURCE).toContain(`let mark: Int64 = ${TC_EVENT_MARK}`)
    expect(TC_EVENT_MARK).toBe(0x74636370)
    expect(TOUCH_SOURCE).toContain('.eventSourceUserData) == mark { return }')
  })
})
