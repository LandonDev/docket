import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { checkpointRow, RepoCheckpoints } from './checkpointRepos'
import { CheckpointTurns } from './checkpointTurns'

/**
 * git never lists an ignored file, so one the person had, a `.env`, read as made by the agent whose tool had edited
 * it, and Undo deleted it. The look before the tool's write (checkpointTurns.ts `look`) tells the two apart.
 */
const roots: string[] = []
const GLOBAL = process.env.GIT_CONFIG_GLOBAL
afterEach(() => {
  if (GLOBAL === undefined) delete process.env.GIT_CONFIG_GLOBAL
  else process.env.GIT_CONFIG_GLOBAL = GLOBAL
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup(files: Record<string, string> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-ignored-'))
  roots.push(base)
  const dir = join(base, 'work')
  mkdirSync(dir)
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' })
  const write = (name: string, body: string): void => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  git('init', '-q')
  for (const [name, body] of Object.entries({ '.gitignore': '.env*\n*.log\n', 'a.txt': 'committed\n', ...files })) write(name, body)
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const row = { id: 's1', cwd: dir } as SessionMeta
  const start = (): RepoCheckpoints => {
    const turns = new CheckpointTurns({ store, session: (id) => checkpointRow(id, () => row), listTracked, inHeadMany, push: () => {} })
    return new RepoCheckpoints(turns, store, () => row)
  }
  let host = start()
  let seq = 0
  const observe = (event: Parameters<RepoCheckpoints['observe']>[0]['event']) => host.observe({ sessionId: 's1', seq: ++seq, ts: 0, event })
  return {
    base,
    dir,
    git,
    write,
    row,
    read: (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null),
    send: () => host.ensure('s1', dir),
    /** A write tool: the host's look where the driver waits for it, the call's row, the write. */
    tool: async (name: string, body = 'agent\n', { looks = true, at = dir } = {}) => {
      if (looks) await host.beforeWrite('s1', join(at, name))
      await observe({ type: 'tool-call', callId: `c${seq}`, name: 'Write', input: { file_path: join(at, name) } })
      mkdirSync(dirname(join(at, name)), { recursive: true })
      writeFileSync(join(at, name), body)
    },
    end: () => observe({ type: 'turn-complete' }),
    restart: () => void (host = start()),
    shown: async (id = 's1', at = dir) => {
      const { files, left } = await store.status(id, at)
      return { files: files.map((f) => f.relative), left: left ?? 0 }
    },
    undo: (file?: string) => host.undo('s1', file, true),
    manifest: join(base, 'checkpoints', 's1', 'manifest.json')
  }
}

describe("the person's own file that git does not list", () => {
  const ways: Record<string, { file: string; hide: (t: ReturnType<typeof setup>) => void }> = {
    'an ignored .env': { file: '.env', hide: () => {} },
    'one in an ignored folder': { file: '.env.d/x', hide: () => {} },
    'one ignored by .git/info/exclude alone': { file: 'mine.txt', hide: (t) => writeFileSync(join(t.dir, '.git/info/exclude'), 'mine.txt\n') },
    'one ignored by a global list alone': {
      file: 'mine.txt',
      hide: (t) => {
        writeFileSync(join(t.base, 'ignore'), 'mine.txt\n')
        writeFileSync(join(t.base, 'gitconfig'), `[core]\n\texcludesFile = ${join(t.base, 'ignore')}\n`)
        process.env.GIT_CONFIG_GLOBAL = join(t.base, 'gitconfig')
      }
    },
    'one in a repository inside this one': {
      file: 'inner/theirs.txt',
      hide: (t) => {
        mkdirSync(join(t.dir, 'inner'))
        execFileSync('git', ['-C', join(t.dir, 'inner'), 'init', '-q'])
      }
    }
  }
  for (const [what, { file, hide }] of Object.entries(ways)) {
    it(`${what}, edited by the agent, stays for one file and for all, and is counted`, async () => {
      const t = setup()
      hide(t)
      t.write(file, 'his\n')
      await t.send()
      await t.tool(file, 'his, edited\n')
      await t.tool('a.txt')
      await t.end()
      expect(await t.shown()).toEqual({ files: ['a.txt'], left: 1 })
      t.restart()
      await t.undo(file).catch(() => null)
      expect(t.read(file)).toBe('his, edited\n')
      // Over another message too.
      await t.send()
      await t.undo()
      expect([t.read(file), t.read('a.txt')]).toEqual(['his, edited\n', 'committed\n'])
    })
  }

  it('with no look, as from a provider that does not wait, or in a record of a version that never looked, it stays', async () => {
    for (const older of [false, true]) {
      const t = setup()
      t.write('.env', 'his\n')
      await t.send()
      for (const name of ['.env', 'a.txt', 'new.log', 'new.txt']) await t.tool(name, 'agent\n', { looks: false })
      await t.end()
      if (older) {
        const { made: _, ...rest } = JSON.parse(readFileSync(t.manifest, 'utf8')) as Record<string, unknown>
        writeFileSync(t.manifest, JSON.stringify(rest))
        t.restart()
      }
      // new.log may be the person's as well for all anyone knows; new.txt is younger than the message, where a record says when that was.
      expect(await t.shown()).toEqual({ files: older ? ['a.txt'] : ['a.txt', 'new.txt'], left: older ? 3 : 2 })
      await t.undo()
      expect(['.env', 'new.log', 'new.txt', 'a.txt'].map(t.read)).toEqual(['agent\n', 'agent\n', older ? 'agent\n' : null, 'committed\n'])
    }
  })
})

describe("the agent's own file that git does not list", () => {
  it('is still undone: a new ignored one, one in a new ignored folder, one edited again after a restart', async () => {
    const t = setup()
    await t.send()
    for (const name of ['.env', '.env.d/x', 'run.log']) await t.tool(name)
    await t.end()
    t.restart()
    await t.send()
    await t.tool('run.log', 'agent, again\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['.env', '.env.d/x', 'run.log'], left: 0 })
    await t.undo()
    expect(['.env', '.env.d/x', 'run.log'].map(t.read)).toEqual([null, null, null])
  })

  it('and one that becomes ignored, in the turn that made it or in a later one, whoever wrote it', async () => {
    const t = setup()
    await t.send()
    await t.tool('tool.txt')
    t.write('.gitignore', '.env*\n*.log\ntool.txt\n')
    t.write('shell.txt', 'agent\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['.gitignore', 'shell.txt', 'tool.txt'], left: 0 })
    await t.send()
    t.write('.gitignore', '.env*\n*.log\ntool.txt\nshell.txt\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['.gitignore', 'shell.txt', 'tool.txt'], left: 0 })
    await t.undo()
    expect(['tool.txt', 'shell.txt', '.gitignore'].map(t.read)).toEqual([null, null, '.env*\n*.log\n'])
  })

  it('and one its shell made, listed by git, that its tool then edits', async () => {
    const t = setup()
    await t.send()
    t.write('scaffold.txt', 'shell\n')
    await t.tool('scaffold.txt')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['scaffold.txt'], left: 0 })
    await t.undo()
    expect(t.read('scaffold.txt')).toBeNull()
  })
})

it("a committed file told to be assumed unchanged keeps the person's edit, also once git is told to look again", async () => {
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    const t = setup({ 'local.txt': 'committed\n' })
    t.git('update-index', `--${flag}`, 'local.txt')
    t.write('local.txt', 'his\n')
    await t.send()
    await t.tool('local.txt', 'his, edited\n')
    await t.tool('a.txt')
    await t.end()
    expect(await t.shown(), flag).toEqual({ files: ['a.txt'], left: 1 })
    t.git('update-index', `--no-${flag}`, 'local.txt')
    expect(await t.shown(), flag).toEqual({ files: ['a.txt'], left: 1 })
    await t.undo('local.txt').catch(() => null)
    await t.undo()
    expect([t.read('local.txt'), t.read('a.txt')], flag).toEqual(['his, edited\n', 'committed\n'])
  }
})

it('what the agent committed is counted nowhere', async () => {
  const t = setup()
  await t.send()
  await t.tool('new.txt')
  await t.tool('a.txt')
  t.git('add', '-A')
  t.git('commit', '-q', '-m', 'agent')
  await t.end()
  expect(await t.shown()).toEqual({ files: [], left: 0 })
})

it("a repo the thread opened is looked at as well: the person's ignored file there stays, the agent's goes", async () => {
  const t = setup()
  const other = setup()
  other.write('.env', 'his\n')
  t.row.openedRepos = [{ linkId: 'link', cwd: other.dir, mode: 'write', name: 'other', workspaceId: 'w', branch: null } as unknown as NonNullable<SessionMeta['openedRepos']>[number]]
  await t.send()
  await t.tool('.env', 'his, edited\n', { at: other.dir })
  await t.tool('run.log', 'agent\n', { at: other.dir })
  await t.end()
  expect(await t.shown('s1@link', other.dir)).toEqual({ files: ['run.log'], left: 1 })
  await t.undo()
  expect([other.read('.env'), other.read('run.log')]).toEqual(['his, edited\n', null])
})
