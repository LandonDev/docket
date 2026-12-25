import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { leftOutBy, leftOutOf, MAX_NAMES, readLeftOut, writeLeftOut } from './checkpointNames'
import { CheckpointTurns } from './checkpointTurns'
import { ignoredAsk } from './gitops'

const bases: string[] = []
const base = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-cp-names-'))
  bases.push(dir)
  return dir
}
const PATH = process.env.PATH
const limits = { ...ignoredAsk }
afterEach(() => {
  process.env.PATH = PATH
  Object.assign(ignoredAsk, limits)
  for (const dir of bases.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const said = (...names: string[]): Buffer => Buffer.from(names.map((name) => `! ${name}\0`).join(''))
const isIn = (ignored: Buffer, more: string[] = [], prefix = '') => leftOutBy('/nowhere', leftOutOf({ ignored, more, prefix }).there)

describe('the names a send keeps', () => {
  it('knows a name, one below a folder, one spelled another way, and nothing else', async () => {
    const theirs = isIn(said('.env', 'dist/', 'Notes/Été.log', 'a/b.log'), ['inner/'])
    for (const name of ['.env', '.ENV', 'dist/x/y.js', 'notes/e\u0301te\u0301.log', 'a/b.log', 'inner/x']) expect([name, await theirs(name)]).toEqual([name, true])
    for (const name of ['env', 'dist', 'a', 'a/b', 'a/b.log2', 'dist2/x', '']) expect([name, name === 'dist' || (await theirs(name))]).toEqual([name, name === 'dist'])
  })

  it('names them as a project below the top does, all of it where the folder that holds it is ignored', async () => {
    const below = isIn(said('.env', 'app/.env', 'apple/x.log', 'app/web/y.log'), [], 'app/')
    expect(await Promise.all(['.env', 'web/y.log', 'x.log', 'app/.env', 'le/x.log'].map(below))).toEqual([true, true, false, false, false])
    expect(await isIn(said('app/'), [], 'app/web/')('any.txt')).toBe(true)
    expect(await isIn(said('ap'), [], 'app/web/')('any.txt')).toBe(false)
  })

  it('finds each of many, and none that is not there', async () => {
    const names = Array.from({ length: 30_000 }, (_, i) => `logs/part-${i % 90}/entry-${i}.log`)
    const theirs = isIn(said(...names))
    let found = 0
    for (const name of names) if (await theirs(name)) found++
    let wrong = 0
    for (let i = 0; i < 2_000; i++) if (await theirs(`src/new-${i}.ts`)) wrong++
    expect(found).toBe(names.length)
    expect(wrong).toBeLessThan(3)
  })

  it('stops past MAX_NAMES, not at it', () => {
    const names = Array.from({ length: MAX_NAMES }, (_, i) => `${i}`)
    expect(leftOutOf({ ignored: said(...names), more: [] }).there).toBeDefined()
    expect(leftOutOf({ ignored: said(...names, 'x'), more: [] }).there).toBeUndefined()
    expect(leftOutOf({ ignored: said(...names), more: ['x'] }).there).toBeUndefined()
  })

  it('takes nothing from an answer that ends in the middle of a name, or is none of git\'s', () => {
    const whole = said('.env', 'his.log')
    expect(leftOutOf({ ignored: whole.subarray(0, -3), more: [] }).there).toBeUndefined()
    expect(leftOutOf({ ignored: Buffer.concat([whole, Buffer.from('? new.txt\0')]), more: [] }).there).toBeUndefined()
    expect(leftOutOf({ ignored: Buffer.alloc(0), more: [] }).there).toBeDefined()
  })

  it('in a live turn keeps the names of its first message, and not what the turn made since', async () => {
    const first = leftOutOf({ ignored: said('.env'), more: [] }).there
    const live = { there: first, touched: new Set(['made.log']) }
    const theirs = leftOutBy('/nowhere', leftOutOf({ ignored: said('made.log', 'later.log'), more: [], live }).there)
    expect(await Promise.all(['.env', 'later.log', 'made.log'].map(theirs))).toEqual([true, true, false])
    expect(leftOutOf({ ignored: said('x'), more: [], live: { ...live, there: undefined } }).there).toBeUndefined()
  })

  it('is read back only by the send that wrote it, and whole', async () => {
    const dir = base()
    const at = Date.now()
    const { there } = leftOutOf({ ignored: said('.env'), more: [] })
    const count = await writeLeftOut(dir, at, there!)
    expect(await leftOutBy(dir, await readLeftOut(dir, at, count))('.env')).toBe(true)
    expect(await readLeftOut(dir, at + 1, count)).toBeUndefined()
    expect(await readLeftOut(dir, at, count + 1)).toBeUndefined()
    writeFileSync(join(dir, 'there'), readFileSync(join(dir, 'there')).subarray(0, -4))
    expect(await readLeftOut(dir, at, count)).toBeUndefined()
    rmSync(join(dir, 'there'))
    expect(await readLeftOut(dir, at, count)).toBeUndefined()
  })
})

/** The person's ignored file, rewritten in the turn by a shell that also drops the rule for it: git calls it new at the
 *  end, and it is, by its times. Only the names of the message say whose name it is. */
describe.skipIf(process.platform === 'win32')('Undo, when git is asked for the ignored files and', () => {
  const setup = (answer: string) => {
    const at = base()
    const dir = join(at, 'work')
    const bin = join(at, 'bin')
    const asked = join(at, 'asked')
    for (const folder of [dir, bin]) mkdirSync(folder)
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    const git = (...args: string[]) => execFileSync(real, ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' })
    git('init', '-q')
    writeFileSync(join(dir, '.gitignore'), '*.log\n')
    writeFileSync(join(dir, 'a.txt'), 'committed\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
    writeFileSync(join(dir, 'his.log'), 'his\n')
    const shim = join(bin, 'git')
    writeFileSync(shim, `#!/bin/sh\ncase "$*" in *--ignored=matching*) echo asked >> '${asked}'\n${answer.replaceAll('GIT', `'${real}'`)}\nesac\nexec '${real}' "$@"\n`)
    chmodSync(shim, 0o755)
    process.env.PATH = `${bin}${delimiter}${PATH}`
    const store = new CheckpointStore(join(at, 'checkpoints'))
    const turns = new CheckpointTurns({ store, session: () => ({ cwd: dir }), listTracked, inHeadMany, push: () => {} })
    const read = (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null)
    return {
      send: () => turns.ensure('s1', dir),
      asked: () => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').length - 1 : 0),
      /** What is left of a turn after its Undo: his rewritten file, the agent's new one, the committed one it edited. */
      turn: async () => {
        await turns.ensure('s1', dir)
        for (const [name, body] of Object.entries({ 'his.log': 'agent\n', 'new.txt': 'agent\n', 'a.txt': 'agent\n' })) {
          writeFileSync(join(dir, `${name}.tmp`), body)
          renameSync(join(dir, `${name}.tmp`), join(dir, name))
        }
        writeFileSync(join(dir, '.gitignore'), '')
        await turns.observe({ sessionId: 's1', seq: 1, ts: 0, event: { type: 'turn-complete' } })
        const { left } = await store.status('s1', dir)
        await turns.undo('s1')
        return { left: left ?? 0, files: ['his.log', 'new.txt', 'a.txt'].map(read) }
      }
    }
  }
  const sure = { left: 1, files: ['agent\n', null, 'committed\n'] }
  const unsure = { left: 2, files: ['agent\n', 'agent\n', 'committed\n'] }
  const many = (count: number): string => `GIT "$@" || exit 1\nseq -f '! many/%.0f' ${count} | tr '\\n' '\\0'; exit 0`

  it('it answers: the new file goes, his stays', async () => {
    expect(await setup('').turn()).toEqual(sure)
  })
  it('it names as many as are kept, his among them: the same', async () => {
    expect(await setup(many(MAX_NAMES - 1)).turn()).toEqual(sure)
  })
  it('it names one more: every new file is left and counted, and it is not asked again for a while', async () => {
    const t = setup(many(MAX_NAMES))
    expect(await t.turn()).toEqual(unsure)
    await t.send()
    expect(t.asked()).toBe(1)
  })
  it('it takes too long: the same, and the message does not wait for it', async () => {
    ignoredAsk.ms = 200
    const t = setup('exec sleep 30')
    const from = performance.now()
    await t.send()
    expect(performance.now() - from).toBeLessThan(5_000)
    expect(await t.turn()).toEqual(unsure)
    expect(t.asked()).toBe(1)
  })
  it('it says more than there is room for: the same', async () => {
    ignoredAsk.bytes = 100_000
    const t = setup(many(MAX_NAMES))
    expect(await t.turn()).toEqual(unsure)
    await t.send()
    expect(t.asked()).toBe(1)
  })
  it('it fails at the first of two messages into one turn: nothing is known in that turn, and the next one is asked', async () => {
    const t = setup(`[ -e "$0.once" ] || { : > "$0.once"; exit 128; }`)
    await t.send()
    expect(await t.turn()).toEqual(unsure)
    await t.send()
    expect(t.asked()).toBe(3)
  })
  const cuts = {
    'it fails': 'exit 128',
    'it says nothing and ends well': 'exit 0',
    'it is killed half way': `GIT "$@" | head -c -12; kill -9 $$`,
    'its answer ends in the middle of a name': `GIT "$@" | head -c -3; exit 0`
  }
  for (const [what, answer] of Object.entries(cuts)) {
    it(`${what}: every new file is left and counted, and the next message asks again`, async () => {
      const t = setup(answer)
      expect(await t.turn()).toEqual(unsure)
      await t.send()
      expect(t.asked()).toBe(2)
    })
  }
})
