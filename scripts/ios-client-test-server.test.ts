import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Every thread the iOS test server seeds must have an id of its own: the
// registry refuses a taken id, and one collision keeps the server from
// booting (the live suite and the simulator proof fail with it). The seeds
// are top-level statements of a script, so the check reads the source: each
// creation call (`make('x'`, `makeTyped('x'`, `agent('x'`, `create({ id: 'x'`)
// by its literal, or by the `THREAD_X = 'x'` constant it names.
const source = readFileSync(resolve(import.meta.dirname, 'ios-client-test-server.ts'), 'utf8')

function seededIds(text: string): string[] {
  const constants = new Map<string, string>()
  for (const m of text.matchAll(/export const (THREAD_[A-Z0-9_]+) = '([^']+)'/g)) constants.set(m[1]!, m[2]!)
  const ids: string[] = []
  const creation = /\b(?:make|makeTyped|agent)\(\s*(?:'([^']+)'|(THREAD_[A-Z0-9_]+))|\bcreate\(\{\s*id:\s*(?:'([^']+)'|(THREAD_[A-Z0-9_]+))/g
  for (const m of text.matchAll(creation)) {
    const literal = m[1] ?? m[3]
    const constant = m[2] ?? m[4]
    if (literal) ids.push(literal)
    else if (constant) ids.push(constants.get(constant) ?? constant)
  }
  return ids
}

describe('the iOS test server seeds', () => {
  it('use every thread id once', () => {
    const ids = seededIds(source)
    expect(ids.length).toBeGreaterThan(40)
    const seen = new Map<string, number>()
    for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1)
    const twice = [...seen].filter(([, n]) => n > 1).map(([id]) => id)
    expect(twice).toEqual([])
  })
  it('seed the ids the fleet codes against', () => {
    const ids = new Set(seededIds(source))
    for (const id of ['ios-queued', 'ios-stopped', 'ios-master', 'ios-master-paused', 'ios-project-plan', 'ios-notes-five', 'ios-notes-two', 'ios-notices', 'ios-failures', 'ios-preamble', 'ios-resources', 'ios-pinned-account', 'ios-meta', 'ios-xhost', 'ios-computer-held', 'ios-computer-confirm', 'ios-computer-away'])
      expect(ids.has(id), id).toBe(true)
  })
  it('creates the master before the oldest seeded timeline fact', () => {
    const masterAge = source.match(/UPDATE sessions SET created_at.*\.run\(Date\.now\(\) - (\d+) \* 3_600_000, 'ios-master'\)/)
    const factAges = [...source.matchAll(/^boardFact\((?:THREAD_MASTER|'')\s*, (\d+) \* HOUR/gm)].map((match) => Number(match[1]))
    expect(factAges.length).toBeGreaterThan(0)
    expect(Number(masterAge?.[1])).toBeGreaterThan(Math.max(...factAges))
  })
  it('/ask raises a held computer step on Run now and Skip', () => {
    expect(source).toMatch(/body\.kind === 'run-skip'[\s\S]{0,400}runSkipAsk\(requestId, requestId\)/)
  })
  it('the regex reads a creation of each shape', () => {
    expect(seededIds("make('a', {})\nmakeTyped(THREAD_B, 'chat')\nexport const THREAD_B = 'b'\nagent('c', 'explorer')\nserver.registry.create({ id: 'd', x: 1 })\ncreate({ id: THREAD_B })")).toEqual(['a', 'b', 'c', 'd', 'b'])
  })
})

describe('the board proof', () => {
  it('seeds the live Search offline command under the id its output uses', () => {
    const seed = source.split("await nightThread(NIGHT_SEARCH, 'Search offline'")[1]?.split('// Waiting:')[0]
    expect(seed).toContain("type: 'background-tasks'")
    expect(seed).toContain('id: `call:${nightSuite.callId}`')
    expect(seed).toContain('foreground: true')
  })

  it('shows each master once by starting the board fixture without relayed hosts', () => {
    const local = readFileSync(resolve(import.meta.dirname, 'ios-sim-proof-local.ts'), 'utf8')
    expect(local).toContain("process.env.TC_PROOF_SET === 'board' ? { TC_TEST_NO_RELAY: '1' }")
  })

  it('keeps the three comparison shots at accessibility-large when the largest size is requested', () => {
    const proof = readFileSync(resolve(import.meta.dirname, 'ios-sim-proof.sh'), 'utf8')
    const comparison = proof.split('if [ "$A11Y_SIZE" = accessibility-extra-extra-extra-large ]; then')[1]?.split('  fi')[0]
    expect(comparison).toContain('content_size accessibility-large')
    for (const shot of ['night-board-a11y-large', 'night-work-a11y-large', 'held-board-a11y-large']) {
      expect(comparison).toContain(shot)
    }
  })

  it('uses the board’s Tests name in both the Publish request and its proof notice', () => {
    const proof = readFileSync(resolve(import.meta.dirname, 'ios-sim-proof.sh'), 'utf8')
    const title = 'Press Publish once the tests pass'
    expect(source).toContain(`title: '${title}'`)
    expect(proof).toContain(`TC_NOTIFY="Ship the stats pipeline|0|${title}"`)
  })

  it('uses the acting pairing when it can show Mark seen', () => {
    const proof = readFileSync(resolve(import.meta.dirname, 'ios-sim-proof.sh'), 'utf8')
    expect(proof).toContain('if [ "$SET" = board ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi')
  })
})

describe('the work set', () => {
  // A relayed host is this server under another id: it would list the same Outbox once per host.
  it('plays the recorded box stream for a thread the video set names, and lists it as driven', () => {
    expect(source).toContain("case '/video': {")
    expect(source).toContain('server.video.rpc.addSource(')
    expect(source).toContain('server.computer.rpc.setBox(')
    expect(source).toContain("scripts/fixtures/ios-test-server/box-stream.nsl1")
  })

  it('seeds no relayed hosts', () => {
    expect(source).toContain("const relayed = process.env.TC_TEST_NO_RELAY === '1' ? [] : relaySeed")
    expect(source).toMatch(/hosts: relayed\n/)
    const local = readFileSync(resolve(import.meta.dirname, 'ios-sim-proof-local.ts'), 'utf8')
    // The work, video, digest, work-perf and send sets' server: add-ons in process, no relayed hosts, its own userData and Work root (workEnv).
    expect(local).toContain("TC_PROOF_SET === 'work' || process.env.TC_PROOF_SET === 'video' || digest || workPerf || sendSet ? workEnv() : {}")
    expect(local).toMatch(/function workEnv\(\)[\s\S]*TC_TEST_ADDONS: '1', TC_TEST_NO_RELAY: '1'[\s\S]*TEMP_CODE_USER_DATA: data, TEMP_CODE_WORK_ROOT: root/)
  })
})
