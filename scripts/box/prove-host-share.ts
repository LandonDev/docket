#!/usr/bin/env bun
/**
 * A proof, on a real cgroup v2 tree and without root, that the host keeps its share (docs/box.md "The host keeps its
 * share"). The agents user's own systemd manager is delegated to it, so a transient unit there stands in for
 * temp-code.service:
 *
 *   bun scripts/box/prove-host-share.ts            # both runs, about 40 s, under 1 GB
 *
 * Run `split`: a unit with `Delegate=yes`, `DelegateSubgroup=server`, a 800 MB cap and no swap. Inside it this script
 * is the host: it calls the app's own `setupCgroupSplit`, starts a child through `spawnLowered` that holds memory up
 * to the jobs group's throttle and keeps taking 8 MB more, and for 12 s takes memory itself every 10 ms and times how
 * late each tick is. Run `flat`: the same work in a unit with the throttle on the one group that holds host and child,
 * which is the box before the change. The host's ticks are late only in `flat`.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { placeLowered, setupCgroupSplit, spawnLowered } from '../../src/main/server/childPriority'

const MiB = 1024 ** 2
const CAP = 800 * MiB
const SECONDS = 12
const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch (err) {
    return `(${(err as NodeJS.ErrnoException).code})`
  }
}
const event = (dir: string, key: string): number => Number(new RegExp(`^${key} (\\d+)`, 'm').exec(read(join(dir, 'memory.events')))?.[1] ?? -1)
const stalledMs = (dir: string): number => Math.round(Number(/^some .*total=(\d+)/m.exec(read(join(dir, 'memory.pressure')))?.[1] ?? 0) / 1000)

/** Holds `hold` MB, then takes and drops 8 MB over and over: each take is charged to its group. Prints its group, a child's group, and its laps. */
const HOG = `
import os, sys, time, subprocess
hold = int(sys.argv[1]); secs = float(sys.argv[2])
print('hog-group', open('/proc/self/cgroup').read().strip(), flush=True)
print('hog-child-group', subprocess.run(['cat', '/proc/self/cgroup'], capture_output=True, text=True).stdout.strip(), flush=True)
print('hog-oom', open('/proc/self/oom_score_adj').read().strip(), flush=True)
kept = [bytearray(os.urandom(1024 * 1024)) for _ in range(hold)]
print('hog-holding', hold, flush=True)
laps = 0; end = time.time() + secs
while time.time() < end:
    b = bytearray(8 * 1024 * 1024)
    for i in range(0, len(b), 4096): b[i] = 1
    laps += 1
print('hog-laps', laps, flush=True)
`

async function inside(mode: 'split' | 'flat'): Promise<void> {
  const own = join('/sys/fs/cgroup', /^0::(\/.*)$/m.exec(read('/proc/self/cgroup'))![1])
  console.log(`[${mode}] the host is in ${own}`)
  let hold: number
  let jobs: string | null = null
  if (mode === 'split') {
    const procs = setupCgroupSplit({ log: (line) => console.log(`[split] FAILED WRITE ${line}`) })
    if (!procs) throw new Error('the split did not come on: is the unit delegated, with DelegateSubgroup=server?')
    jobs = dirname(procs)
    console.log(`[split] server: memory.min ${read(join(own, 'memory.min'))} memory.low ${read(join(own, 'memory.low'))} memory.high ${read(join(own, 'memory.high'))} cpu.weight ${read(join(own, 'cpu.weight'))}`)
    console.log(`[split] jobs:   memory.high ${read(join(jobs, 'memory.high'))} memory.max ${read(join(jobs, 'memory.max'))} cpu.weight ${read(join(jobs, 'cpu.weight'))}`)
    // Just under the throttle: each 8 MB lap then crosses it. (A child that holds more than the throttle with no swap
    // to go to stalls outright, at about 620 MB here, and never gets to its laps.)
    hold = Math.round(Number(read(join(jobs, 'memory.high'))) / MiB) - 12
  } else {
    console.log(`[flat] the one group: memory.high ${read(join(own, 'memory.high'))} memory.max ${read(join(own, 'memory.max'))}`)
    hold = Math.round(Number(read(join(own, 'memory.high'))) / MiB) - 40
  }
  const hog = spawnLowered('job')('python3', ['-c', HOG, String(hold), String(SECONDS + 2)], { stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''
  hog.stdout!.on('data', (d: Buffer) => (said += d))
  await new Promise<void>((resolve) => {
    const t = setInterval(() => (said.includes('hog-holding') || hog.exitCode !== null) && (clearInterval(t), resolve()), 50)
  })
  if (hog.exitCode !== null) throw new Error(`the child ended before it held its memory (exit ${hog.exitCode})`)
  // The host's own work: every 10 ms it takes 4 MB (a charge to its group, where a throttle would bite) and times the tick.
  const late: number[] = []
  const end = Date.now() + SECONDS * 1000
  let due = performance.now() + 10
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())))
    const now = performance.now()
    late.push(now - due)
    const b = Buffer.allocUnsafe(4 * MiB)
    for (let i = 0; i < b.length; i += 4096) b[i] = 1
    due = Math.max(due + 10, performance.now())
  }
  await new Promise((r) => hog.on('close', r))
  late.sort((a, b) => a - b)
  const laps = Number(/hog-laps (\d+)/.exec(said)?.[1] ?? -1)
  console.log(`[${mode}] child: ${/hog-group (.*)/.exec(said)?.[1]}; its own child: ${/hog-child-group (.*)/.exec(said)?.[1]}; OOM score ${/hog-oom (.*)/.exec(said)?.[1]} (host ${read('/proc/self/oom_score_adj')})`)
  console.log(`[${mode}] child held ${hold} MB and made ${laps} laps of 8 MB in ${SECONDS + 2} s`)
  console.log(`[${mode}] HOST ticks ${late.length} of ${SECONDS * 100}; late by: median ${late[late.length >> 1].toFixed(1)} ms, p99 ${late[Math.floor(late.length * 0.99)].toFixed(1)} ms, worst ${late.at(-1)!.toFixed(1)} ms`)
  if (jobs) {
    console.log(`[split] times over memory.high: jobs ${event(jobs, 'high')}, server ${event(own, 'high')}; stalled for memory: jobs ${stalledMs(jobs)} ms, server ${stalledMs(own)} ms; OOM kills: jobs ${event(jobs, 'oom_kill')}`)
    // What a move made by the host costs its main thread: the reason the child joins by itself.
    const sleeper = spawnSync('sh', ['-c', 'sleep 5 >/dev/null 2>&1 & echo $!']).stdout.toString().trim()
    const t0 = performance.now()
    placeLowered(Number(sleeper))
    console.log(`[split] a move by the host (one write to cgroup.procs) held its thread ${(performance.now() - t0).toFixed(2)} ms; pid ${sleeper} is now in ${read(`/proc/${sleeper}/cgroup`)}`)
    process.kill(Number(sleeper))
  } else {
    console.log(`[flat] times over memory.high: the one group ${event(own, 'high')}; stalled for memory ${stalledMs(own)} ms`)
  }
}

function outside(): void {
  const bun = process.execPath
  const me = import.meta.path
  const env = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${process.getuid!()}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${process.getuid!()}/bus` }
  const run = (mode: string, props: string[]): void => {
    const args = ['--user', '--quiet', '--wait', '--pipe', '--collect', `--unit=host-share-proof-${mode}-${process.pid}`, '-p', 'MemorySwapMax=0', '-p', `MemoryMax=${CAP}`, '-p', 'RuntimeMaxSec=60', ...props.flatMap((p) => ['-p', p]), `--working-directory=${process.cwd()}`, bun, me, mode]
    const r = spawnSync('systemd-run', args, { env, stdio: 'inherit' })
    if (r.status !== 0) {
      console.error(`${mode}: systemd-run ended with ${r.status ?? r.signal}`)
      process.exitCode = 1
    }
  }
  run('split', ['Delegate=yes', 'DelegateSubgroup=server'])
  // The box before the change: one group for host and child, the throttle on it (600 MB, where the split puts the jobs').
  run('flat', [`MemoryHigh=${600 * MiB}`])
}

const mode = process.argv[2]
if (mode === 'split' || mode === 'flat') await inside(mode)
else outside()
