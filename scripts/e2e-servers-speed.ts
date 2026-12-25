/**
 * How fast Servers is, against its budgets and against plain OpenSSH (docs/agents/servers.md "15. Speed"):
 *
 *   bun scripts/e2e-servers-speed.ts [--only keys,window,beside,open,commands,fifty,files,copies,small,rest,busy,memory] [--rounds 3]
 *                                    [--old <folder of another checkout>] [--away 0,40,150] [--judge] [--json <file>]
 *
 * Throwaway sshds near, 40 ms and 150 ms away; the service in a process of its own, Docket's end with the window's
 * sockets in another, the app's own ServerTerminal in headless Chrome, and `ssh`, `scp` and `sftp` beside them on the
 * same links. With `--old` the other checkout's code runs in turns with this one's, so a busy machine slows both. Each
 * line gives the median and the 95th centile, the lowest and the highest median of the rounds, and the machine's load
 * while it ran.
 *
 * `--judge` is `bun run perf --family servers`: it fails only on what load cannot cause (perf/servers.ts).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { FileList, RunsStarted, ServerRun, ServerTransfer } from '../src/shared/contract-servers'
import { openPageBrowser, type PageBrowser } from './lib/pageShots'
import { delayProxy, startTestSshd, type TestSshd } from './lib/testSshd'
import { at, judge, type Seen } from './perf/servers'
import { bareEcho, docketEcho, make, openSshEcho, options, pressed, root, run, sftp, sharedSsh, Side, ssh, sshPrompt, time, wait, type Cost, type Echo, type Files, type Memory } from './servers-speed/side'

const { values } = parseArgs({
  options: { only: { type: 'string' }, rounds: { type: 'string', default: '3' }, old: { type: 'string' }, judge: { type: 'boolean' }, json: { type: 'string' }, mb: { type: 'string', default: '200' }, away: { type: 'string', default: '0,40,150' } }
})
const only = values.only?.split(',') ?? (values.judge ? ['keys', 'open', 'commands', 'fifty', 'rest', 'memory'] : null)
const part = (name: string): boolean => !only || only.includes(name)
const AWAY = values.away.split(',').map(Number)
const ROUNDS = Number(values.rounds)
const MB = Number(values.mb)
const dir = mkdtempSync(join(tmpdir(), 'servers-speed-'))
const stops: (() => unknown)[] = []
const SSH = 'OpenSSH'
/** What he looks at for an evening: 6,000 lines of 76 letters. */
const EVENING = 'seq -f "%05g the quick brown fox jumps over the lazy dog and runs on for a while" 1 6000\r'

const seen: Seen = new Map()
const load = (): number => Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0])
const log = (words: string): void => console.error(`${new Date().toISOString().slice(11, 19)} ${words} (load ${load()})`)
function say(what: string, whose: string, round: number, samples: number[], unit = 'ms'): void {
  const row = seen.get(what) ?? { unit, by: new Map<string, number[][]>(), load: [] }
  seen.set(what, row)
  const rounds = row.by.get(whose) ?? []
  row.by.set(whose, rounds)
  rounds[round] = [...(rounds[round] ?? []), ...samples]
  row.load.push(load())
}
function table(): string {
  const n = (x: number): string => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1))
  const lines: string[] = []
  for (const [what, { unit, by, load }] of seen) {
    lines.push(`${what}  [load ${n(Math.min(...load))}–${n(Math.max(...load))}]`)
    for (const [whose, rounds] of by) {
      const all = rounds.flat()
      const mid = rounds.flatMap((r) => (r?.length ? [at(r, 0.5)] : []))
      lines.push(`    ${whose.padEnd(10)}${n(at(all, 0.5)).padStart(8)} /${n(at(all, 0.95)).padStart(8)} ${unit.padEnd(5)} rounds ${n(Math.min(...mid))}–${n(Math.max(...mid))}  (${all.length})`)
    }
  }
  return lines.join('\n')
}

interface Line {
  away: number
  port: number
  name: string
}
interface Turn {
  side: Side
  round: number
  /** plain SSH is measured once a round, in the first turn */
  first: boolean
  say(what: string, samples: number[], unit?: string): void
}
const named = (away: number): string => (away ? `, ${away} ms away` : ', near')
const login = (s: TestSshd): { user: string; userKey: string } => ({ user: s.user, userKey: s.userKey })

async function main(): Promise<void> {
  const near = await startTestSshd()
  const loud = await startTestSshd()
  stops.push(() => near.stop(), () => loud.stop())
  const lines: Line[] = []
  for (const away of AWAY) {
    const proxy = away ? await delayProxy(near.port, away / 2) : null
    if (proxy) stops.push(() => proxy.stop())
    lines.push({ away, port: proxy?.port ?? near.port, name: `at${away}` })
  }
  const sides: [string, Files][] = []
  for (const [whose, tree] of [...(values.old ? [['old', resolve(values.old)]] : []), ['new', root]] as [string, string][])
    sides.push([whose, await make(tree, { host: join(dir, `${whose}.cjs`), page: join(dir, `page-${whose}`) }, part('window') || part('beside'))])
  const servers = [...lines.map((l) => ({ name: l.name, port: l.port, ...login(near) })), { name: 'loud', port: loud.port, ...login(loud) }]
  let turns = 0
  /** Every side's turn in each round, another first each time. */
  const each = async (what: (t: Turn) => Promise<void>, on = servers): Promise<void> => {
    for (let round = 0; round < ROUNDS; round++)
      for (const [i, [whose, files]] of (round % 2 ? [...sides].reverse() : sides).entries()) {
        const side = await Side.open(files, whose, join(dir, `${turns++}.sock`), on)
        try {
          await what({ side, round, first: i === 0, say: (w, samples, unit) => say(w, whose, round, samples, unit) })
        } finally {
          await side.close()
        }
      }
  }

  /** Every side up at once, so that one act of each follows the other's: minutes apart, the machine is another one. */
  const abreast = async (what: (order: (n: number) => Turn[], round: number) => Promise<void>, on = servers): Promise<void> => {
    for (let round = 0; round < ROUNDS; round++) {
      const all: Turn[] = []
      try {
        for (const [i, [whose, files]] of sides.entries()) all.push({ side: await Side.open(files, whose, join(dir, `${turns++}.sock`), on), round, first: i === 0, say: (w, samples, unit) => say(w, whose, round, samples, unit) })
        await what((n) => (n % 2 ? all.toReversed() : all), round)
      } finally {
        for (const { side } of all) await side.close()
      }
    }
  }

  if (part('keys')) {
    log('keys')
    await each(async ({ side, round, first }) => {
      for (const { away, port, name } of lines) {
        const all: [string, Echo][] = [[side.whose, await docketEcho(side, name)], ['ssh2', await bareEcho(near, port)]]
        if (first) all.push([SSH, await openSshEcho(near, port)])
        for (const [who, ms] of await pressed(all, 60)) say(`a key to its echo${named(away)}`, who, round, ms.map((m) => m - away))
        for (const [, e] of all) e.close()
      }
      if (lines[0]!.away) return
      for (const [name, words] of [['loud', 'ten others print on another server'], [lines[0]!.name, 'ten others print on the same server']] as const) {
        const ids = await side.flood(name, 10)
        const all: [string, Echo][] = [[side.whose, await docketEcho(side, lines[0]!.name)], ['ssh2', await bareEcho(near, near.port)]]
        for (const [who, ms] of await pressed(all, 60)) say(`a key to its echo, ${words}`, who, round, ms)
        for (const [, e] of all) e.close()
        for (const id of ids) await side.shut(id)
      }
    })
  }

  if (part('window') || part('beside')) {
    log('window')
    const browser = await openPageBrowser()
    stops.push(() => browser.close())
    await each(async (t) => {
      const { side } = t
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 2, mobile: false })
      await browser.send('Page.navigate', { url: `http://127.0.0.1:${side.host.port}/` })
      await wait(1_500)
      if (part('window')) for (const { away, name } of lines) t.say(`a key to the screen${named(away)}`, await typed(browser, side, name, away, [], true))
      const ids = await side.flood('loud', 10)
      if (part('window')) t.say('a key to the screen, ten others print behind it', await typed(browser, side, lines[0]!.name, lines[0]!.away, ids, false))
      t.say('a key to the screen, ten others print beside it', await typed(browser, side, lines[0]!.name, lines[0]!.away, ids, true))
      for (const id of ids) await side.shut(id)
    })
  }

  if (part('open')) {
    log('open')
    await abreast(async (order, round) => {
      for (const { away, port, name } of lines) {
        const shared = await sharedSsh(near, port, join(dir, `m${away}`))
        for (let i = 0; i < 5; i++) {
          for (const { side, say: tell } of order(i)) {
            await side.call('servers.disconnect', { id: side.id(name) })
            const a = await prompt(side, name)
            tell(`the first terminal of a server, to its prompt${named(away)}`, [a.ms])
            const b = await prompt(side, name)
            tell(`a second one on it${named(away)}`, [b.ms])
            for (const x of [a, b]) await side.shut(x.id)
          }
          say(`the first terminal of a server, to its prompt${named(away)}`, SSH, round, [await sshPrompt(['-tt', ...ssh(near, port)])])
          say(`a second one on it${named(away)}`, SSH, round, [await sshPrompt([...shared.args, '-tt', 'x'])])
        }
        shared.stop()
      }
    })
    await each(async (t) => {
      const { side } = t
      // back to one that printed all evening, as a window is after a sleep: near, and over a tunnel like his
      const { id } = await side.open(lines[0]!.name)
      await side.type(id, EVENING)
      for (let i = 0; i < 200 && !(await side.call<{ text: string }>('servers.terminal.text', { terminalId: id })).text.includes('06000 the'); i++) await wait(50)
      await wait(3_000)
      const tunnel = await delayProxy(side.host.port, 12, 1_250_000)
      for (let i = 0; i < 5; i++)
        for (const [words, port] of [['near', side.host.port], ['over 24 ms and 10 Mbit', tunnel.port]] as const) {
          let size = 0
          const ms = await time(async () => {
            const w = await side.watch(id, port)
            await new Promise<void>((r) => w.on((f) => {
              if (f.type !== 'screen') return
              size = f.codes.length
              r()
            }))
            w.close()
          })
          t.say(`back to an open terminal of 5,000 lines, ${words}`, [ms])
          t.say('  what is sent for it', [size / 1024], 'kB')
        }
      await tunnel.stop()
    })
  }

  if (part('commands')) {
    log('commands')
    const command = async (side: Side, name: string): Promise<void> => {
      const r = await side.call<ServerRun>('servers.run', { serverId: side.id(name), command: 'echo hi' })
      const got = await side.call<{ text: string }>('servers.run.output', { runId: r.id, waitMs: 30_000 })
      if (!got.text.includes('hi')) throw new Error('the command said nothing')
    }
    await abreast(async (order, round) => {
      for (const { away, port, name } of lines) {
        for (let i = 0; i < 5; i++) {
          for (const { side, say: tell } of order(i)) {
            await side.call('servers.disconnect', { id: side.id(name) })
            tell(`a command on a server with no connection${named(away)}`, [await time(() => command(side, name))])
          }
          say(`a command on a server with no connection${named(away)}`, SSH, round, [await time(() => run('ssh', [...ssh(near, port), 'echo hi']))])
        }
        const shared = await sharedSsh(near, port, join(dir, `c${away}`))
        for (let i = 0; i < 25; i++) {
          for (const { side, say: tell } of order(i)) tell(`a command on an open connection${named(away)}`, [await time(() => command(side, name))])
          say(`a command on an open connection${named(away)}`, SSH, round, [await time(() => run('ssh', [...shared.args, 'x', 'echo hi']))])
        }
        shared.stop()
      }
    })
  }

  if (part('fifty')) {
    for (const { away, port } of lines) {
      log(`fifty${named(away)}`)
      const many = Array.from({ length: 50 }, (_, i) => ({ name: `s${i}`, port, ...login(near) }))
      await abreast(async (order, round) => {
        const all = (side: Side, atOnce: number): Promise<number> =>
          time(async () => {
            const { set } = await side.call<RunsStarted>('servers.run.each', { serverIds: many.map((m) => side.id(m.name)), command: 'echo hi', atOnce })
            for (;;) {
              const runs = (await side.state()).runs.filter((r) => r.set === set)
              const bad = runs.find((r) => r.endedAt !== null && r.state !== 'done')
              if (bad) throw new Error(bad.error ?? 'a command failed')
              if (runs.every((r) => r.endedAt !== null)) return
              await wait(5)
            }
          })
        for (const { side, say: tell } of order(round)) {
          await side.host.ask('cost')
          tell(`one command on 50 servers, none connected, 50 at once${named(away)}`, [await all(side, 50)])
          const cold = await side.host.ask<Cost>('cost')
          tell(`  what Docket is told of it${named(away)}`, [cold.pushed / 1024], 'kB')
          tell(`  in how many pushes${named(away)}`, [cold.pushes], '')
        }
        for (let i = 0; i < 5; i++) for (const { side, say: tell } of order(i)) tell(`the same, all connected, 5 at once${named(away)}`, [await all(side, 5)])
        say(`one command on 50 servers, none connected, 50 at once${named(away)}`, SSH, round, [await time(() => Promise.all(many.map(() => run('ssh', [...ssh(near, port), 'echo hi']))))])
      }, many)
    }
  }

  if (part('files')) {
    log('files')
    const folder = join(near.dir, 'ten-thousand')
    mkdirSync(folder)
    for (let i = 0; i < 10_000; i++) writeFileSync(join(folder, `file-${String(i).padStart(5, '0')}.log`), '')
    await each(async (t) => {
      const { side, round, first } = t
      for (const { away, port, name } of lines) {
        const serverId = side.id(name)
        await side.call('servers.test', { id: serverId })
        const page = (next?: string | null): Promise<FileList> => side.call('servers.files.list', { serverId, folder, pages: true, ...(next ? { next } : {}) })
        for (let i = 0; i < 4; i++) {
          let rows = 0
          const from = performance.now()
          let got = await page()
          t.say(`a folder of 10,000 files: its first rows${named(away)}`, [performance.now() - from])
          for (rows += got.files.length; got.next; rows += got.files.length) got = await page(got.next)
          t.say(`a folder of 10,000 files, whole${named(away)}`, [performance.now() - from])
          if (rows !== 10_000) throw new Error(`${rows} files were listed`)
          if (first) say(`a folder of 10,000 files, whole${named(away)}`, SSH, round, [await time(() => sftp(near, port, `ls -ln ${folder}`))])
        }
      }
    })
    rmSync(folder, { recursive: true })
  }

  if (part('copies') || part('small')) await copies(near, lines, each)

  if (part('rest') || part('busy')) {
    log('rest')
    const away = lines.find((l) => l.away === 40) ?? lines[0]!
    const many = Array.from({ length: 200 }, (_, i) => ({ name: `s${i}`, port: i % 2 ? away.port : near.port, ...login(near) }))
    await abreast(async (order) => {
      const all = order(0)
      const mb = async (of: Side['service']): Promise<number> => (await of.ask<Memory>('memory')).given / 1024 / 1024
      for (const { side, say } of all) say('200 saved: memory of the service', [await mb(side.service)], 'MB')
      const ids = await Promise.all(
        all.map(async ({ side }) => {
          await Promise.all(many.slice(0, 50).map((m) => side.call('servers.test', { id: side.id(m.name) })))
          const opened: string[] = []
          for (let i = 0; i < 10; i++) opened.push((await side.open(`s${i}`)).id)
          return opened
        })
      )
      await wait(5_000)
      for (const { side, say } of all) {
        say('200 saved, 50 connected, ten terminals: memory of the service', [await mb(side.service)], 'MB')
        say("200 saved, 50 connected, ten terminals: memory of Docket's end alone", [await mb(side.host)], 'MB')
      }
      // what each costs in the very same moments
      const cost = async (ms: number, words: (t: Turn, service: Cost, host: Cost) => void): Promise<void> => {
        const ask = (): Promise<[Cost, Cost][]> => Promise.all(all.map(({ side }) => Promise.all([side.service.ask<Cost>('cost'), side.host.ask<Cost>('cost')])))
        await ask()
        await wait(ms)
        for (const [i, [service, host]] of (await ask()).entries()) words(all[i]!, service, host)
      }
      if (part('rest')) await cost(60_000, ({ say }, service, host) => {
        say('at rest for a minute: rows written', [service.writes], '')
        say('at rest for a minute: pushes', [host.pushes], '')
        say('at rest for a minute: pushed', [host.pushed / 1024], 'kB')
        say('at rest: processor of the service', [service.cpu], '%')
        say("at rest: processor of Docket's end", [host.cpu], '%')
      })
      for (const [i, { side }] of all.entries()) for (const id of ids[i]!) await side.type(id, 'while :; do seq 1 200; sleep 0.05; done\r')
      await wait(2_000)
      await cost(30_000, ({ say }, service, host) => {
        say('ten programs print steadily: processor of the service', [service.cpu], '%')
        say("ten programs print steadily: processor of Docket's end", [host.cpu], '%')
        say('ten programs print steadily: rows written in 30 s', [service.writes], '')
        say('ten programs print steadily: pushes in 30 s', [host.pushes], '')
      })
    }, many)
  }

  if (part('memory')) {
    log('memory')
    await each(async ({ side, say }) => {
      const mb = 1024 * 1024
      say('nothing open: memory of the service', [(await side.service.ask<Memory>('memory')).given / mb], 'MB')
      // what a first use costs once is not counted as a terminal's
      await side.shut((await side.open('at0')).id)
      const before = await side.service.ask<Memory>('memory')
      for (let i = 0; i < 30; i++) await side.type((await side.open('at0')).id, EVENING)
      await wait(14_000)
      const after = await side.service.ask<Memory>('memory')
      say('30 terminals of 5,000 lines: held for each', [(after.held - before.held) / mb / 30], 'MB')
      say('30 terminals of 5,000 lines: memory of the service', [after.given / mb], 'MB')
    }, [{ name: 'at0', port: near.port, ...login(near) }])
  }
}

/** A new terminal, until its shell has said something. */
async function prompt(side: Side, name: string): Promise<{ ms: number; id: string }> {
  let id = ''
  const ms = await time(async () => {
    ;({ id } = await side.open(name))
    const w = await side.watch(id)
    await new Promise<void>((r) => w.on((f) => ((f.type === 'output' && f.bytes.length) || (f.type === 'screen' && f.seq > 0)) && r()))
    w.close()
  })
  return { ms, id }
}

/** Sixty keys, from each press to the row that holds its echo, less the network. */
async function typed(browser: PageBrowser, side: Side, name: string, away: number, others: string[], shown: boolean): Promise<number[]> {
  const t = await side.open(name)
  const page = (code: string): Promise<unknown> => browser.eval(code)
  await page(`proof.show(${JSON.stringify([{ id: t.id, shown: true, drive: true }, ...others.map((id) => ({ id, shown, drive: false }))])})`)
  for (let i = 0; i < 100 && !(await page(`proof.text(${JSON.stringify(t.id)})`)); i++) await wait(50)
  await wait(300)
  const press = async (key: string): Promise<void> => {
    // with no code of its own a key goes another way through xterm than a real one does
    const enter = key === '\r' ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 } : { key, code: /[a-z]/.test(key) ? `Key${key.toUpperCase()}` : `Digit${key}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', text: key, ...enter })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
  }
  await browser.send('Input.insertText', { text: "PS1=; stty -icanon; printf '\\xc2\\xa7'; cat >/dev/null" })
  await press('\r')
  await wait(400 + away * 2)
  await page(`proof.time(${JSON.stringify(t.id)})`)
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
  for (let i = 0; i < 60; i++) {
    await press(letters[i % letters.length]!)
    await wait(35 + (i % 7) * 6 + (away > 40 ? 60 : 0))
  }
  await wait(500 + away)
  const got = (await page('proof.keys')) as { at: number; drawn: number | null }[]
  await page('proof.show([])')
  await side.shut(t.id)
  const drawn = got.flatMap((k) => (k.drawn === null ? [] : [k.drawn - k.at - away]))
  if (drawn.length !== 60) throw new Error(`${drawn.length} of 60 keys were drawn`)
  return drawn
}

async function copies(near: TestSshd, lines: Line[], each: (what: (t: Turn) => Promise<void>) => Promise<void>): Promise<void> {
  const from = join(near.dir, 'from')
  mkdirSync(join(from, 'small'), { recursive: true })
  await run('dd', ['if=/dev/urandom', `of=${join(from, 'large')}`, 'bs=1M', `count=${MB}`])
  for (let i = 0; i < 2_000; i++) writeFileSync(join(from, 'small', `f${i}`), `file ${i}\n`.repeat(40))
  let into = 0
  /** Into a new folder, taken away after. */
  const fresh = async (what: (to: string) => Promise<unknown>): Promise<number> => {
    const to = join(near.dir, `to${into++}`)
    mkdirSync(to)
    const ms = await time(() => what(to))
    rmSync(to, { recursive: true })
    return ms
  }
  const rate = (ms: number): number => (MB * 1024 * 1024) / 1000 / ms
  await each(async (t) => {
    const { side, round, first } = t
    type Place = (file: string) => object
    const here: Place = (file) => ({ at: 'computer', env: 'home', file })
    const on = (name: string): Place => (file) => ({ at: 'server', serverId: side.id(name), file })
    const copy = (what: string, a: Place, b: Place): Promise<number> =>
      fresh(async (to) => {
        const { id } = await side.call<ServerTransfer>('servers.transfers.start', { from: [a(join(from, what))], to: b(to) })
        for (;;) {
          const now = (await side.state()).transfers.find((x) => x.id === id)!
          if (now.state === 'done') return
          if (now.state !== 'queued' && now.state !== 'running') throw new Error(now.error ?? now.state)
          await wait(5)
        }
      })
    for (const { away, port, name } of lines) {
      log(`copies${named(away)}, ${side.whose}`)
      await side.call('servers.test', { id: side.id(name) })
      const there = on(name)
      t.say(`one file of ${MB} MB from a server${named(away)}`, [rate(await copy('large', there, here))], 'MB/s')
      t.say(`one file of ${MB} MB to a server${named(away)}`, [rate(await copy('large', here, there))], 'MB/s')
      t.say(`one file of ${MB} MB, that server to another${named(away)}`, [rate(await copy('large', there, on('loud')))], 'MB/s')
      t.say(`one file of ${MB} MB, another server to that${named(away)}`, [rate(await copy('large', on('loud'), there))], 'MB/s')
      t.say(`a folder of 2,000 small files from a server${named(away)}`, [await copy('small', there, here)])
      t.say(`a folder of 2,000 small files to a server${named(away)}`, [await copy('small', here, there)])
      // his keys while a copy fills the same server's line
      const echo = await docketEcho(side, name)
      const during: number[] = []
      let over = false
      const going = copy('large', there, here).finally(() => (over = true))
      while (!over) {
        during.push((await time(echo.press)) - away)
        await wait(10)
      }
      await going
      echo.close()
      t.say(`a key to its echo, a large copy from the same server${named(away)}`, during)
      if (!first) continue
      const far = `${near.user}@127.0.0.1:`
      const scp = (a: string, b: string): Promise<unknown> => run('scp', [...options(near), '-P', String(port), a, b])
      say(`one file of ${MB} MB from a server${named(away)}`, SSH, round, [rate(await fresh((to) => scp(`${far}${from}/large`, to)))], 'MB/s')
      say(`one file of ${MB} MB to a server${named(away)}`, SSH, round, [rate(await fresh((to) => scp(`${from}/large`, `${far}${to}/up`)))], 'MB/s')
      // file by file is thousands of round trips: what a careful hand does is tar through ssh
      const line = `ssh ${ssh(near, port).join(' ')}`
      say(`a folder of 2,000 small files from a server${named(away)}`, 'tar | ssh', round, [await fresh((to) => run('sh', ['-c', `${line} tar -C ${from} -cf - small | tar -C ${to} -xf -`]))])
      say(`a folder of 2,000 small files to a server${named(away)}`, 'tar | ssh', round, [await fresh((to) => run('sh', ['-c', `tar -C ${from} -cf - small | ${line} tar -C ${to} -xf -`]))])
    }
  })
}

let failed = false
try {
  await main()
} catch (err) {
  console.error(err)
  failed = true
} finally {
  console.log(table())
  if (values.json) writeFileSync(values.json, JSON.stringify([...seen].map(([what, r]) => ({ what, unit: r.unit, load: r.load, by: Object.fromEntries(r.by) }))))
  for (const stop of stops.reverse()) await stop()
  rmSync(dir, { recursive: true, force: true })
}
if (values.judge && !failed) {
  console.log('')
  for (const v of judge(seen, 'new')) {
    failed ||= !v.ok
    console.log(`${v.ok ? '  ok  ' : '  OVER'} ${v.id} ${v.words}: ${v.saw === null ? 'not measured' : v.saw.toFixed(1)} of ${v.most} ${v.unit}`)
  }
}
process.exit(failed ? 1 : 0)
