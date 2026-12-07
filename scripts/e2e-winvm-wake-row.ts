#!/usr/bin/env bun
/**
 * The wake's row line, proven on a scratch STANDING instance (docs/agents/work.md "What a call waits for"): a Work
 * thread's tool call that has to wake the Windows VM says "Waking the Windows VM" on the thread's row while the wake
 * runs, and clears it once the machine is awake; a call that finds it awake says nothing.
 *
 *   1. setup: the disk from the base image, the service copied in, the door knocked;
 *   2. sleep (hibernate);
 *   3. the wake inside `inToolCall`, with a row that records every line it is given: the first line is WAKING_WORDS,
 *      shown before the keeper is awake, the last is null, and the keeper ends awake;
 *   4. a second wake inside `inToolCall` while awake records no line.
 *
 * TEMP_CODE_WINVM_EXE names the tc-computer.exe to copy in. The standing disk is deleted after. It runs only on a
 * scratch machine (`scratchMachineRefusal`):
 *   WINVM_DIR=/tmp/<root> WINVM_TPM_DIR=/tmp/win-vm-tpm-<name> WINVM_SSH_PORT=<port> bun scripts/e2e-winvm-wake-row.ts
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WAKING_WORDS, type WinvmSleepAfter } from '../src/shared/contract-work-winvm'
import { hashFile } from '../src/main/server/work/winvm/index'
import { Keeper } from '../src/main/server/work/winvm/keeper'
import { requireScratchMachine } from '../src/main/server/work/winvm/machine/config'
import { tcComputerExe } from '../src/main/server/work/winvm/serviceBin'
import { SshGuest } from '../src/main/server/work/winvm/sshGuest'
import { StandingMachine } from '../src/main/server/work/winvm/standing'
import { inToolCall, longLine, type CallRow } from '../src/main/server/work/waiting'
import { log } from './lib/winvmProof'

// Before anything else: with WINVM_DIR, WINVM_TPM_DIR or WINVM_SSH_PORT unset the standing machine is the owner's.
requireScratchMachine()

const machine = new StandingMachine('standing')
const guest = new SshGuest(machine.c, machine.p)
const data = mkdtempSync(join(tmpdir(), 'winvm-wake-row-proof-'))
let token: string | null = null
let sleepAfter: WinvmSleepAfter = '30m'
let awakeAt: number | null = null
const keeper = new Keeper({
  machine,
  guest,
  serviceExe: () => tcComputerExe(),
  hashFile,
  token: { get: () => token, set: (t) => (token = t) },
  doorSocket: join(machine.p.run, 'door.sock'),
  sleepAfter: () => sleepAfter,
  setSleepAfter: (v) => (sleepAfter = v),
  points: machine.points(),
  push: (s) => {
    if (s.state === 'awake' && awakeAt === null) awakeAt = Date.now()
    log(`push: ${s.state}${s.step ? ` (${s.step})` : ''}${s.error ? ` error: ${s.error}` : ''}`)
  },
  log
})

interface Shown {
  line: string | null
  at: number
  /** the keeper's state when the row was given the line */
  state: string
}

/** A thread's row that keeps every line it is given. */
function recordingRow(): CallRow & { lines: Shown[] } {
  let now: string | null = null
  const lines: Shown[] = []
  return {
    lines,
    hold(line) {
      now = line
      lines.push({ line, at: Date.now(), state: keeper.state().state })
      log(`row: ${line === null ? '(cleared)' : JSON.stringify(line)} [keeper ${keeper.state().state}]`)
    },
    held: () => now
  }
}

const results: boolean[] = []
function check(ok: boolean, what: string): void {
  results.push(ok)
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`)
}

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 23)

async function main(): Promise<number> {
  if (machine.running()) throw new Error('the scratch standing machine is running already')
  if (machine.hasDisk()) throw new Error('the scratch standing machine has a disk already; this proof starts from none')
  const exe = tcComputerExe()
  if (!exe) throw new Error('no tc-computer.exe (TEMP_CODE_WINVM_EXE)')
  log(`service: ${exe} sha256 ${hashFile(exe).slice(0, 16)}…`)

  let t = Date.now()
  await keeper.setup()
  log(`setup done in ${((Date.now() - t) / 1000).toFixed(0)} s; state ${keeper.state().state}`)

  t = Date.now()
  await keeper.sleep()
  log(`asleep in ${((Date.now() - t) / 1000).toFixed(1)} s; QEMU ${machine.running() ? 'still runs' : 'exited'}; state ${keeper.state().state}`)
  if (keeper.state().state !== 'asleep') throw new Error(`not asleep after sleep: ${keeper.state().state}`)

  // the wake, as a thread's tool call that needs the machine makes it
  const row = recordingRow()
  awakeAt = null
  const began = Date.now()
  await inToolCall({ key: 'proof', row, long: () => longLine('windows_screenshot', clock(began)) }, () => keeper.wake())
  const ended = Date.now()
  log(`woke in ${((ended - began) / 1000).toFixed(1)} s inside the call; awake pushed at ${awakeAt ? clock(awakeAt) : 'never'}`)
  for (const s of row.lines) log(`  recorded ${clock(s.at)} (+${((s.at - began) / 1000).toFixed(1)} s): ${s.line === null ? 'null' : JSON.stringify(s.line)} [keeper ${s.state}]`)

  const first = row.lines[0]
  const last = row.lines.at(-1)
  check(first?.line === WAKING_WORDS, `the first line is ${JSON.stringify(WAKING_WORDS)} (got ${JSON.stringify(first?.line)})`)
  check(!!first && first.state !== 'awake' && awakeAt !== null && first.at <= awakeAt, `it was shown before the keeper was awake (shown with keeper ${first?.state})`)
  check(row.lines.length >= 2 && last?.line === null, `the last line is null (got ${JSON.stringify(last?.line)}, ${row.lines.length} lines)`)
  check(keeper.state().state === 'awake', `the keeper is awake at the end (${keeper.state().state})`)

  // a call that finds the machine awake says nothing on the row
  const again = recordingRow()
  const t2 = Date.now()
  await inToolCall({ key: 'proof', row: again, long: () => longLine('windows_screenshot', clock(t2)) }, () => keeper.wake())
  log(`second wake took ${((Date.now() - t2) / 1000).toFixed(2)} s`)
  check(again.lines.length === 0, `a wake while awake records no line (got ${again.lines.length})`)

  const ok = results.every(Boolean)
  log(ok ? 'PASS: the wake says its line on the row while it runs and clears it once awake' : 'FAIL: see above')
  return ok ? 0 : 1
}

let code = 1
try {
  code = await main()
} catch (e) {
  log(`FAIL: ${e instanceof Error ? e.message : String(e)}`)
} finally {
  keeper.close()
  if (machine.running()) {
    log('shutting the scratch standing machine down')
    await guest.admin('shutdown /s /f /t 0').catch(() => {})
    if (!(await machine.stopped(180_000))) await machine.forceStop()
    await machine.keepTpm().catch(() => {})
  }
  if (!machine.running()) {
    rmSync(machine.c.dir, { recursive: true, force: true })
    rmSync(machine.c.tpmDir, { recursive: true, force: true })
    log('deleted the scratch standing disk and TPM folder')
  }
  rmSync(data, { recursive: true, force: true })
  log(`the scratch standing machine is ${machine.running() ? 'STILL RUNNING' : 'stopped'}`)
}
process.exit(code)
