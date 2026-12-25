/**
 * Update all, end to end in one process (plan-CX-KHTVYn5-u K3; docs/agents/releases.md "Update all"). The real pieces
 * with fake installers: the box's FleetWantsBook (fleet/wants.ts) with its own Converge driving a fake deploy; two Macs
 * and a Windows PC, each a Converge over a fake link to the box whose every request and push goes through JSON, as on
 * the wire; each Mac's Docket behind plan one's UpdateIdle (updateIdle.ts) on a fake updater that downloads, waits,
 * installs and "restarts" into a new boot with the new version; agent apps behind K2's HeldUpdates (drivers/heldUpdate.ts)
 * on a fake installer, the PC on Windows rules with a thread mid-turn holding Codex. Nothing real is installed,
 * restarted or reached: no network, no Docket, no box.
 *
 * Checks:
 *  1. one press (the giver's): every online computer reaches the newest, Docket in order (the Macs before the box,
 *     the giver's own Mac last), each item reported and its want cleared;
 *  2. the PC, offline at the press, takes its want when it is back, and Codex waits for its thread there;
 *  3. an own computer's press for the box or the giver is refused; nothing is written;
 *  4. a release that fails on one Mac is held on the other until he presses again, then installs;
 *  5. the wants outlive a restart of the box, and Remove drops the removed computer's.
 * Run: bun scripts/e2e-fleet-update.ts
 */
import type { AgentAppId } from '../src/shared/agentApps'
import type { DoctorReport } from '../src/shared/contract'
import type { FleetWants, WantTarget } from '../src/shared/fleetWant'
import type { HostKind } from '../src/shared/computerKind'
import type { DocketUpdate } from '../src/shared/hostFacts'
import { Converge, type AppsPort, type DocketPort } from '../src/main/server/fleet/converge'
import { FleetWantsBook, type WantReport } from '../src/main/server/fleet/wants'
import { UpdateIdle, type UpdaterPort } from '../src/main/server/updateIdle'
import { HeldUpdates } from '../src/main/server/drivers/heldUpdate'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const log = (m: string): void => console.log(`      ${m}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const wire = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

const memStore = () => {
  const map = new Map<string, string>()
  return { getSetting: (k: string) => map.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? map.delete(k) : map.set(k, v)) }
}

/** The feed's newest release; moved in stage 4. */
let FEED = '1.0.515'
/** The order Docket installed in, by computer. */
const installs: string[] = []

/** A Mac's or PC's Docket: a fake updater the real UpdateIdle drives. `failOnce`: its first install fails. */
class FakeMac {
  version = '1.0.512'
  fact: DocketUpdate | undefined
  boot = 1
  failNext = false
  constructor(readonly id: string) {}
  port(): UpdaterPort {
    return {
      canApply: () => true,
      waiting: () => (this.fact?.phase === 'waiting' ? 'release' : null),
      downloading: () => this.fact?.phase === 'downloading',
      fact: () => this.fact,
      install: () => {
        if (this.fact?.phase !== 'waiting') return false
        if (this.failNext) {
          this.failNext = false
          this.fact = { phase: 'failed', version: FEED, why: 'code signature invalid' }
          return true
        }
        installs.push(this.id)
        this.version = this.fact.version!
        this.fact = undefined
        this.boot++
        return true
      },
      newest: async () => (this.version === FEED ? null : FEED),
      fetch: async (v) => {
        this.fact = { phase: 'downloading', version: v }
        await sleep(5)
        this.fact = { phase: 'waiting', version: v }
        return 'ready'
      },
      restart: () => void this.boot++
    }
  }
}

/** An app on a computer: its installed and newest versions, installed by a fake installer. */
class FakeApps {
  installed: Partial<Record<AgentAppId, string>>
  busy: Partial<Record<AgentAppId, string[]>> = {}
  constructor(apps: Partial<Record<AgentAppId, string>>, readonly newest: Partial<Record<AgentAppId, string>>) {
    this.installed = { ...apps }
  }
  row(id: AgentAppId): DoctorReport {
    const version = this.installed[id]
    if (!version) return { found: false }
    const newest = this.newest[id]
    return { found: true, version, update: { installer: 'npm', ...(newest ? { newest } : {}), behind: !!newest && newest !== version, canUpdate: true } }
  }
  held(platform: NodeJS.Platform): HeldUpdates {
    return new HeldUpdates({
      platform,
      busy: (p) => this.busy[p as AgentAppId] ?? [],
      release: () => {},
      pause: async () => {},
      resume: async () => {},
      update: async (p) => {
        this.installed[p as AgentAppId] = this.newest[p as AgentAppId]
        return this.row(p as AgentAppId)
      },
      row: async (p) => this.row(p as AgentAppId),
      everyMs: 20,
      log: () => {}
    })
  }
  port(platform: NodeJS.Platform): AppsPort {
    const held = this.held(platform)
    return { row: async (id) => this.row(id), update: (id, when) => held.update(id, when) }
  }
}

// ── the box ─────────────────────────────────────────────────────────────
const KINDS: Record<string, HostKind> = { giver: 'giver', mini: 'own', pc: 'own' }
const online = new Set(['giver', 'mini'])
const boxStore = memStore()
const computers = new Map<string, Converge>()
let deploy: { id: string; exit: number | null } | null = null
const boxBook = (): FleetWantsBook =>
  new FleetWantsBook({
    store: boxStore,
    self: 'box',
    kindOf: (id) => KINDS[id] ?? null,
    online: (id) => online.has(id),
    push: (id, frame) => {
      if (online.has(id)) void computers.get(id)?.onPeerPush(wire(frame))
    },
    selfMoved: () => void boxConverge.kick(),
    log: (l) => log(`box: ${l}`)
  })
let book = boxBook()
const boxDocket: DocketPort = {
  target: async (wantId) => (deploy?.id === `fleet-${wantId}` && deploy.exit === 0 ? null : 'master'),
  failure: (wantId) => (deploy?.id === `fleet-${wantId}` && deploy.exit !== null && deploy.exit !== 0 ? { why: 'box-update failed' } : null),
  start: async (_when, wantId) => {
    deploy = { id: `fleet-${wantId}`, exit: null }
    // The fake deploy: done a moment later, as the box comes back.
    setTimeout(() => {
      installs.push('box')
      deploy = { id: `fleet-${wantId}`, exit: 0 }
      void boxConverge.kick()
    }, 30)
    return 'started'
  }
}
const boxApps = new FakeApps({ claude: '2.1.311', muse: '1.4.14' }, { claude: '2.1.320', muse: '1.4.28' })
const boxConverge = new Converge({
  environmentId: 'box',
  store: memStore(),
  boot: 'box-1',
  read: async () => book.list(null, 'box'),
  report: async (r) => book.report('box', r),
  docket: boxDocket,
  apps: boxApps.port('linux'),
  log: (l) => log(`box: ${l}`)
})

// ── each computer, over its link ────────────────────────────────────────
const reports: { from: string; r: WantReport }[] = []
function computer(id: string, mac: FakeMac, apps: FakeApps, platform: NodeJS.Platform): { start: () => Converge } {
  const store = memStore()
  const updateIdle = (): UpdateIdle =>
    new UpdateIdle({ updater: mac.port(), activity: () => ({ threads: 0, bridge: 0, computer: 0, publishing: false, here: false, front: false }), setting: () => false, answerMs: 1, log: () => {} })
  const start = (): Converge => {
    const idle = updateIdle()
    const c = new Converge({
      environmentId: id,
      store,
      boot: `${id}-${mac.boot}`,
      read: async () => (online.has(id) ? wire(book.list(KINDS[id] as 'own', id)) : null),
      report: async (r) => {
        if (!online.has(id)) throw new Error('the box is out of reach')
        reports.push({ from: id, r })
        book.report(id, wire(r))
      },
      docket: {
        target: () => idle.target(),
        failure: () => idle.failure(),
        start: async (when) => {
          const out = await idle.update(when)
          // An idle install's quiet clock is two minutes; the fake one ticks it once the download is in.
          if (when === 'idle') setTimeout(() => void (mac.port().waiting() && mac.port().install()), 20)
          return out === 'current' || out === 'unavailable' ? out : 'started'
        }
      },
      apps: apps.port(platform),
      log: (l) => log(`${id}: ${l}`)
    })
    computers.set(id, c)
    return c
  }
  return { start }
}

const giverMac = new FakeMac('giver')
const miniMac = new FakeMac('mini')
const pcMac = new FakeMac('pc')
const giverApps = new FakeApps({ claude: '2.1.311', codex: '0.40.1' }, { claude: '2.1.320', codex: '0.41.0' })
const miniApps = new FakeApps({ claude: '2.1.311' }, { claude: '2.1.320' })
const pcApps = new FakeApps({ codex: '0.40.1' }, { codex: '0.41.0' })
const giver = computer('giver', giverMac, giverApps, 'darwin')
const mini = computer('mini', miniMac, miniApps, 'darwin')
const pc = computer('pc', pcMac, pcApps, 'win32')

/** A Docket install restarts that computer: its converge starts again with the new boot, as after a relaunch. */
async function settle(rounds = 40): Promise<void> {
  const boots = new Map([...[giverMac, miniMac, pcMac]].map((m) => [m.id, m.boot]))
  for (let i = 0; i < rounds; i++) {
    for (const m of [giverMac, miniMac, pcMac]) {
      if (m.boot !== boots.get(m.id)) {
        boots.set(m.id, m.boot)
        computers.get(m.id)?.stop()
        const c = (m.id === 'giver' ? giver : m.id === 'mini' ? mini : pc).start()
        if (online.has(m.id)) await c.kick()
      }
    }
    await Promise.all([...computers.entries()].filter(([id]) => online.has(id)).map(([, c]) => c.kick()))
    await boxConverge.kick()
    await sleep(15)
  }
}

const press = (targets: WantTarget[], asker = { caller: 'giver' as const, env: 'giver' }): FleetWants => book.run(asker, wire(targets))

async function main(): Promise<void> {
  for (const c of [giver, mini, pc]) c.start()

  console.log('\n── 1. one press, every online computer')
  press([
    { environmentId: 'mini', docket: { when: 'now' }, apps: ['claude', 'codex'] },
    { environmentId: 'pc', docket: { when: 'idle' }, apps: ['codex'] },
    { environmentId: 'box', docket: { when: 'now' }, apps: ['claude', 'muse'] },
    { environmentId: 'giver', docket: { when: 'now' }, apps: ['claude', 'codex'] }
  ])
  let w = book.list('giver', null).wants
  check('the box and the giver wait for the Mac mini; the offline PC holds nobody', !w.mini.gated && !!w.box.gated && !!w.giver.gated)
  await settle()
  check('Docket went in order: the Mac mini, the box, the giver last', installs.join() === 'mini,box,giver', installs.join())
  check('each online computer runs the newest Docket', giverMac.version === FEED && miniMac.version === FEED)
  check('each online computer runs the newest agent apps', giverApps.installed.claude === '2.1.320' && giverApps.installed.codex === '0.41.0' && miniApps.installed.claude === '2.1.320' && boxApps.installed.muse === '1.4.28')
  w = book.list('giver', null).wants
  check('their wants are cleared, the PC\'s waits', !w.mini && !w.giver && !w.box && !!w.pc, Object.keys(w).join())
  check('Codex, absent on the Mac mini, was reported skipped', reports.some((x) => x.from === 'mini' && x.r.item === 'codex' && x.r.outcome === 'skipped'))

  console.log('\n── 2. the PC comes back')
  pcApps.busy.codex = ['thread-1']
  online.add('pc')
  book.presenceMoved()
  await settle(10)
  check('the PC took its Docket on return', pcMac.version === FEED)
  check('on Windows Codex waits for the thread mid-turn', pcApps.installed.codex === '0.40.1' && !!book.list('giver', null).wants.pc?.apps?.includes('codex'))
  pcApps.busy.codex = []
  await settle(10)
  check('and updates once it is done; the want is cleared', pcApps.installed.codex === '0.41.0' && !book.list('giver', null).wants.pc)

  console.log('\n── 3. an own computer\'s press for the box or the giver')
  const before = boxStore.getSetting('fleet.wants')
  let refused = ''
  try {
    press([{ environmentId: 'pc', docket: { when: 'idle' } }, { environmentId: 'box', docket: { when: 'idle' } }], { caller: 'own', env: 'mini' } as never)
  } catch (err) {
    refused = (err as Error).message
  }
  check('refused, all or nothing', /giver or the phone/.test(refused) && boxStore.getSetting('fleet.wants') === before, refused)

  console.log('\n── 4. a release that fails on one Mac is held on the other')
  FEED = '1.0.516'
  miniMac.failNext = true
  press([
    { environmentId: 'mini', docket: { when: 'now' } },
    { environmentId: 'giver', docket: { when: 'now' } }
  ])
  await settle(10)
  const holds = book.list('giver', null).holds
  check('the failure is held with its version and words', holds.length === 1 && holds[0].failedOn === 'mini' && holds[0].version === FEED && holds[0].why === 'code signature invalid', JSON.stringify(holds))
  check('the giver, after it in the order, does not take the held release', giverMac.version === '1.0.515' && !!book.list('giver', null).wants.giver?.docket)
  // Try again: his press names both again, which lifts the hold.
  press([
    { environmentId: 'mini', docket: { when: 'now' } },
    { environmentId: 'giver', docket: { when: 'now' } }
  ])
  await settle(10)
  check('his press again installs it on both, and the hold is gone', miniMac.version === FEED && giverMac.version === FEED && book.list('giver', null).holds.length === 0, `${miniMac.version} ${giverMac.version}`)

  console.log('\n── 5. a restart of the box, and Remove')
  online.delete('pc')
  press([{ environmentId: 'pc', docket: { when: 'idle' } }, { environmentId: 'mini', apps: ['claude'] }], { caller: 'own', env: 'pc' } as never)
  book = boxBook()
  check('the wants outlive a restart of the box', !!book.list('giver', null).wants.pc && !!book.list('giver', null).wants.mini)
  book.drop('pc')
  check('Remove drops its want and the wants it asked for', Object.keys(book.list('giver', null).wants).length === 0)

  for (const c of computers.values()) c.stop()
  boxConverge.stop()
  console.log(`\n${failures ? `${failures} FAILED` : 'all passed'}`)
  process.exit(failures ? 1 : 0)
}

void main()
