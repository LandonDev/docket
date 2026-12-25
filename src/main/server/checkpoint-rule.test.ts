import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { CheckpointTurns } from './checkpointTurns'
import * as copiesModule from './undoCopies'

/**
 * Undo's one rule (checkpointSend.ts): a file that was there at the send is the person's. It gets its bytes back where
 * we hold them, else it stays and is counted. Only one known not to have been there then is removed.
 */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const run = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8', stdio: 'pipe' })

/** `below`: the project is a folder below its repository's top. */
function setup({ files = {} as Record<string, string>, below = '', repo = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-rule-'))
  roots.push(base)
  const top = join(base, 'work')
  const dir = join(top, below)
  mkdirSync(dir, { recursive: true })
  const path = (name: string): string => join(dir, name)
  const write = (name: string, body: string): void => {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), body)
  }
  if (repo) {
    run(top, 'init', '-q', '-b', 'main')
    for (const [name, body] of Object.entries({ '.gitignore': '.env\nnode_modules/\ndist/\n*.log\n', 'a.txt': 'committed\n', ...files })) write(name, body)
    run(top, 'add', '-A')
    run(top, 'commit', '-q', '-m', 'init')
  }
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const start = (): CheckpointTurns => new CheckpointTurns({ store, session: () => ({ cwd: dir }), listTracked, inHeadMany, push: () => {} })
  let turns = start()
  let seq = 0
  const observe = (event: Parameters<CheckpointTurns['observe']>[0]['event']) => turns.observe({ sessionId: 's1', seq: ++seq, ts: 0, event })
  const t = {
    base,
    dir,
    store,
    path,
    write,
    git: (...args: string[]) => run(dir, ...args),
    read: (name: string): string | null => (existsSync(path(name)) ? readFileSync(path(name), 'utf8') : null),
    move: (from: string, to: string) => renameSync(path(from), path(to)),
    remove: (name: string) => rmSync(path(name), { recursive: true }),
    send: () => turns.ensure('s1', dir),
    end: () => observe({ type: 'turn-complete' }),
    /** The agent's write tool: the look before it, its row, then a new file renamed onto the name, as the tool does it. */
    tool: async (name: string, body = 'agent\n', { looks = true } = {}): Promise<void> => {
      if (looks) await turns.look('s1', path(name))
      await observe({ type: 'tool-call', callId: `c${seq}`, name: 'Write', input: { file_path: path(name) } })
      write(`${name}.tmp`, body)
      renameSync(path(`${name}.tmp`), path(name))
    },
    /** One turn of the agent's. */
    turn: async (work: () => unknown = () => {}): Promise<void> => {
      await t.send()
      await work()
      await t.end()
    },
    shown: async () => {
      const { files, left } = await store.status('s1', dir)
      return { files: files.map((f) => f.relative), left: left ?? 0 }
    },
    undo: (name?: string) => turns.undo('s1', name),
    manifest: join(base, 'checkpoints', 's1', 'manifest.json'),
    restart: () => void (turns = start())
  }
  return t
}

it('an ordinary turn in a clean repository undoes whole: files edited, made and deleted, by tool and by shell', async () => {
  for (const turns of [1, 2]) {
    const t = setup({ files: { 'b.txt': 'committed\n', 'c.txt': 'committed\n' } })
    for (let n = 1; n <= turns; n++) {
      await t.turn(async () => {
        for (const name of ['a.txt', 'new/tool.txt', 'run.log']) await t.tool(name, `agent ${n}\n`)
        for (const name of ['b.txt', 'new/shell.txt']) t.write(name, `agent ${n}\n`)
        if (n === 1) t.remove('c.txt')
      })
    }
    expect(await t.shown()).toEqual({ files: ['a.txt', 'b.txt', 'c.txt', 'new/shell.txt', 'new/tool.txt', 'run.log'], left: 0 })
    await t.undo()
    expect(['a.txt', 'b.txt', 'c.txt', 'new/tool.txt', 'new/shell.txt', 'run.log'].map(t.read)).toEqual(['committed\n', 'committed\n', 'committed\n', null, null, null])
  }
})

describe("a file of the person's that is moved or removed in the turn", () => {
  it('moved by a shell, one we hold: back under its name, and the moved one stays and is counted', async () => {
    const t = setup()
    t.write('his.txt', 'his\n')
    await t.turn(() => t.move('his.txt', 'moved.txt'))
    expect(await t.shown()).toEqual({ files: ['his.txt'], left: 1 })
    await t.undo()
    expect([t.read('his.txt'), t.read('moved.txt')]).toEqual(['his\n', 'his\n'])
  })

  it('moved by a shell, an ignored one we do not hold: its only copy stays, rewritten or not, for one file and for all', async () => {
    for (const rewritten of [false, true]) {
      const t = setup()
      t.write('.env', 'his\n')
      await t.turn(async () => {
        t.move('.env', 'env.txt')
        if (rewritten) await t.tool('env.txt', 'his, edited\n')
      })
      expect(await t.shown()).toEqual({ files: [], left: 1 })
      await t.undo('env.txt').catch(() => null)
      await t.undo()
      expect(t.read('env.txt')).toBe(rewritten ? 'his, edited\n' : 'his\n')
    }
  })

  it('moved onto a name that was free at the message, one the person had deleted: it stays', async () => {
    const t = setup()
    t.write('.env', 'his\n')
    t.remove('a.txt')
    await t.turn(async () => {
      t.move('.env', 'a.txt')
      await t.tool('a.txt', 'his, edited\n')
    })
    await t.undo()
    expect(t.read('a.txt')).toBe('his, edited\n')
  })

  it('moved onto a committed file: it stays, and the other files go back', async () => {
    const t = setup({ files: { 'b.txt': 'committed\n' } })
    t.write('.env', 'his\n')
    await new Promise((resolve) => setTimeout(resolve, 20))
    await t.turn(() => {
      t.move('.env', 'a.txt')
      t.write('b.txt', 'agent\n')
    })
    expect(await t.shown()).toEqual({ files: ['b.txt'], left: 1 })
    await t.undo()
    expect([t.read('a.txt'), t.read('b.txt')]).toEqual(['his\n', 'committed\n'])
  })

  it('moved onto a file the agent had changed, or made, in an earlier turn: it stays', async () => {
    const t = setup()
    for (const name of ['x.log', 'y.log', 'z.log']) t.write(name, `his ${name}\n`)
    t.write('held.txt', 'his\n')
    await t.turn(async () => {
      await t.tool('a.txt')
      await t.tool('new.txt')
      await t.tool('held.txt')
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    await t.turn(() => {
      t.move('x.log', 'a.txt')
      t.move('y.log', 'new.txt')
      t.move('z.log', 'held.txt')
    })
    expect(await t.shown()).toEqual({ files: [], left: 3 })
    await t.undo()
    expect(['a.txt', 'new.txt', 'held.txt'].map(t.read)).toEqual(['his x.log\n', 'his y.log\n', 'his z.log\n'])
  })

  it('copied and then removed, an ignored one: the copy stays, edited by a tool or not; new files of another size go', async () => {
    for (const edited of [false, true]) {
      const t = setup()
      t.write('.env', 'his own\n')
      await t.turn(async () => {
        t.write('copy.txt', t.read('.env')!)
        t.remove('.env')
        if (edited) await t.tool('copy.txt', 'his own, edited\n')
        t.write('shell.txt', 'agent\n')
        await t.tool('tool.txt')
      })
      expect(await t.shown()).toEqual({ files: ['shell.txt', 'tool.txt'], left: 1 })
      await t.undo()
      expect(['copy.txt', 'shell.txt', 'tool.txt'].map(t.read)).toEqual([edited ? 'his own, edited\n' : 'his own\n', null, null])
    }
  })

  it('a folder of ignored files that a build clears, and an ignored file a tool drops, hold back nothing', async () => {
    const t = setup()
    for (const name of ['dist/a.js', 'dist/b.js', 'x.log']) t.write(name, 'built\n')
    await t.turn(async () => {
      t.remove('dist')
      t.remove('x.log')
      t.write('shell.txt', 'agent, by shell\n')
      await t.tool('tool.txt', 'agent, by tool\n')
    })
    expect(await t.shown()).toEqual({ files: ['shell.txt', 'tool.txt'], left: 0 })
  })

  it("moved by the agent, a file git holds or one the agent made: undone, also when a tool edits it after", async () => {
    for (const edited of [false, true]) {
      const t = setup({ files: { 'b.txt': 'committed b\n' } })
      await t.turn(async () => {
        await t.tool('made.txt', 'agent, made\n')
        t.write('.env', 'agent, unknown\n')
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      await t.turn(async () => {
        t.git('mv', 'a.txt', 'a2.txt')
        t.move('b.txt', 'b2.txt')
        t.move('made.txt', 'made2.txt')
        if (edited) for (const name of ['a2.txt', 'b2.txt', 'made2.txt']) await t.tool(name)
      })
      expect(await t.shown()).toEqual({ files: ['a.txt', 'a2.txt', 'b.txt', 'b2.txt', 'made2.txt'], left: 0 })
      await t.undo()
      expect(['a.txt', 'a2.txt', 'b.txt', 'b2.txt', 'made.txt', 'made2.txt'].map(t.read)).toEqual(['committed\n', null, 'committed b\n', null, null, null])
    }
  })

  it('removed by a shell and written again by a tool: it stays', async () => {
    const t = setup()
    t.write('.env', 'his\n')
    await t.turn(async () => {
      t.remove('.env')
      await t.tool('.env')
    })
    expect(await t.shown()).toEqual({ files: [], left: 1 })
    await t.undo()
    expect(t.read('.env')).toBe('agent\n')
  })

  it("only removed: given back, and every new file of the agent's goes", async () => {
    const t = setup()
    t.write('his.txt', 'his\n')
    await t.turn(() => t.write('before.txt', 'agent\n'))
    await t.turn(() => {
      t.remove('his.txt')
      t.write('during.txt', 'agent\n')
    })
    await t.turn(() => t.write('after.txt', 'agent\n'))
    expect(await t.shown()).toEqual({ files: ['after.txt', 'before.txt', 'during.txt', 'his.txt'], left: 0 })
    await t.undo()
    expect(['his.txt', 'before.txt', 'during.txt', 'after.txt'].map(t.read)).toEqual(['his\n', null, null, null])
  })

  it("the agent's own ignored file, removed in a later turn, holds nothing back", async () => {
    const t = setup()
    await t.turn(() => t.tool('run.log'))
    await t.turn(() => {
      t.remove('run.log')
      t.write('new.txt', 'agent\n')
    })
    expect(await t.shown()).toEqual({ files: ['new.txt'], left: 0 })
  })
})

describe('what the person changes between two messages is theirs as it stands at the second', () => {
  it('a committed file, deleted at the first and back at the second', async () => {
    const t = setup()
    t.remove('a.txt')
    await t.turn()
    t.git('checkout', '--', 'a.txt')
    await t.turn(() => t.tool('a.txt'))
    await t.undo()
    expect(t.read('a.txt')).toBe('committed\n')
  })

  // Who changed it in turn 1, and whether the person changed it after that.
  for (const agent of [false, true]) for (const person of [false, true]) {
    it(`a file of theirs, ${agent ? '' : 'not '}changed by the agent in the first turn, ${person ? '' : 'not '}changed by them after it`, async () => {
      for (const restart of [false, true]) {
        const t = setup()
        t.write('his.txt', 'v1\n')
        await t.turn(() => agent && t.tool('his.txt', 'agent 1\n'))
        if (person) t.write('his.txt', 'v2\n')
        if (restart) t.restart()
        await t.turn(() => t.tool('his.txt', 'agent 2\n'))
        expect(await t.shown()).toEqual({ files: ['his.txt'], left: 0 })
        await t.undo()
        expect(t.read('his.txt')).toBe(person ? 'v2\n' : 'v1\n')
      }
    })
  }

  it("a time stamp set anew on the agent's bytes is no change of the person's", async () => {
    const t = setup()
    t.write('his.txt', 'v1\n')
    await t.turn(() => t.tool('his.txt', 'agent\n'))
    utimesSync(t.path('his.txt'), new Date(), new Date())
    await t.turn()
    await t.undo()
    expect(t.read('his.txt')).toBe('v1\n')
  })

  it("nor are new times alone after a turn that did something else: a stash and its pop", async () => {
    for (const between of [2, 3]) {
      const t = setup()
      await t.turn(async () => {
        await t.tool('a.txt')
        await t.tool('new.txt')
      })
      for (let n = 1; n < between; n++) {
        await t.turn(() => t.tool(`other-${n}.txt`))
        t.git('stash', '-q', '-u')
        t.git('stash', 'pop', '-q')
      }
      await t.turn()
      expect((await t.shown()).files.slice(0, 2)).toEqual(['a.txt', 'new.txt'])
      await t.undo()
      expect([t.read('a.txt'), t.read('new.txt')]).toEqual(['committed\n', null])
    }
  })

  it('a message into a live turn takes nothing of that turn for theirs', async () => {
    const t = setup()
    t.write('his.txt', 'v1\n')
    await t.send()
    await t.tool('his.txt', 'agent\n')
    await t.tool('new.txt')
    await t.undo('nothing.txt') // writes down what the turn touched so far
    await t.send()
    await t.end()
    expect(await t.shown()).toEqual({ files: ['his.txt', 'new.txt'], left: 0 })
    await t.undo()
    expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['v1\n', null])
  })

  it("the agent's file, committed or not, that the person changed or put another in place of", async () => {
    for (const again of [false, true]) {
      const t = setup()
      await t.turn(async () => {
        await t.tool('new.txt')
        t.write('shell.txt', 'agent\n')
        await t.tool('a.txt')
      })
      for (const name of ['new.txt', 'shell.txt']) t.remove(name)
      for (const name of ['new.txt', 'shell.txt', 'a.txt']) t.write(name, 'his\n')
      await t.turn(async () => {
        if (again) for (const name of ['new.txt', 'shell.txt', 'a.txt']) await t.tool(name)
      })
      await t.undo()
      expect(['new.txt', 'shell.txt', 'a.txt'].map(t.read)).toEqual(['his\n', 'his\n', 'his\n'])
    }
  })

  it("the agent's file, deleted by the person: a file of theirs copied to that name and removed stays", async () => {
    const t = setup()
    t.write('.env', 'his own\n')
    await t.turn(() => t.tool('new.txt'))
    t.remove('new.txt')
    await t.turn(() => {
      t.write('new.txt', t.read('.env')!)
      t.remove('.env')
    })
    expect(await t.shown()).toEqual({ files: [], left: 1 })
    await t.undo()
    expect(t.read('new.txt')).toBe('his own\n')
  })

  it('Keep, then a new turn: Undo goes back to what was kept', async () => {
    const t = setup()
    await t.turn(() => t.tool('new.txt', 'kept\n'))
    const turns = new CheckpointTurns({ store: new CheckpointStore(join(t.base, 'checkpoints')), session: () => ({ cwd: t.dir }), listTracked, inHeadMany, push: () => {} })
    for (const one of ['new.txt', undefined]) {
      await turns.keep('s1', one)
      t.restart()
      await t.turn(() => t.tool('new.txt', 'agent\n'))
      expect(await t.shown()).toEqual({ files: ['new.txt'], left: 0 })
      await t.undo()
      expect(t.read('new.txt')).toBe('kept\n')
      await t.turn()
    }
  })
})

describe("a folder git had left out at the message and lists at the turn's end", () => {
  const ways: Record<string, (t: ReturnType<typeof setup>) => void> = {
    '.gitignore edited': (t) => t.write('.gitignore', '.env\n'),
    '.gitignore deleted': (t) => t.remove('.gitignore'),
    'another branch checked out': (t) => t.git('checkout', '-q', 'other')
  }
  for (const [what, change] of Object.entries(ways)) {
    it(`${what}: the person's files in it stay, the agent's own new file goes`, async () => {
      const t = setup()
      t.git('checkout', '-q', '-b', 'other')
      t.write('.gitignore', '')
      t.git('commit', '-q', '-am', 'other')
      t.git('checkout', '-q', 'main')
      for (const name of ['node_modules/p/his.txt', 'dist/his.txt', 'dist/edited.txt', 'dist/shell.txt', 'his.log']) t.write(name, 'his\n')
      await t.turn(async () => {
        change(t)
        await t.tool('dist/edited.txt', 'his, edited\n')
        t.write('dist/shell.txt', 'his, by shell\n')
        await t.tool('tool.txt')
        t.write('shell.txt', 'agent\n')
      })
      const shown = await t.shown()
      expect(shown.files.filter((name) => name !== '.gitignore')).toEqual(['shell.txt', 'tool.txt'])
      // The two the turn changed.
      expect(shown.left).toBe(2)
      for (const one of ['dist/edited.txt', 'dist/shell.txt', 'dist/his.txt']) await t.undo(one).catch(() => null)
      await t.undo()
      expect(['node_modules/p/his.txt', 'dist/his.txt', 'dist/edited.txt', 'dist/shell.txt', 'his.log', 'tool.txt', 'shell.txt'].map(t.read)).toEqual([
        'his\n', 'his\n', 'his, edited\n', 'his, by shell\n', 'his\n', null, null
      ])
    })
  }

  it('one a commit held at the message and another branch does not: it stays', async () => {
    const t = setup()
    t.git('branch', 'other')
    t.write('only-main.txt', 'committed\n')
    t.git('add', '-A')
    t.git('commit', '-q', '-m', 'main')
    await t.turn(() => {
      t.git('checkout', '-q', 'other')
      t.write('only-main.txt', 'committed, edited\n')
      t.write('new.txt', 'agent\n')
    })
    expect(await t.shown()).toEqual({ files: ['new.txt'], left: 1 })
    await t.undo()
    expect([t.read('only-main.txt'), t.read('new.txt')]).toEqual(['committed, edited\n', null])
  })
})

it("a file of the person's in a repository or a submodule inside this one stays, edited by a tool or a shell, listed after the turn or not", async () => {
  for (const kind of ['repository', 'submodule']) {
    const t = setup()
    if (kind === 'repository') {
      mkdirSync(t.path('inner'))
      run(t.path('inner'), 'init', '-q')
    } else {
      const lib = setup()
      t.git('submodule', '--quiet', 'add', lib.dir, 'inner')
      t.git('commit', '-q', '-m', 'inner')
    }
    for (const name of ['inner/tool.txt', 'inner/shell.txt']) t.write(name, 'his\n')
    await t.turn(async () => {
      await t.tool('inner/tool.txt', 'his, edited\n')
      t.write('inner/shell.txt', 'his, by shell\n')
      if (kind === 'repository') t.remove('inner/.git')
      await t.tool('new.txt')
    })
    for (const one of ['inner/tool.txt', 'inner/shell.txt', 'inner', undefined]) await t.undo(one).catch(() => null)
    expect([t.read('inner/tool.txt'), t.read('inner/shell.txt')], kind).toEqual(['his, edited\n', 'his, by shell\n'])
  }
})

it("in a project below its repository's top the person's untracked file comes back, whatever wrote to it, and the agent's new one goes", async () => {
  const t = setup({ below: 'app' })
  t.write('his.txt', 'his\n')
  t.write('gone.txt', 'his\n')
  await t.turn(async () => {
    await t.tool('his.txt', 'his, edited\n')
    t.remove('gone.txt')
    await t.tool('gone.txt')
  })
  await t.undo()
  expect([t.read('his.txt'), t.read('gone.txt')]).toEqual(['his\n', 'his\n'])
  const clean = setup({ below: 'app' })
  await clean.turn(() => clean.tool('new.txt'))
  await clean.undo()
  expect(clean.read('new.txt')).toBeNull()
})

it('in a folder with no repository, the one a shell removed and a tool wrote again stays', async () => {
  const t = setup({ repo: false })
  t.write('sub/his.txt', 'his\n')
  await t.turn(async () => {
    t.remove('sub/his.txt')
    await t.tool('sub/his.txt')
  })
  expect(await t.shown()).toEqual({ files: [], left: 1 })
  await t.undo()
  expect(t.read('sub/his.txt')).toBe('agent\n')
})

it("another thread's own file, which it removes during this one's turn, is not brought back; one nobody claims is", async () => {
  const t = setup()
  // Its own of an earlier turn, and one it makes and removes in the turn that is open now.
  const other = (names: string[], options = {}) => t.store.record('s2', t.dir, names.map((relative) => ({ relative, inHead: false, there: false })), options)
  await t.store.ensure('s2', t.dir)
  t.write('before.txt', 'other\n')
  await other(['before.txt'], { sync: true })
  await t.store.ensure('s2', t.dir)
  t.write('now.txt', 'other\n')
  await other(['now.txt'])
  t.write('his.txt', 'his\n')
  await t.turn(async () => {
    for (const name of ['before.txt', 'now.txt', 'his.txt']) t.remove(name)
    await other([], { sync: true, forget: ['now.txt'] })
  })
  await t.undo()
  expect(['before.txt', 'now.txt', 'his.txt'].map(t.read)).toEqual([null, null, 'his\n'])
})

it("a file of the person's that only a shell wrote to is not known to be the agent's work, and stays as it is", async () => {
  const t = setup()
  for (const name of ['his.txt', '.env']) t.write(name, 'his\n')
  await t.turn(() => {
    for (const name of ['his.txt', '.env']) t.write(name, 'shell\n')
  })
  for (const one of ['his.txt', '.env', undefined]) await t.undo(one).catch(() => null)
  expect([t.read('his.txt'), t.read('.env')]).toEqual(['shell\n', 'shell\n'])
})

it('in a folder with no repository a link to a file is no file gone missing', async () => {
  const t = setup({ repo: false })
  t.write('his.txt', 'his\n')
  symlinkSync('his.txt', t.path('link'))
  await t.turn(() => t.tool('new.txt'))
  await t.undo()
  expect([t.read('new.txt'), t.read('link')]).toEqual([null, 'his\n'])
})

it("what stands where a file was is never cleared for it: a folder, or a file where its folder was", async () => {
  const t = setup({ files: { 'd/b.txt': 'committed\n', 'c.txt': 'committed\n' } })
  t.write('his.txt', 'his\n')
  t.remove('c.txt')
  await t.turn(async () => {
    await t.tool('his.txt')
    await t.tool('c.txt')
    await t.tool('new.txt')
    for (const name of ['a.txt', 'd']) t.remove(name)
  })
  for (const name of ['his.txt', 'c.txt']) t.remove(name)
  for (const name of ['a.txt', 'his.txt', 'c.txt']) t.write(`${name}/theirs.txt`, 'theirs\n')
  t.write('d', 'theirs\n')
  expect(await t.shown()).toEqual({ files: ['new.txt'], left: 4 })
  for (const one of ['a.txt', 'his.txt', 'c.txt', 'd/b.txt', undefined]) await t.undo(one)
  expect(['a.txt/theirs.txt', 'his.txt/theirs.txt', 'c.txt/theirs.txt', 'd', 'new.txt'].map(t.read)).toEqual(['theirs\n', 'theirs\n', 'theirs\n', 'theirs\n', null])
})

it("a folder is never removed, whoever made it: the agent's file is a folder of the person's now", async () => {
  for (const send of [false, true]) {
    const t = setup()
    await t.turn(async () => {
      await t.tool('x')
      t.write('y', 'agent\n')
    })
    for (const name of ['x', 'y']) {
      t.remove(name)
      t.write(`${name}/his.txt`, 'his\n')
    }
    if (send) await t.turn()
    for (const one of ['x', 'y', undefined]) await t.undo(one).catch(() => null)
    expect([t.read('x/his.txt'), t.read('y/his.txt')]).toEqual(['his\n', 'his\n'])
  }
})

describe('where it is not known what was there at the message, no new file goes', () => {
  interface Json { complete?: boolean; send?: { at: number; there?: number }; marks?: unknown; settled?: boolean }
  const doubts: Record<string, (json: Json) => void> = {
    'the list was cut': (json) => delete json.send!.there,
    'git gave no whole answer': (json) => void (json.complete = false),
    'the record is an older version\'s': (json) => {
      for (const key of ['send', 'marks', 'settled'] as const) delete json[key]
    },
    'the disk says every file is older than the message': (json) => void (json.send!.at = Date.now() + 60_000)
  }
  for (const [what, spoil] of Object.entries(doubts)) {
    it(what, async () => {
      const t = setup()
      await t.send()
      const json = JSON.parse(readFileSync(t.manifest, 'utf8')) as Json
      spoil(json)
      writeFileSync(t.manifest, JSON.stringify(json))
      t.write('shell.txt', 'agent\n')
      await t.tool('tool.txt', 'agent\n', { looks: false })
      await t.tool('a.txt')
      await t.end()
      // With no whole list the committed file may have held the person's change; older than the message, it may be one moved there.
      const whole = json.complete !== false && (json.send?.at ?? 0) <= Date.now()
      expect((await t.shown()).files).toEqual(whole ? ['a.txt'] : [])
      await t.undo()
      expect([t.read('shell.txt'), t.read('tool.txt'), t.read('a.txt')]).toEqual(['agent\n', 'agent\n', whole ? 'committed\n' : 'agent\n'])
    })
  }

  it("a record of an older version, sent to again: the person's changed file and the unproven ones stay", async () => {
    const t = setup()
    t.write('his.txt', 'v1\n')
    await t.turn(() => t.tool('new.txt'))
    const { cwd, files, touched, tracked, complete, outside } = JSON.parse(readFileSync(t.manifest, 'utf8')) as Record<string, unknown>
    writeFileSync(t.manifest, JSON.stringify({ cwd, files, touched, tracked, complete, outside }))
    t.write('his.txt', 'v2\n')
    t.restart()
    await t.turn(async () => {
      await t.tool('his.txt')
      await t.tool('new.txt', 'agent, again\n')
      await t.tool('newer.txt')
    })
    expect(await t.shown()).toEqual({ files: ['newer.txt'], left: 2 })
    await t.undo()
    expect([t.read('his.txt'), t.read('new.txt'), t.read('newer.txt')]).toEqual(['agent\n', 'agent, again\n', null])
  })
})

it('a file moved in from elsewhere on the disk, older than the message, stays', async () => {
  const t = setup()
  writeFileSync(join(t.base, 'elsewhere.txt'), 'his\n')
  // A file born in the same clock tick as the message would read as new.
  while (Date.now() - statSync(join(t.base, 'elsewhere.txt')).birthtimeMs < 20) await new Promise((resolve) => setTimeout(resolve, 5))
  await t.turn(() => renameSync(join(t.base, 'elsewhere.txt'), t.path('in.txt')))
  expect(await t.shown()).toEqual({ files: [], left: 1 })
  await t.undo()
  expect(t.read('in.txt')).toBe('his\n')
})

describe('what came after the turn ended, or by a way round it', () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 12))
  const copies = (kept?: string): Record<string, string> =>
    Object.fromEntries(!kept ? [] : readdirSync(kept, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(kept, name)).isFile()).map((name) => [name, readFileSync(join(kept, name), 'utf8')]))
  const undo = async (t: ReturnType<typeof setup>, name?: string) => copies(((await t.undo(name)) as { kept?: string }).kept)

  it("a file the person changed or put there since the turn's end stays and is counted, for every way Undo has", async () => {
    for (const one of [true, false]) {
      const t = setup()
      for (const name of ['his.txt', 'gone.txt']) t.write(name, 'his\n')
      await t.turn(async () => {
        for (const name of ['his.txt', 'new.txt', 'a.txt', 'left.txt']) await t.tool(name)
        t.remove('gone.txt')
      })
      for (const name of ['his.txt', 'new.txt', 'a.txt', 'gone.txt']) t.write(name, 'his, since\n')
      expect(await t.shown()).toEqual({ files: ['left.txt'], left: 4 })
      for (const name of one ? ['his.txt', 'new.txt', 'a.txt', 'gone.txt', 'left.txt'] : []) await t.undo(name)
      const kept = await undo(t)
      expect(['his.txt', 'new.txt', 'a.txt', 'gone.txt', 'left.txt'].map(t.read)).toEqual([...Array(4).fill('his, since\n'), null])
      // What he had at the message goes with the record: the copies have it.
      expect(kept).toMatchObject({ '(at the message)/his.txt': 'his\n', '(at the message)/gone.txt': 'his\n' })
    }
  })

  it('new times alone, or a file gone since, keep nothing from its Undo', async () => {
    const t = setup()
    t.write('his.txt', 'his\n')
    await t.turn(async () => {
      for (const name of ['his.txt', 'a.txt', 'new.txt']) await t.tool(name)
    })
    utimesSync(t.path('new.txt'), 1, 1)
    for (const name of ['his.txt', 'a.txt']) t.remove(name)
    await t.undo()
    expect(['his.txt', 'a.txt', 'new.txt'].map(t.read)).toEqual(['his\n', 'committed\n', null])
  })

  it('a turn no message began (the CLI wakes itself): what its tools wrote again is undone, what else changed stays', async () => {
    for (const ended of [true, false]) {
      const t = setup()
      t.write('his.txt', 'his\n')
      await t.turn(async () => {
        for (const name of ['his.txt', 'a.txt', 'new.txt', 'b.txt']) await t.tool(name)
      })
      await pause()
      t.write('b.txt', 'his, since\n')
      for (const name of ['his.txt', 'a.txt', 'new.txt', 'newer.txt']) await t.tool(name, 'agent, again\n')
      if (ended) await t.end()
      await t.undo()
      expect(['his.txt', 'a.txt', 'new.txt', 'newer.txt', 'b.txt'].map(t.read)).toEqual(['his\n', 'committed\n', null, null, 'his, since\n'])
    }
  })

  it("a file of his that a shell takes away in such a turn comes back, also after one more message", async () => {
    const t = setup()
    t.write('his.txt', 'his\n')
    await t.turn()
    t.remove('his.txt')
    await t.tool('a.txt')
    await t.end()
    await t.turn(() => t.tool('a.txt'))
    await t.undo()
    expect([t.read('his.txt'), t.read('a.txt')]).toEqual(['his\n', 'committed\n'])
  })

  it("Undo never writes through a link that has the place of the person's file: not into his .env, nor a file two names share", async () => {
    for (const link of [symlinkSync, (to: string, at: string) => linkSync(join(at, '..', to), at)]) {
      const t = setup()
      t.write('his.txt', 'his\n')
      t.write('.env', 'secret\n')
      await t.turn(async () => {
        await t.tool('his.txt')
        t.remove('his.txt')
        appendFileSync(t.path('.env'), 'more\n')
        link('.env', t.path('his.txt'))
      })
      expect(await t.shown()).toEqual({ files: [], left: 1 })
      expect(await undo(t)).toMatchObject({ '(at the message)/his.txt': 'his\n' })
      expect([t.read('his.txt'), t.read('.env')]).toEqual(['secret\nmore\n', 'secret\nmore\n'])
    }
  })

  it('nor through a folder that is a link now, though the link came while Undo made its copies', async () => {
    const t = setup()
    t.write('conf/his.txt', 'his\n')
    t.write('dist/his.txt', 'built\n')
    await t.turn(() => t.tool('conf/his.txt'))
    // The copies are made between the plan and the first write.
    const copying = vi.spyOn(copiesModule, 'keepBeforeUndo').mockImplementationOnce(async () => {
      t.remove('conf')
      symlinkSync('dist', t.path('conf'))
      return null
    })
    await t.undo()
    copying.mockRestore()
    expect(t.read('dist/his.txt')).toBe('built\n')
  })

  /** The copies are made between the plan and the first write; `meanwhile` comes as they are done. */
  const whileCopying = (meanwhile: () => void): void => {
    const { keepBeforeUndo } = copiesModule
    vi.spyOn(copiesModule, 'keepBeforeUndo').mockImplementationOnce(async (...args) => {
      const kept = await keepBeforeUndo(...args)
      meanwhile()
      return kept
    })
  }
  const NAMES = ['his.txt', 'a.txt', 'new.txt']
  const threeChanged = async () => {
    const t = setup()
    for (const name of ['his.txt', 'other.txt']) t.write(name, 'his\n')
    await t.turn(async () => {
      for (const name of NAMES) await t.tool(name)
    })
    return t
  }

  it('a file that changes while Undo makes its copies stays and is counted, and the bytes of the message are still to be had', async () => {
    const back: Record<string, string | null> = { 'his.txt': 'his\n', 'a.txt': 'committed\n', 'new.txt': null }
    for (const name of NAMES) {
      for (const one of [name, undefined]) {
        const t = await threeChanged()
        whileCopying(() => t.write(name, 'his, just now\n'))
        const { files, left, kept } = (await t.undo(one)) as { files: unknown[]; left?: number; kept?: string }
        expect([name, files.length, left]).toEqual([name, one ? 2 : 0, 1])
        expect(NAMES.map(t.read)).toEqual(NAMES.map((n) => (n === name ? 'his, just now\n' : one ? 'agent\n' : back[n])))
        expect(copies(kept)[name]).toBe('agent\n')
        // His bytes from the message: in the copies, and in the record as well, which stands for that file alone.
        if (name === 'his.txt') {
          expect(copies(kept)['(at the message)/his.txt']).toBe('his\n')
          expect(readFileSync(join(t.manifest, '../files/his.txt'), 'utf8')).toBe('his\n')
        }
        expect((await t.shown()).left).toBe(1)
        if (one) continue
        // Nothing more is taken for the thread's until it has a message again: not what he had there all along.
        await t.tool('later.txt')
        await t.end()
        expect(await t.shown()).toEqual({ files: [], left: 2 })
        await t.turn(() => t.tool(name, 'agent, again\n'))
        await t.undo()
        expect([t.read(name), t.read('other.txt')]).toEqual(['his, just now\n', 'his\n'])
      }
    }
  })

  it('so do all of them, where every one changed', async () => {
    const t = await threeChanged()
    whileCopying(() => NAMES.forEach((name) => t.write(name, 'his, just now\n')))
    expect(await t.undo()).toMatchObject({ files: [], left: 3 })
    expect(NAMES.map(t.read)).toEqual(Array(3).fill('his, just now\n'))
    expect(await t.shown()).toEqual({ files: [], left: 3 })
  })

  it('one that is gone by then is put back, and nothing is left', async () => {
    const t = await threeChanged()
    whileCopying(() => t.remove('his.txt'))
    expect((await t.undo()).left).toBeUndefined()
    expect(NAMES.map(t.read)).toEqual(['his\n', 'committed\n', null])
    expect(existsSync(t.manifest)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('copies that fail half way change nothing and lose nothing: the next Undo does it all', async () => {
    const t = await threeChanged()
    // The last of the three cannot be read once the others are copied.
    const { keepBeforeUndo } = copiesModule
    vi.spyOn(copiesModule, 'keepBeforeUndo').mockImplementationOnce((...args) => {
      chmodSync(t.path('new.txt'), 0)
      return keepBeforeUndo(...args)
    })
    await expect(t.undo()).rejects.toThrow('nothing there was changed')
    chmodSync(t.path('new.txt'), 0o644)
    expect(readdirSync(join(t.base, 'undone'))).toEqual([])
    expect(NAMES.map(t.read)).toEqual(Array(3).fill('agent\n'))
    expect(await t.shown()).toEqual({ files: [...NAMES].sort(), left: 0 })
    await t.undo()
    expect(NAMES.map(t.read)).toEqual(['his\n', 'committed\n', null])
  })

  it('a name a tool made and a shell then moved an ignored file onto, rewritten or not, holds his only copy and stays', async () => {
    for (const from of ['dist/his.js', '.env']) {
      const t = setup()
      t.write(from, 'his\n')
      await pause()
      await t.turn(async () => {
        await t.tool('new.txt')
        appendFileSync(t.path(from), 'more\n')
        t.move(from, 'new.txt')
      })
      expect(await t.shown()).toEqual({ files: [], left: 1 })
      await t.undo()
      expect(t.read('new.txt')).toBe('his\nmore\n')
    }
  })

  it('what was staged goes into the copies, since Undo unstages the file; one in a conflict is undone as before', async () => {
    const t = setup()
    t.write('a.txt', 'staged\n')
    t.write('only.txt', 'staged alone\n')
    t.git('add', '-A')
    t.write('a.txt', 'his\n')
    t.remove('only.txt')
    await t.turn(async () => {
      for (const name of ['a.txt', 'only.txt']) await t.tool(name)
    })
    expect(await undo(t)).toEqual({ 'a.txt': 'agent\n', 'only.txt': 'agent\n', '(staged)/a.txt': 'staged\n', '(staged)/only.txt': 'staged alone\n' })
    expect([t.read('a.txt'), t.read('only.txt')]).toEqual(['his\n', null])
    const torn = setup()
    torn.git('checkout', '-q', '-b', 'other')
    torn.write('a.txt', 'other\n')
    torn.git('commit', '-qam', 'other')
    torn.git('checkout', '-q', 'main')
    torn.write('a.txt', 'main\n')
    torn.git('commit', '-qam', 'main')
    await torn.turn(() => void (() => { try { torn.git('merge', 'other') } catch { /* the conflict */ } })())
    await torn.undo('a.txt')
    expect(torn.read('a.txt')).toBe('main\n')
  })

  it('the limit: a file the person makes or changes while the turn runs cannot be told from a shell\'s, and goes, with a copy', async () => {
    const t = setup()
    await t.turn(() => {
      for (const name of ['a.txt', 'notes.txt']) t.write(name, 'his\n')
    })
    expect(await undo(t)).toEqual({ 'a.txt': 'his\n', 'notes.txt': 'his\n' })
    expect([t.read('a.txt'), t.read('notes.txt')]).toEqual(['committed\n', null])
  })
})

describe("a project below its repository's top", () => {
  const below = () => setup({ below: 'app', files: { '../a.txt': 'top\n', '../b.txt': 'top\n', 'b.txt': 'committed\n' } })

  it("the person's change comes back though a file of the same name at the top changed too, and git's names never pick another file", async () => {
    const t = below()
    t.write('a.txt', 'his\n')
    t.write('../b.txt', 'his, at the top\n')
    await t.turn(async () => {
      for (const name of ['a.txt', 'b.txt', 'new.txt']) await t.tool(name)
      t.write('shell.txt', 'agent\n')
      for (const name of ['../a.txt', '../new.txt']) t.write(name, 'beside the project\n')
    })
    expect(await t.shown()).toEqual({ files: ['a.txt', 'b.txt', 'new.txt', 'shell.txt'], left: 0 })
    await t.undo()
    expect(['a.txt', 'b.txt', 'new.txt', 'shell.txt'].map(t.read)).toEqual(['his\n', 'committed\n', null, null])
    expect(['../a.txt', '../b.txt', '../new.txt'].map(t.read)).toEqual(['beside the project\n', 'his, at the top\n', 'beside the project\n'])
  })

  it('a file only the top changed is not taken for the one of that name here', async () => {
    const t = below()
    t.write('a.txt', 'his\n')
    await t.turn(() => t.write('../a.txt', 'agent\n'))
    expect(await t.shown()).toEqual({ files: [], left: 0 })
    await t.undo()
    expect([t.read('a.txt'), t.read('../a.txt')]).toEqual(['his\n', 'agent\n'])
  })

  it('what git ignores there, or a folder that holds the project, is known by its name here', async () => {
    const t = below()
    t.write('dist/his.js', 'his\n')
    t.write('.env', 'his\n')
    await t.turn(async () => {
      t.write('../.gitignore', '')
      for (const name of ['dist/his.js', '.env']) await t.tool(name)
    })
    await t.undo()
    expect([t.read('dist/his.js'), t.read('.env')]).toEqual(['agent\n', 'agent\n'])
  })
})
