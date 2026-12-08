import { describe, expect, it } from 'vitest'
import { headOf, isMcpServer, jobName, programOf, rollUp, vmName, type LoadProc, type RollFacts } from './rollup'

const GB = 1024 * 1024
const proc = (pid: number, ppid: number, args: string, rssKb = 1000, cpuMs: number | null = 0, own = true): LoadProc => ({ pid, ppid, rssKb, cpuMs, start: null, args, own })
const THREADS: Record<string, { title: string; masterId: string | null }> = {
  master: { title: 'Docket Philosophy', masterId: null },
  b3: { title: 'DP B3 See and cut what Docket costs', masterId: 'master' },
  cosmic: { title: 'Fix the mine reset', masterId: null }
}
const facts = (over: Partial<RollFacts> = {}): RollFacts => ({
  server: 1,
  harness: new Map([
    [100, 'b3'],
    [200, 'cosmic'],
    [300, 'master']
  ]),
  marked: new Map(),
  prev: null,
  thread: (id) => THREADS[id] ?? null,
  wholes: { cores: 32, memory: 90 * GB * 1024 },
  ...over
})

/** The box on a busy night, small: the server, three threads, a warm app, an add-on's server and a machine. */
const BOX: LoadProc[] = [
  proc(1, 0, '/usr/lib/electron/electron /srv/app --headless', 900_000),
  proc(10, 1, '/usr/lib/electron/electron --type=utility --utility-sub-type=node.mojom.NodeService', 200_000),
  // A warm agent app: no thread yet.
  proc(50, 1, '/srv/agents/home/.local/bin/claude --output-format stream-json --verbose --input-format stream-json', 240_000),
  // An add-on's stdio server under the add-on host.
  proc(60, 10, 'node /srv/addons/kobra-mcp/index.js --stdio mcp', 90_000),
  // b3: its app, two MCP servers, a typecheck in a Bash call.
  proc(100, 1, '/srv/agents/home/.local/bin/claude --output-format stream-json --verbose --model claude-fable-5-2[1m]', 300_000),
  proc(101, 100, 'npm exec convex@latest mcp start', 76_000),
  proc(102, 101, 'sh -c convex mcp start', 1_000),
  proc(103, 102, 'node /srv/agents/home/.npm/_npx/x/node_modules/.bin/convex mcp start', 137_000),
  proc(104, 100, 'npm exec @heroui/native-mcp@latest', 76_000),
  proc(110, 100, "/bin/bash -c source /x/snapshot.sh && eval 'bun run typecheck > /tmp/tc.log; bunx vitest run src/mcp.test.ts'", 3_000),
  proc(111, 110, 'bun run typecheck', 40_000),
  proc(112, 111, 'node /srv/x/node_modules/.bin/tsc --noEmit -p tsconfig.node.json', 4_200_000),
  // cosmic: its app, a Java build and a dev instance with its browser.
  proc(200, 1, '/x/bin/codex -c skills.config=[] app-server', 220_000),
  proc(210, 200, '/bin/bash -c ./gradlew build', 2_000),
  proc(211, 210, '/usr/lib/jvm/java-21/bin/java -Xmx8g -classpath /x/gradle-launcher.jar org.gradle.launcher.GradleMain build', 8_000_000),
  proc(220, 200, '/bin/zsh -c bun run dev', 2_000),
  proc(221, 220, '/srv/x/node_modules/electron/dist/electron . --remote-debugging-port=9224', 600_000),
  proc(222, 221, '/srv/x/node_modules/electron/dist/electron --type=renderer', 400_000),
  // The master: its app alone.
  proc(300, 1, '/srv/agents/home/.local/bin/claude --output-format stream-json --verbose', 280_000),
  // A machine the keeper started, and a job that outlived its shell with the thread's mark in its environment.
  proc(400, 1, 'qemu-system-x86_64 -name tc-win11-standing,process=tc -m 16G', 12_000_000),
  proc(500, 1, 'node /srv/x/node_modules/vitest/dist/workers/forks.js', 700_000)
]

describe('whose a computer\'s processes are', () => {
  const rolled = rollUp(BOX, facts({ marked: new Map([[500, 'b3']]) }))
  const part = (kind: string) => rolled.parts.find((p) => p.kind === kind)
  const cost = (name: string, thread?: string) => rolled.costs.find((c) => c.name === name && (thread === undefined || c.threadId === thread))

  it('sorts every process of Docket\'s into one kind, and the kinds add up to the whole', () => {
    expect(part('docket')).toMatchObject({ memory: 1_100_000 * 1024, processes: 2 })
    expect(part('harness')).toMatchObject({ memory: (240_000 + 300_000 + 220_000 + 280_000) * 1024, processes: 4 })
    expect(part('helper')).toMatchObject({ memory: (90_000 + 76_000 + 1_000 + 137_000 + 76_000) * 1024, processes: 5 })
    expect(part('job')).toMatchObject({ memory: (3_000 + 40_000 + 4_200_000 + 2_000 + 8_000_000 + 700_000) * 1024, processes: 6 })
    expect(part('instance')).toMatchObject({ memory: (2_000 + 600_000 + 400_000) * 1024, processes: 3 })
    expect(part('vm')).toMatchObject({ memory: 12_000_000 * 1024, processes: 1 })
    expect(rolled.parts.reduce((sum, p) => sum + p.memory, 0)).toBe(rolled.docket.memory)
    expect(rolled.docket.processes).toBe(BOX.length)
  })

  it('names a job by what it runs, never by a word in its shell\'s line, and gives it to its thread and batch', () => {
    expect(cost('Typecheck')).toMatchObject({ kind: 'job', threadId: 'b3', threadTitle: 'DP B3 See and cut what Docket costs', batch: 'Docket Philosophy', memory: (3_000 + 40_000 + 4_200_000) * 1024 })
    expect(cost('Java build')).toMatchObject({ kind: 'job', threadId: 'cosmic', threadTitle: 'Fix the mine reset', memory: 8_002_000 * 1024 })
    expect(cost('Java build')).not.toHaveProperty('batch')
    expect(cost('Dev instance')).toMatchObject({ kind: 'instance', threadId: 'cosmic', memory: 1_002_000 * 1024 })
    // The job that outlived its shell is its thread's by its mark.
    expect(cost('Tests')).toMatchObject({ kind: 'job', threadId: 'b3', memory: 700_000 * 1024 })
  })

  it('says agent apps and MCP servers once each, with how many threads share them', () => {
    expect(cost('Agent apps')).toMatchObject({ kind: 'harness', threads: 3, memory: 1_040_000 * 1024 })
    expect(cost('Agent apps')).not.toHaveProperty('threadId')
    expect(cost('MCP servers')).toMatchObject({ kind: 'helper', threads: 1, memory: 380_000 * 1024 })
    expect(cost('Docket itself')).toMatchObject({ kind: 'docket', memory: 1_100_000 * 1024 })
    expect(cost("Work's Windows VM")).toMatchObject({ kind: 'vm', memory: 12_000_000 * 1024 })
  })

  it('lists the costs worst first', () => {
    expect(rolled.costs.slice(0, 3).map((c) => c.name)).toEqual(["Work's Windows VM", 'Java build', 'Typecheck'])
  })

  it('adds up each thread, and each batch with its master', () => {
    const b3 = rolled.threads.find((t) => t.threadId === 'b3')
    expect(b3).toMatchObject({ title: 'DP B3 See and cut what Docket costs', masterId: 'master', batch: 'Docket Philosophy', memory: (300_000 + 76_000 + 1_000 + 137_000 + 76_000 + 3_000 + 40_000 + 4_200_000 + 700_000) * 1024 })
    expect(rolled.threads[0].threadId).toBe('cosmic')
    expect(rolled.batches).toEqual([{ masterId: 'master', title: 'Docket Philosophy', threads: 2, cpu: null, memory: b3!.memory + 280_000 * 1024 }])
  })

  it('counts CPU from the table before: the cores each kept busy, none for a process it did not hold, none on a first look', () => {
    const now = BOX.map((p) => (p.pid === 112 ? { ...p, cpuMs: 9_000 } : p.pid === 211 ? { ...p, cpuMs: 2_500 } : p.pid === 500 ? { ...p, cpuMs: 400 } : p))
    const timed = rollUp(now, facts({ prev: { cpuMs: new Map([['112', 4_000], ['211', 500]]), elapsedMs: 5_000 } }))
    expect(timed.costs.find((c) => c.name === 'Typecheck')?.cpu).toBe(1)
    expect(timed.costs.find((c) => c.name === 'Java build')?.cpu).toBe(0.4)
    // Not in the table before: it may be new or have been missed, so nothing is claimed for it.
    expect(timed.parts.find((p) => p.kind === 'docket')?.cpu).toBeNull()
    expect(timed.docket.cpu).toBe(1.4)
    expect(rolled.docket.cpu).toBeNull()
    expect(rolled.costs.every((c) => c.cpu === null)).toBe(true)
    // One with hours of CPU behind it that the table before missed claims none either.
    expect(rollUp([proc(1, 0, 'electron', 1000, 9_000_000)], facts({ prev: { cpuMs: new Map(), elapsedMs: 5_000 } })).docket.cpu).toBeNull()
  })

  it('tells a process from a later one given the same pid', () => {
    const later = [{ ...proc(1, 0, 'electron', 1000, 2_000), start: 900 }]
    // The pid's earlier process had used 500 ms: a subtraction would claim 0.3 cores for a process that began since.
    expect(rollUp(later, facts({ prev: { cpuMs: new Map([['1@100', 500]]), elapsedMs: 5_000 } })).docket.cpu).toBeNull()
    expect(rollUp(later, facts({ prev: { cpuMs: new Map([['1@900', 500]]), elapsedMs: 5_000 } })).docket.cpu).toBe(0.3)
  })

  it('reads a server and a job from what runs, never from a file or folder a command names', () => {
    const odd = rollUp(
      [
        proc(1, 0, 'electron'),
        proc(100, 1, 'claude --output-format stream-json'),
        // A direct child of the app that reads a file in a folder named for MCP is no server.
        proc(120, 100, 'tail -f /repo/mcp-tools/output.log', 2_000),
        // A Bash call that follows a typecheck's log is no typecheck: the shell's words name nothing.
        proc(130, 100, '/bin/bash -c tail -f /tmp/typecheck.log', 1_000),
        proc(131, 130, 'tail -f /tmp/typecheck.log', 1_000),
        // A warm agent app on Windows, by its own name.
        proc(140, 1, 'C:\\Users\\him\\AppData\\codex.exe app-server', 50_000)
      ],
      facts({ harness: new Map([[100, 'b3']]) })
    )
    expect(odd.costs.find((c) => c.kind === 'helper')).toBeUndefined()
    // Both are the thread's jobs named for what runs, `tail`: one cost.
    expect(odd.costs.filter((c) => c.kind === 'job').map((c) => [c.name, c.memory])).toEqual([['tail', 4_000 * 1024]])
    expect(odd.costs.find((c) => c.name === 'Agent apps')?.memory).toBe((1000 + 50_000) * 1024)
  })

  it('says a batch only where its master is this host\'s own', () => {
    const far = rollUp(BOX, facts({ thread: (id) => (id === 'master' ? null : (THREADS[id] ?? null)) }))
    expect(far.batches).toEqual([])
    expect(far.costs.find((c) => c.name === 'Typecheck')).not.toHaveProperty('batch')
  })

  it('keeps what is not Docket\'s apart, a cost per program', () => {
    const mac = rollUp([...BOX, proc(900, 1, '/Applications/Xcode.app/Contents/MacOS/Xcode', 3_000_000, 0, false), proc(901, 1, '/usr/bin/java -jar other.jar', 500_000, 0, false), proc(902, 901, '/usr/bin/java -jar worker.jar', 250_000, 0, false)], facts())
    expect(mac.parts.find((p) => p.kind === 'other')).toMatchObject({ memory: 3_750_000 * 1024, processes: 3 })
    expect(mac.costs.find((c) => c.name === 'Xcode')).toMatchObject({ kind: 'other', memory: 3_000_000 * 1024 })
    expect(mac.costs.find((c) => c.name === 'java' && c.kind === 'other')).toMatchObject({ memory: 750_000 * 1024 })
    expect(mac.docket.processes).toBe(BOX.length)
  })

  it('calls a thread the host no longer knows by what it was', () => {
    const gone = rollUp([proc(1, 0, 'electron'), proc(700, 1, 'claude --output-format stream-json'), proc(701, 700, '/bin/bash -c sleep 5')], facts({ harness: new Map([[700, 'gone']]) }))
    expect(gone.threads).toEqual([{ threadId: 'gone', title: 'A thread that has ended', cpu: null, memory: 2000 * 1024 }])
  })
})

describe('the names', () => {
  it('reads what a command line runs: the program, and a runner\'s script or package', () => {
    expect(headOf('/usr/bin/tail -f /tmp/typecheck.log')).toEqual(['tail'])
    expect(headOf('node --conditions node /x/tinypool/dist/entry/process.js')).toEqual(['node', 'node', '/x/tinypool/dist/entry/process.js'])
    expect(headOf('npm exec @heroui/native-mcp@latest')).toEqual(['npm', 'exec', '@heroui/native-mcp@latest'])
    expect(headOf('"C:\\Program Files\\nodejs\\node.exe" server.js')).toEqual(['node', 'server.js'])
  })

  it('reads an MCP server', () => {
    expect(isMcpServer('npm exec convex@latest mcp start')).toBe(true)
    expect(isMcpServer('npm exec @heroui/native-mcp@latest')).toBe(true)
    expect(isMcpServer('node /srv/addons/kobra-mcp/index.js --stdio')).toBe(true)
    expect(isMcpServer('/usr/local/bin/github-mcp-server stdio')).toBe(true)
    expect(isMcpServer('tail -f /repo/mcp-tools/output.log')).toBe(false)
    expect(isMcpServer('cat docs/mcp.md')).toBe(false)
  })

  it('reads a job from what runs', () => {
    expect(jobName('node /x/node_modules/.bin/tsc --noEmit -p tsconfig.web.json')).toBe('Typecheck')
    expect(jobName('node /x/node_modules/vitest/vitest.mjs run src/typecheck.test.ts')).toBe('Tests')
    expect(jobName('node --conditions node /x/tinypool/dist/entry/process.js')).toBe('Tests')
    expect(jobName('node /x/node_modules/.bin/electron-vite build')).toBe('Build')
    expect(jobName('bun scripts/gate.ts --tier commit')).toBe('Gate')
    expect(jobName('bun run ui:preview src/x.tsx#X --shot')).toBe('Previews')
    expect(jobName('/usr/bin/java -jar server.jar')).toBe('Java')
    expect(jobName('tail -f /tmp/typecheck.log')).toBeNull()
    expect(jobName('grep -r vitest /repo/test-data')).toBeNull()
    expect(jobName('sleep 2700')).toBeNull()
  })

  it('reads a program and a machine', () => {
    expect(programOf('/usr/bin/java -jar x')).toBe('java')
    expect(programOf('C:\\Tools\\node.exe x')).toBe('node.exe')
    expect(programOf('"C:\\Program Files\\Tools\\node.exe" x')).toBe('node.exe')
    expect(vmName('qemu-system-x86_64 -name tc-win11,process=tc -m 16G')).toBe('Windows VM')
    expect(vmName('qemu-system-x86_64 -name tc-win11-standing -m 16G')).toBe("Work's Windows VM")
    // Any other machine's own name may say anything: it is not sent.
    expect(vmName('qemu-system-aarch64 -name guest=client-acme-prod,debug-threads=on')).toBe('Virtual machine')
    expect(vmName('qemu-system-x86_64 -m 4G')).toBe('Virtual machine')
  })
})
