import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { qmpKeys, rigSpawn, sleep, startService, tunnel, vm } from '../../../../scripts/lib/winComputerRig'
import { VM_TIER_GATE } from '../work/winvm/gate'
import { cast, makeRig, type Rig } from '../work/outbox/rig'
import { ComputerService } from './service'
import { ComputerSessions } from './sessions'

/**
 * Drags in the Windows VM (docs/computer-protocol.md §29.4.3), in the rig: a
 * Work thread's computer calls on sessions built as the VM's are (`vm: true`,
 * `VM_TIER_GATE`), to tc-computer.exe on tcuser's desktop through the door and
 * the SSH tunnel, as the `windows_*` tools reach the standing VM. The page in
 * Edge has a list reordered only by HTML5 drag and drop (Windows' own drag
 * loop) and two groups moved between only by pointer events, as Discord's role
 * list and channel groups are. Its title says the order, so each case reads
 * the result off the window.
 *
 * Proves: one left_click_drag reorders the list and drops into another group;
 * a drag in steps runs its down, moves and up at the session tier (the Work
 * thread's of 2026-12-03 was refused at its first move: its own held button
 * kept the lock from it) and drops, since a move with the button held travels
 * in paced moves as left_click_drag's does; a drag the person
 * stops mid-move leaves no button down; another session's held button refuses
 * a step with who holds it; a `serve` left by another door that holds the lock
 * is stopped and its button let go. `TC_COMPUTER_EXE` runs it on an older
 * build (/tmp/vmdrag-tc-computer-before.exe refused the first move).
 * Runs only with the rig up: TC_WIN_RIG=1.
 */

const d = process.env.TC_WIN_RIG === '1' ? describe : describe.skip
const GUEST_PORT = 47840
const LOCAL_PORT = 47841
const GUEST_DATA = 'C:\\Users\\tcuser\\AppData\\Local\\Temp\\vm-drag'

const PAGE = `<!doctype html><title>drag</title>
<style>body{font:18px sans-serif;margin:16px} li{padding:10px;margin:4px;border:1px solid #888;width:220px;list-style:none;background:#eef;user-select:none} ul{padding:6px;min-height:50px;border:2px dashed #aaa;width:250px;display:inline-block;vertical-align:top;margin:0 16px 0 0}</style>
<ul id=roles aria-label="Roles"><li draggable=true>Admin</li><li draggable=true>Coordinator</li><li draggable=true>Varsity</li><li draggable=true>Production</li></ul>
<ul id=g1 aria-label="Text Channels"><li>general</li><li>clips</li></ul><ul id=g2 aria-label="Voice Channels"><li>lounge</li></ul>
<script>
let dragged = null
roles.addEventListener('dragstart', (e) => { dragged = e.target; e.dataTransfer.setData('text/plain', e.target.textContent) })
roles.addEventListener('dragover', (e) => e.preventDefault())
roles.addEventListener('drop', (e) => { e.preventDefault(); const t = e.target.closest('li'); if (t && dragged && t !== dragged) roles.insertBefore(dragged, t); show() })
let p = null
for (const g of [g1, g2]) g.addEventListener('pointerdown', (e) => { const li = e.target.closest('li'); if (li) p = { li, x: e.clientX, y: e.clientY, on: false, moves: 0 } })
document.addEventListener('pointermove', (e) => { if (!p) return; if (!p.on && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) p.on = true; if (p.on) { p.moves++; p.over = document.elementFromPoint(e.clientX, e.clientY)?.closest('ul') } })
document.addEventListener('pointerup', () => { if (p && p.on && p.moves >= 3 && p.over && p.over !== roles) p.over.appendChild(p.li); p = null; show() })
const names = (u) => [...u.children].map((l) => l.textContent).join(',')
function show() { document.title = 'R:' + names(roles) + ' G1:' + names(g1) + ' G2:' + names(g2) }
show()
</script>`

d('drags in the Windows VM', () => {
  let rig: Rig
  let service: ComputerService
  let sessions: ComputerSessions
  let ssh: ChildProcess
  let token: string

  const edge = () => {
    vm('ssh', '--ps', 'Stop-Process -Name msedge -Force -ErrorAction SilentlyContinue')
    vm('run-in-session', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', '--no-first-run', '--no-default-browser-check', '--inprivate', '--window-size=900,700', 'file:///C:/Users/tcuser/vm-drag.html')
  }

  beforeAll(async () => {
    rig = await makeRig()
    cast(rig)
    const page = join(rig.dir, 'vm-drag.html')
    writeFileSync(page, PAGE)
    vm('scp', page, 'guest:vm-drag.html')
    edge()
    await sleep(6000)
    token = (await startService(GUEST_PORT)) ?? ''
    expect(token).toBeTruthy()
    ssh = await tunnel(LOCAL_PORT, GUEST_PORT)
    const dataDir = join(rig.dir, 'computer')
    service = new ComputerService({ dataDir, bin: () => 'tc-computer.exe', spawn: rigSpawn(LOCAL_PORT, token, GUEST_DATA, dataDir) })
    rig.thread('t-vm', { scope: 'work', workspaceId: 'ws-purdue' } as never)
    sessions = new ComputerSessions({
      service,
      registry: { get: (id) => rig.sessions.get(id) ?? null, requestApproval: async () => true, awayFor: () => rig.away.enabled },
      store: { getSetting: () => null, setSetting: () => {} } as never,
      dataDir,
      landing: (id) => join(rig.dir, 'landing', id),
      gate: () => VM_TIER_GATE,
      vm: true,
      log: () => {}
    })
  }, 180_000)

  afterAll(async () => {
    ssh?.kill()
    await rig?.close()
  })

  /** A thread's call; one held past 20 s (pending.ts) is read again through computer_result until it answers. */
  const run = async (tool: string, args: Record<string, unknown>) => {
    const ctx = { threadId: 't-vm', permission: () => 'auto' as const }
    let r = await sessions.run(ctx, tool, args)
    for (let id = /computer_result with id "(c\d+)"/.exec(r.body ?? '')?.[1]; id; id = /computer_result with id "(c\d+)"/.exec(r.body ?? '')?.[1])
      r = await sessions.run(ctx, 'computer_result', { id })
    return r
  }
  const read = async () => (await run('computer_observe', { app: 'msedge.exe' })).body ?? ''
  const title = async () => /window "(R:[^"]*?)(?: - |")/.exec(await read())?.[1] ?? ''
  const idOf = (body: string, name: string): number => {
    const lines = body.split('\n').filter((l) => new RegExp(`"${name}"`).test(l) && /\[\d+\]/.test(l))
    return Number(/\[(\d+)\]/.exec(lines.at(-1) ?? '')?.[1])
  }
  const button = async () => (await run('computer_act', { app: 'msedge.exe', action: 'cursor_position' })).steps.join('\n')
  /** A raw step on another session of the same service, as a second thread's would be. */
  const other = async (action: Record<string, unknown>) => {
    const r = (await service.request('action.run', { session: 'other', app: { app: 'msedge.exe' }, action, tiers: ['session'], observe: { mode: 'none' } } as never)) as { step: { status: string } }
    console.log('[other]', action.action, JSON.stringify(r.step).slice(0, 300))
    return r
  }

  it('one left_click_drag reorders a list held by drag and drop alone', async () => {
    const body = await read()
    expect(await title()).toBe('R:Admin,Coordinator,Varsity,Production G1:general,clips G2:lounge')
    const r = await run('computer_act', { app: 'msedge.exe', action: 'left_click_drag', start_element: idOf(body, 'Production'), element: idOf(body, 'Admin') })
    console.log('[reorder]', r.steps.join(' | '), '|| body:', (r.body ?? '').slice(0, 400))
    expect(r.isError).toBe(false)
    expect(await title()).toBe('R:Production,Admin,Coordinator,Varsity G1:general,clips G2:lounge')
    expect(await button()).toMatch(/the left button is up/)
  }, 120_000)

  it('one left_click_drag drops an item into another group', async () => {
    const body = await read()
    const r = await run('computer_act', { app: 'msedge.exe', action: 'left_click_drag', start_element: idOf(body, 'clips'), element: idOf(body, 'Voice Channels'), duration: 0.8, dwell: 0.4 })
    console.log('[group]', r.steps.join(' | '))
    expect(r.isError).toBe(false)
    expect(await title()).toMatch(/G1:general G2:lounge,clips$/)
  }, 120_000)

  it('a drag in steps runs its moves and its up under its own held button, and drops', async () => {
    // the Work thread's split drag of 2026-12-03, on the groups (pointer events): Edge in its own HTML5 drag loop
    // answers no read between steps, so a list held by drag and drop alone takes one left_click_drag
    const body = await read()
    const voice = idOf(body, 'Voice Channels')
    const r = await run('computer_batch', {
      app: 'msedge.exe',
      actions: [
        { action: 'mouse_move', element: idOf(body, 'general') },
        { action: 'left_mouse_down' },
        { action: 'mouse_move', element: voice },
        { action: 'mouse_move', element: voice },
        { action: 'left_mouse_up' }
      ]
    })
    console.log('[steps]', r.steps.join(' | '))
    expect(r.steps.slice(0, 5).every((s) => / · session · /.test(s) && !/failed/.test(s))).toBe(true)
    expect(await button()).toMatch(/the left button is up/)
    // each move with the button down travels (the page drops only after three moves past its threshold, which one
    // jump per move never gave: run 4 of 2026-12-03 left the groups as they were)
    expect(await title()).toMatch(/G1: G2:lounge,clips,general$/)
  }, 120_000)

  it('a drag the person stops mid-move leaves no button down', async () => {
    const body = await read()
    const pending = run('computer_act', { app: 'msedge.exe', action: 'left_click_drag', start_element: idOf(body, 'lounge'), element: idOf(body, 'Text Channels'), duration: 6 })
    await sleep(2500)
    // his own key on the guest's keyboard, as hardware: the person watch stops the step
    await qmpKeys('ctrl')
    const r = await pending
    console.log('[stopped]', r.steps.join(' | '), '|| body:', (r.body ?? '').slice(0, 300))
    expect(r.steps.join('\n')).toMatch(/the person used the PC/)
    expect(await button()).toMatch(/the left button is up/)
    // letting go is a drop: where the pointer was when he stopped it
    console.log('[stopped] title:', await title())
  }, 120_000)

  it("another session's held button refuses a step with who holds it, and frees it once let go", async () => {
    await service.request('session.open', { session: 'other' } as never)
    expect((await other({ action: 'mouse_move', coordinate: [20, 20] })).step.status).toBe('ok')
    expect((await other({ action: 'left_mouse_down' })).step.status).toBe('ok')
    const started = Date.now()
    const refused = await run('computer_act', { app: 'msedge.exe', action: 'left_click', coordinate: [400, 600] })
    console.log('[refused]', refused.steps.join(' | '), Date.now() - started, 'ms')
    expect(refused.steps.join('\n')).toMatch(/another thread has held the left button down there for \d+ s \(it is let go within 30 s\); try again in a moment/)
    expect(Date.now() - started).toBeGreaterThanOrEqual(9_000)
    // not proven: a step waiting for the lock holds its app's action slot, so the holder's own up in the same app
    // waits behind it (app_busy, run 4) until the wait ends; let go once nothing waits
    expect((await other({ action: 'left_mouse_up' })).step.status).toBe('ok')
    const ran = await run('computer_act', { app: 'msedge.exe', action: 'left_click', coordinate: [400, 600] })
    console.log('[ran]', ran.steps.join(' | '))
    expect(ran.steps.join('\n')).not.toMatch(/failed/)
  }, 120_000)

  it("a serve left by another door that holds the lock is stopped, and its button let go", async () => {
    // the lock held as a door's serve from another door would hold it, with its record and its button down
    vm('run-in-session', '%USERPROFILE%\\tc-computer.exe', 'hold-lock', 'session', '120000', 'door')
    await sleep(3000)
    const holders = () => vm('ssh', '-a', '--ps', "@(Get-CimInstance Win32_Process -Filter \"Name='tc-computer.exe'\" | Where-Object { $_.CommandLine -match 'hold-lock' }).Count").stdout.trim()
    expect(holders()).toBe('1')
    const r = await run('computer_act', { app: 'msedge.exe', action: 'left_click', coordinate: [400, 600] })
    console.log('[stale]', r.steps.join(' | '))
    expect(r.steps.join('\n')).not.toMatch(/failed/)
    expect(holders()).toBe('0')
    expect(await button()).toMatch(/the left button is up/)
  }, 120_000)
})
