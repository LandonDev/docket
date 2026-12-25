import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { PublishRelay, relayCommand } from './publishRelay'

const job = { cwd: '/repo', sha: 'c0ffee0000000000000000000000000000000000', version: '1.0.9', from: '1.0.8' }

describe("the Mac's zip built on this host", () => {
  it("runs the release commit's own script in the checkout, in a scratch folder that goes with it", async () => {
    const runs: { run: string; cwd: string }[] = []
    const lines: string[] = []
    let stopped = 0
    const relay = new PublishRelay({
      shell: (run, cwd, onLine) => (runs.push({ run, cwd }), onLine('relay: uploaded'), { done: Promise.resolve({ code: 1 }), stop: () => void stopped++ })
    })
    const running = relay.start(job, (line) => lines.push(line))
    await running.done
    expect(runs).toEqual([{ run: relayCommand(job), cwd: '/repo' }])
    expect(runs[0].run).toContain(`git show ${job.sha}:scripts/release-relay.ts`)
    expect(runs[0].run).toContain('build --tag v1.0.9 --from 1.0.8 --dir "$d"')
    expect(lines).toEqual(['relay: uploaded', 'relay: this host did not build the zip (exit 1): the Mac sends it whole'])
    running.stop()
    expect(stopped).toBe(1)
  })

  it('stopped, it is over once its command is, and says nothing of a failure', async () => {
    const lines: string[] = []
    let end!: (out: { code: number | null }) => void
    const running = new PublishRelay({ shell: () => ({ done: new Promise((r) => (end = r)), stop: () => {} }) }).start(job, (line) => lines.push(line))
    let over = false
    void running.done.then(() => (over = true))
    running.stop()
    await Promise.resolve()
    expect(over).toBe(false)
    end({ code: 1 })
    await running.done
    expect(lines).toEqual([])
  })

  it('is one command a shell can read, and takes nothing but a release', () => {
    execFileSync('sh', ['-n', '-c', relayCommand(job)])
    for (const bad of [{ sha: 'HEAD' }, { version: '1.0.9; id' }, { from: "1.0.8'" }]) expect(() => relayCommand({ ...job, ...bad })).toThrow('not a release')
  })
})
