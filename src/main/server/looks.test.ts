import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreateSessionInput } from '@shared/contract'
import type { Attachment, SessionMeta, UserTextBy } from '@shared/events'
import { LOOK_NOTE_MAX, LOOK_NOTES_MAX, LOOK_TITLE_MAX, LOOKS_PER_ROUND_MAX, digestLooks, lookNamed, noteLine, notesMessage, notesOf, notesOn, pointWords, unsentNotes, type LookNote, letterOf, lookLetter, looksAtWork, pickOf, looksOfRound, roundsOf, watchesPreview, showingCount, showingWords, type ThreadLooks } from '@shared/looks'
import { buildAnswer, buildBrief, buildRunOf, hisNotesOf, Looks, pressRefusal, type LooksDeps } from './looks'
import { prototypeLooksLines } from './orchestration'

/** His press names the picture on his screen: the look's present revision, as a window sends it. */
const saw = (looks: { get(id: string): { looks: { id: string; title: string; rev?: string }[] }; find(doc: never, named: string): { rev?: string } | null }, proto: { id: string }, args: { look: string; notes?: string; rev?: string }) =>
  ({ ...args, rev: args.rev ?? looks.find(looks.get(proto.id) as never, args.look)?.rev })


/** The first bytes of a png, jpg, gif or webp file by its name, then `rest`: what pin_look reads to know a picture. */
const pictureBytes = (name: string, rest = 'pixels'): Buffer => {
  const head = /\.jpe?g$/.test(name)
    ? Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])
    : name.endsWith('.gif')
      ? Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000', 'latin1')
      : name.endsWith('.webp')
        ? Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBP', 'latin1')
        : Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
  return Buffer.concat([head, Buffer.from(rest)])
}

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-looks-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const meta = (over: Partial<SessionMeta>): SessionMeta =>
  ({
    id: 'proto',
    parentId: null,
    projectId: 'p1',
    workspaceId: 'w1',
    threadType: 'prototype',
    provider: 'claude',
    model: 'claude-opus-5-5',
    reasoning: 'high',
    title: 'Menu looks',
    cwd: '/repo',
    status: 'idle',
    archived: false,
    permission: 'edits',
    ...over
  }) as SessionMeta

/** A registry of plain maps; `started` is what the build asked the host to start. */
function world(over: Partial<LooksDeps> = {}, registry: Partial<LooksDeps['registry']> = {}) {
  const sessions = new Map<string, SessionMeta>()
  const settings = new Map<string, string>()
  const started: { input: CreateSessionInput; text: string; opts?: { attachments?: Attachment[]; by?: UserTextBy; ceiling?: SessionMeta['permission'] } }[] = []
  const reports: { to: string; text: string; agentId: string }[] = []
  const removed = new Set<(ids: string[]) => void>()
  let clock = 1_000
  const add = (m: Partial<SessionMeta>): SessionMeta => {
    // Its folder is the test's: the pictures it pins are its own files.
    const s = meta({ cwd: root, ...m })
    sessions.set(s.id, s)
    return s
  }
  const looks = new Looks({
    registry: {
      get: (id) => sessions.get(id) ?? null,
      startWith: async (input, text, opts) => {
        started.push({ input, text, opts })
        const made = add({ id: `built${started.length}`, threadType: 'implementation', title: input.title ?? 'New task', masterId: (input as { masterId?: string }).masterId, startedBy: input.startedBy })
        await opts?.before?.(made)
        return made
      },
      deliverAgentReport: (to, report) => void reports.push({ to, text: report.text, agentId: report.agentId }),
      onRemoved: (l) => {
        removed.add(l)
        return () => removed.delete(l)
      },
      ...registry
    },
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    attachmentDir: (s) => join(root, 'attachments', s.id),
    now: () => ++clock,
    ...over
  })
  /** A file that starts as its kind of picture does (`pictureBytes`), then `rest`. */
  const picture = async (name: string, rest = 'pixels'): Promise<string> => {
    const path = join(root, name)
    await writeFile(path, pictureBytes(name, rest))
    return path
  }
  return { looks, sessions, settings, started, reports, add, picture, remove: (ids: string[]) => removed.forEach((l) => l(ids)) }
}

describe('pin_look', () => {
  it('pins a look with a picture: the app keeps its own copy and a small one, and the answer says its letter and the count', async () => {
    const w = world({ scale: async () => ({ width: 2560, height: 1600, small: Buffer.from('small') }) })
    const proto = w.add({})
    const shot = await w.picture('a.png', 'the picture')
    const said = await w.looks.pin(proto, { title: ' Head  ', note: 'Status   leads the board', picture: shot, branch: 'proto/menu' })
    expect(said).toMatch(/^Pinned look A: "Head" \([\w-]+\); round 1 has 1 look\.$/)
    const [look] = w.looks.get('proto').looks
    expect(look).toMatchObject({ round: 1, title: 'Head', note: 'Status leads the board', branch: 'proto/menu', width: 2560, height: 1600 })
    // Its own copy under the thread's attachments, under a name of its own: the scratch worktree may go.
    const dir = join(root, 'attachments', 'proto', 'looks')
    expect(look.picture).toMatch(new RegExp(`^${dir}/${look.id}-[\\w-]{6}\\.png$`))
    expect((await readFile(look.picture!)).equals(pictureBytes('a.png', 'the picture'))).toBe(true)
    expect(look.thumb).toBe(look.picture!.replace(/\.png$/, '.thumb.png'))
    expect(await readFile(look.thumb!, 'utf8')).toBe('small')
    // The row is what a restart reads.
    expect(JSON.parse(w.settings.get('looks:proto')!).looks).toHaveLength(1)
  })

  it('a host that cannot scale shows the picture itself as the small one, and so does a picture already small', async () => {
    const w = world()
    const proto = w.add({})
    await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.jpg') })
    const [look] = w.looks.get('proto').looks
    expect(look.thumb).toBe(look.picture)
    expect(look.width).toBeUndefined()
    const fits = world({ scale: async () => ({ width: 320, height: 200, small: null }) })
    await fits.looks.pin(fits.add({}), { title: 'Head', note: 'n', picture: await fits.picture('b.png') })
    const [small] = fits.looks.get('proto').looks
    expect(small).toMatchObject({ thumb: small.picture, width: 320, height: 200 })
  })

  it('takes a live address alone, and keeps the branch for the looks that follow', async () => {
    const w = world()
    const proto = w.add({})
    await w.looks.pin(proto, { title: 'Head', note: 'n', url: 'http://localhost:5199/looks/head', branch: 'proto/menu' })
    await w.looks.pin(proto, { title: 'Feed', note: 'n', url: 'http://localhost:5199/looks/feed' })
    const looks = w.looks.get('proto').looks
    expect(looks.map((l) => [l.title, l.url, l.branch, l.picture])).toEqual([
      ['Head', 'http://localhost:5199/looks/head', 'proto/menu', undefined],
      ['Feed', 'http://localhost:5199/looks/feed', 'proto/menu', undefined]
    ])
  })

  it('a look pinned again under its title replaces the first and keeps its place', async () => {
    const w = world()
    const proto = w.add({})
    await w.looks.pin(proto, { title: 'Head', note: 'first', url: 'http://localhost:1/a' })
    await w.looks.pin(proto, { title: 'Feed', note: 'n', url: 'http://localhost:1/b' })
    const said = await w.looks.pin(proto, { title: 'head', note: 'second', url: 'http://localhost:1/c' })
    expect(said).toMatch(/^Replaced look A: "head"/)
    const looks = w.looks.get('proto').looks
    expect(looks.map((l) => [l.title, l.note])).toEqual([
      ['head', 'second'],
      ['Feed', 'n']
    ])
  })

  it('the next round number starts a round and keeps the earlier ones; a round past the next is refused', async () => {
    const w = world()
    const proto = w.add({})
    await w.looks.pin(proto, { title: 'Head', note: 'n', url: 'http://localhost:1/a' })
    await w.looks.pin(proto, { title: 'Feed', note: 'n', url: 'http://localhost:1/b' })
    expect(await w.looks.pin(proto, { title: 'Too far', note: 'n', url: 'http://localhost:1/x', round: 3 })).toBe('refused: round 3 does not follow round 1; the next round is 2.')
    expect(await w.looks.pin(proto, { title: 'None', note: 'n', url: 'http://localhost:1/x', round: 0 })).toBe('refused: round is a whole number from 1.')
    const said = await w.looks.pin(proto, { title: 'Head, tighter', note: 'n', url: 'http://localhost:1/c', round: 2 })
    expect(said).toContain('Pinned look A of round 2: "Head, tighter"')
    expect(said).toContain('; round 2 has 1 look.')
    // Naming the round on each of its looks starts it once: the second joins it, and so does one that names none.
    await w.looks.pin(proto, { title: 'Feed, tighter', note: 'n', url: 'http://localhost:1/d', round: 2 })
    await w.looks.pin(proto, { title: 'Rail, tighter', note: 'n', url: 'http://localhost:1/e' })
    const doc = w.looks.get('proto')
    expect(roundsOf(doc.looks).map((r) => [r.round, r.looks.map((l) => l.title)])).toEqual([
      [2, ['Head, tighter', 'Feed, tighter', 'Rail, tighter']],
      [1, ['Head', 'Feed']]
    ])
    // A look may still join an earlier round by its number.
    await w.looks.pin(proto, { title: 'Late', note: 'n', url: 'http://localhost:1/f', round: 1 })
    expect(looksOfRound(w.looks.get('proto').looks, 1).map((l) => l.title)).toEqual(['Head', 'Feed', 'Late'])
  })

  it('refuses in words: no title, a long title or note, neither picture nor address, a bad address, a missing or wrong picture, a full round', async () => {
    const w = world()
    const proto = w.add({})
    const ok = { title: 'Head', note: 'n', url: 'http://localhost:1/a' }
    expect(await w.looks.pin(proto, { ...ok, title: '  ' })).toBe('refused: a look needs a title.')
    expect(await w.looks.pin(proto, { ...ok, title: 'x'.repeat(LOOK_TITLE_MAX + 1) })).toBe(`refused: the title is ${LOOK_TITLE_MAX + 1} characters; ${LOOK_TITLE_MAX} at most.`)
    expect(await w.looks.pin(proto, { ...ok, note: '' })).toMatch(/^refused: a look needs one line/)
    expect(await w.looks.pin(proto, { ...ok, note: 'x'.repeat(LOOK_NOTE_MAX + 1) })).toMatch(new RegExp(`^refused: the note is ${LOOK_NOTE_MAX + 1} characters; ${LOOK_NOTE_MAX} at most`))
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n' })).toBe('refused: a look needs a picture (a file, or a page as html), a live address (url), or both.')
    expect(await w.looks.pin(proto, { ...ok, url: 'localhost:5173' })).toMatch(/^refused: url must be an http\(s\) address/)
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: 'shots/a.png' })).toMatch(/^refused: picture must be an absolute path/)
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: join(root, 'missing.png') })).toMatch(/^refused: no picture at /)
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('page.html') })).toMatch(/^refused: picture must be a png, jpg, webp or gif file/)
    // A name alone does not make a picture: the app copies the file where a window reads it, so its bytes must be one.
    const secret = join(root, 'key.png')
    await writeFile(secret, '-----BEGIN OPENSSH PRIVATE KEY-----')
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: secret })).toBe(`refused: ${secret} is not a png, jpg, webp or gif picture.`)
    const link = join(root, 'link.png')
    await symlink(secret, link)
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: link })).toBe(`refused: ${link} is not a png, jpg, webp or gif picture.`)
    expect(w.looks.get('proto').looks).toEqual([])
    for (let i = 0; i < LOOKS_PER_ROUND_MAX; i++) expect(await w.looks.pin(proto, { ...ok, title: `Look ${i}` })).toMatch(/^Pinned/)
    expect(await w.looks.pin(proto, { ...ok, title: 'One more' })).toMatch(new RegExp(`^refused: a round holds ${LOOKS_PER_ROUND_MAX} looks at most`))
  })

  it("copies a picture only from the thread's own files, as the host recorded them: its folder, the worktree it made, both attachment roots; never another thread's, nor an unknown checkout, nor where a link leads out", async () => {
    const repo = join(root, 'repo')
    const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, stdio: 'ignore' })
    await mkdir(repo)
    git('init', '-q', '-b', 'master')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    git('worktree', 'add', '-q', '-b', 'proto/menu', join(repo, '.claude', 'worktrees', 'menu'))
    // Another thread's worktree, of the branch this thread will name: the branch is no authority.
    git('worktree', 'add', '-q', '-b', 'other/work', join(root, 'other-tree'))
    git('worktree', 'add', '-q', '-b', 'inside/work', join(repo, '.claude', 'worktrees', 'inside'))
    const w = world({
      attachmentDir: (s) => join(repo, '.temp-code', 'attachments', s.id),
      // Where a draft's uploads went before its project was known.
      attachmentDirs: (s) => [join(repo, '.temp-code', 'attachments', s.id), join(root, 'data-attachments', s.id)],
      // The ledger recorded it making the menu worktree, and no other.
      ownWorktrees: () => [join(repo, '.claude', 'worktrees', 'menu')]
    })
    const proto = w.add({ cwd: repo })
    const put = async (path: string): Promise<string> => {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, pictureBytes(path))
      return path
    }
    const pin = (picture: string, branch?: string) => w.looks.pin(proto, { title: `Look ${picture.length}`, note: 'n', picture, ...(branch ? { branch } : {}) })
    const notOurs = (path: string) => `refused: ${path} is not one of this thread's files. Save the picture in your scratch worktree or this thread's folder (${repo}) and pin that.`
    // Its folder, the worktree it made, both of its attachment roots.
    expect(await pin(await put(join(repo, 'shots', 'a.png')))).toMatch(/^Pinned/)
    expect(await pin(await put(join(repo, '.claude', 'worktrees', 'menu', 'b.png')))).toMatch(/^Pinned/)
    expect(await pin(await put(join(repo, '.temp-code', 'attachments', 'proto', 'up.png')))).toMatch(/^Pinned/)
    expect(await pin(await put(join(root, 'data-attachments', 'proto', 'draft.png')))).toMatch(/^Pinned/)
    // Another thread's attachments; another thread's worktree, even named by its branch; a worktree inside its folder
    // it did not make; a checkout nested there that no list holds; a file outside.
    const unlisted = join(repo, 'vendor', 'clone')
    await mkdir(join(unlisted, '.git'), { recursive: true })
    for (const [path, branch] of [
      [await put(join(repo, '.temp-code', 'attachments', 'other', 'theirs.png'))],
      [await put(join(root, 'other-tree', 'e.png')), 'other/work'],
      [await put(join(repo, '.claude', 'worktrees', 'inside', 'd.png')), 'inside/work'],
      [await put(join(unlisted, 'shot.png'))],
      [await put(join(root, 'elsewhere', 'f.png'))]
    ] as [string, string?][])
      expect(await pin(path, branch)).toBe(notOurs(path))
    // A link in its folder that leads out is judged where it leads.
    const link = join(repo, 'shots', 'link.png')
    await symlink(join(root, 'elsewhere', 'f.png'), link)
    expect(await pin(link)).toBe(notOurs(link))
    expect(w.looks.get('proto').looks).toHaveLength(4)
  })

  it('is a prototype root thread\'s alone: a chat and a subagent are refused with what to do instead', async () => {
    const w = world()
    const chat = w.add({ id: 'chat', threadType: 'chat' })
    const child = w.add({ id: 'child', threadType: null, parentId: 'proto' })
    const args = { title: 'Head', note: 'n', url: 'http://localhost:1/a' }
    expect(await w.looks.pin(chat, args)).toMatch(/^refused: pin_look is a prototype thread's tool, and this is a chat thread\. Show a picture with html_render/)
    expect(await w.looks.pin(child, args)).toMatch(/^refused: pin_look is a prototype thread's tool, and this is a subagent\. Send the look to the prototype thread/)
    expect(await w.looks.build(child, { look: 'A' }, { kind: 'thread', sessionId: child.id })).toBe("refused: build_look is a prototype thread's tool, and this is a subagent. Tell the prototype thread that spawned you which look he picked; it starts the build.")
    expect(w.settings.size).toBe(0)
  })

  it('tells its listeners each change, and forgets a deleted thread\'s row', async () => {
    const w = world()
    const proto = w.add({})
    const heard: ThreadLooks[] = []
    w.looks.onChange((doc) => heard.push(doc))
    w.looks.attach()
    await w.looks.pin(proto, { title: 'Head', note: 'n', url: 'http://localhost:1/a' })
    expect(heard.map((d) => [d.sessionId, d.looks.length])).toEqual([['proto', 1]])
    w.remove(['proto'])
    expect(w.settings.has('looks:proto')).toBe(false)
    expect(w.looks.get('proto').looks).toEqual([])
  })
})

describe('pin_look with a page (html)', () => {
  it('draws the page on the host and keeps the picture, so a thread with no dev server and no screenshot tool still shows a look', async () => {
    const pages: string[] = []
    const w = world({
      drawPage: async (html) => {
        pages.push(html)
        return { png: pictureBytes('page.png', 'drawn'), contentHeight: 900, capturedHeight: 900 }
      }
    })
    const proto = w.add({})
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', html: '<!doctype html><p>Head</p>' })).toMatch(/^Pinned look A: "Head"/)
    expect(pages).toEqual(['<!doctype html><p>Head</p>'])
    const [look] = w.looks.get('proto').looks
    expect(look.picture).toMatch(/\.png$/)
    expect((await readFile(look.picture!)).equals(pictureBytes('page.png', 'drawn'))).toBe(true)
    // The page is kept beside its picture, and the picture holds it whole.
    expect(look.page).toBe(look.picture!.replace(/\.png$/, '.html'))
    expect(await readFile(look.page!, 'utf8')).toBe('<!doctype html><p>Head</p>')
    expect(look.pageHeight).toBeUndefined()
  })

  it('a page taller than a capture holds is cut, and the answer, the look and the build say so; the build reads the page itself', async () => {
    const w = world({ drawPage: async () => ({ png: pictureBytes('page.png', 'top'), contentHeight: 6_212, capturedHeight: 4_000 }) })
    const proto = w.add({})
    expect(await w.looks.pin(proto, { title: 'Long', note: 'n', html: '<!doctype html><main>…</main>' })).toMatch(
      /^Pinned look A: "Long" \([\w-]+\); round 1 has 1 look\. Its picture holds the page's first 4,000px of 6,212px; the page itself is kept for the build\.$/
    )
    const [look] = w.looks.get('proto').looks
    expect(look.pageHeight).toBe(6_212)
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toMatchObject({ title: 'Build Long' })
    const [start] = w.started
    expect(start.text).toContain('The look was shown as a page, with no branch: its code is the page below.')
    expect(start.text).toContain(`Picture: ${look.picture} (attached), the page's first 4,000px of 6,212px`)
    expect(start.text).toContain(`The page itself, self-contained HTML: ${look.page} (attached)`)
    expect(start.opts?.attachments).toContainEqual({ path: look.page, name: 'Long.html', kind: 'file', mime: 'text/html' })
  })

  it('refuses in words: both a file and a page, a host that cannot draw, a page that drew nothing', async () => {
    const w = world({ drawPage: async () => ({ png: Buffer.from('not a picture at all'), contentHeight: 10, capturedHeight: 10 }) })
    const proto = w.add({})
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', html: '<p/>', picture: await w.picture('a.png') })).toBe('refused: give picture or html, not both.')
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', html: '<p/>' })).toBe('refused: the page drew no picture the app can keep. Save a picture of the look as a file and pass its path as picture.')
    const none = world()
    expect(await none.looks.pin(none.add({}), { title: 'Head', note: 'n', html: '<p/>' })).toBe('refused: this host cannot draw a page. Save a picture of the look as a file and pass its path as picture.')
    const broken = world({
      drawPage: async () => {
        throw new Error('The preview window is not available in this build.')
      }
    })
    expect(await broken.looks.pin(broken.add({}), { title: 'Head', note: 'n', html: '<p/>' })).toBe('refused: the page could not be drawn (The preview window is not available in this build.).')
    expect(w.looks.get('proto').looks).toEqual([])
  })
})

describe("his notes for a build's brief (hisNotesOf)", () => {
  type Row = { seq: number; event: { type: 'user-text'; text: string; by?: UserTextBy } }
  const rowsOf = (texts: { text: string; by?: UserTextBy }[]): Row[] => texts.map((each, i) => ({ seq: i + 1, event: { type: 'user-text', ...each } }))
  /** The store's read: after a seq, a limit, oldest first or newest first. */
  const reader = (rows: Row[]) => async (opts: { afterSeq: number; limit: number; whereSql: string; newest?: boolean }) => {
    // The store's filter: the second read asks for his rows alone, before the limit.
    const mine = opts.whereSql.includes("'$.by.kind'")
    const after = rows.filter((row) => row.seq > opts.afterSeq && (!mine || (row.event.by ? his(row.event.by) : false)))
    return (opts.newest ? [...after].reverse() : after).slice(0, opts.limit) as never
  }
  const his = (by: UserTextBy): boolean => by.kind === 'owner'

  it("skips the thread's first message and other writers, and keeps the newest of a long thread, oldest first", async () => {
    const rows = rowsOf([
      { text: 'Prototype the menu', by: { kind: 'owner' } },
      ...Array.from({ length: 300 }, (_, i) => ({ text: `note ${i + 1}`, by: { kind: 'owner' } as UserTextBy })),
      { text: 'a report from a subagent', by: { kind: 'thread', sessionId: 'sub' } },
      { text: 'Build B, with tighter rows', by: { kind: 'owner' } }
    ])
    const notes = await hisNotesOf(reader(rows), his, 3)
    expect(notes).toEqual(['note 299', 'note 300', 'Build B, with tighter rows'])
    // A long run of reports after his last word does not hide it: his rows are picked before the limit.
    const buried = rowsOf([
      { text: 'Prototype the menu', by: { kind: 'owner' } },
      { text: 'Build B, with tighter rows', by: { kind: 'owner' } },
      ...Array.from({ length: 500 }, (_, i) => ({ text: `report ${i}`, by: { kind: 'thread', sessionId: 'sub' } as UserTextBy }))
    ])
    expect(await hisNotesOf(reader(buried), his)).toEqual(['Build B, with tighter rows'])
    expect(await hisNotesOf(reader(rows.slice(0, 1)), his)).toEqual([])
    expect(await hisNotesOf(reader([]), his)).toEqual([])
  })
})

describe('the words and the state (shared/looks.ts)', () => {
  it('letters looks A to Z, then AA', () => {
    expect([0, 1, 25, 26, 27].map(lookLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB'])
  })

  it('"Showing you N looks": the newest round, once the thread has stopped working and he has picked none of it', async () => {
    const w = world()
    const proto = w.add({})
    expect(showingCount({ status: 'idle' }, w.looks.get('proto'))).toBe(0)
    for (const title of ['Head', 'Feed', 'Two modes']) await w.looks.pin(proto, { title, note: 'n', url: 'http://localhost:1/a' })
    const doc = w.looks.get('proto')
    // Still building: nothing is being shown yet.
    for (const status of ['running', 'starting', 'queued']) expect(showingCount({ status }, doc)).toBe(0)
    for (const status of ['idle', 'done', 'waiting', 'error', 'stopped', 'paused']) expect(showingCount({ status }, doc)).toBe(3)
    expect(showingWords(3)).toBe('Showing you 3 looks')
    expect(showingWords(1)).toBe('Showing you 1 look')
    // Told to leave its dev server running, it ends its turn watching that server: with looks pinned and no
    // subagent out it has stopped, and shows them. A subagent still out means it works on.
    expect(showingCount({ status: 'watching', background: { agents: [] } }, doc)).toBe(3)
    expect(showingCount({ status: 'watching' }, doc)).toBe(3)
    expect(showingCount({ status: 'watching', background: { agents: ['sub1'] } }, doc)).toBe(0)
    expect(looksAtWork({ status: 'watching' }, 0)).toBe(true)
    expect(looksAtWork({ status: 'watching' }, 3)).toBe(false)
    // Only a shell task is a preview: a monitor, a workflow or a cron is work it still waits on.
    expect(looksAtWork({ status: 'watching', background: { agents: [], tasks: [{ kind: 'shell' }] } }, 3)).toBe(false)
    for (const kind of ['monitor', 'workflow', 'cron', 'agent', 'other']) expect(looksAtWork({ status: 'watching', background: { agents: [], tasks: [{ kind: 'shell' }, { kind }] } }, 3)).toBe(true)
    // The rail holds no looks: a root prototype watching no more than a preview reads settled there.
    expect(watchesPreview({ status: 'watching', threadType: 'prototype', background: { agents: [], tasks: [{ kind: 'shell' }] } })).toBe(true)
    expect(watchesPreview({ status: 'watching', threadType: 'prototype', background: { agents: ['s'], tasks: [] } })).toBe(false)
    expect(watchesPreview({ status: 'watching', threadType: 'implementation', background: { agents: [], tasks: [] } })).toBe(false)
    expect(watchesPreview({ status: 'watching', threadType: 'prototype', parentId: 'x', background: { agents: [], tasks: [] } })).toBe(false)
    expect(watchesPreview({ status: 'running', threadType: 'prototype' })).toBe(false)
    // A second round shows its own count.
    await w.looks.pin(proto, { title: 'Head 2', note: 'n', url: 'http://localhost:1/a', round: 2 })
    expect(showingCount({ status: 'idle' }, w.looks.get('proto'))).toBe(1)
  })

  it('the board digest carries the newest round as small pictures, four at most, and says when a look is picked', async () => {
    const w = world()
    const proto = w.add({})
    expect(digestLooks({ status: 'idle' }, w.looks.get('proto'))).toBeNull()
    for (const title of ['A1', 'B1', 'C1', 'D1', 'E1']) await w.looks.pin(proto, { title, note: 'n', picture: await w.picture(`${title}.png`) })
    const doc = w.looks.get('proto')
    const digest = digestLooks({ status: 'idle' }, doc)!
    expect(digest).toMatchObject({ count: 5, round: 1, showing: true })
    expect(digest.picked).toBeUndefined()
    expect(digest.thumbs.map((t) => t.title)).toEqual(['A1', 'B1', 'C1', 'D1'])
    expect(digest.thumbs[0].thumb).toBe(doc.looks[0].thumb)
    expect(digestLooks({ status: 'running' }, doc)!.showing).toBe(false)
    const picked = { ...doc, picks: [{ lookId: doc.looks[1].id, threadId: 'built1', at: 5, rev: doc.looks[1].rev }] }
    expect(digestLooks({ status: 'idle' }, picked)).toMatchObject({ showing: false, picked: 'B1' })
    expect(showingCount({ status: 'idle' }, picked)).toBe(0)
    expect(letterOf(doc.looks, doc.looks[1].id)).toBe('B')
  })
})

describe('Build this', () => {
  const pinThree = async (w: ReturnType<typeof world>, proto: SessionMeta): Promise<void> => {
    await w.looks.pin(proto, { title: 'Head', note: 'Status leads', picture: await w.picture('a.png'), url: 'http://localhost:5199/a', branch: 'proto/menu' })
    await w.looks.pin(proto, { title: 'Feed', note: 'One list by time', picture: await w.picture('b.png') })
    await w.looks.pin(proto, { title: 'Two modes', note: 'Board and feed, a toggle', url: 'http://localhost:5199/c' })
  }

  it('his press starts an implementation thread seeded with the look, its branch and his notes, in the prototype\'s batch, and tells the master which look won', async () => {
    const w = world({ hisNotes: async () => ['Tighter rows on B, and drop the avatars', '   '], membership: (s) => (s.masterId ? { masterId: s.masterId } : {}) })
    w.add({ id: 'master', threadType: 'chat', isMaster: true, title: 'Menu batch' })
    const proto = w.add({ masterId: 'master', startedBy: 'master', context1m: true })
    await pinThree(w, proto)
    const lookB = w.looks.get('proto').looks[1]
    const built = await w.looks.build(proto, saw(w.looks, proto, { look: lookB.id, notes: 'Keep the search field' }), { kind: 'owner' })
    expect(built).toEqual({ threadId: 'built1', title: 'Build Feed' })
    const [start] = w.started
    expect(start.input).toMatchObject({
      threadType: 'implementation',
      title: 'Build Feed',
      projectId: 'p1',
      workspaceId: 'w1',
      provider: 'claude',
      model: 'claude-opus-5-5',
      reasoning: 'high',
      context1m: true,
      parentId: null,
      startedBy: 'proto',
      masterId: 'master'
    })
    // His press is a new thread of his: no access is named, so the host gives his New threads set's.
    expect(start.input).not.toHaveProperty('permission')
    expect(start.opts?.by).toEqual({ kind: 'owner' })
    // The brief: the look, its branch, his words, his word with the pick.
    expect(start.text).toContain('Build the look he picked from the prototype thread "Menu looks" (proto): look B, "Feed".')
    expect(start.text).toContain('What sets it apart: One list by time')
    expect(start.text).toContain("Its code is on the scratch branch proto/menu, beside the other looks: take this one's alone. That branch is a prototype and never merges")
    expect(start.text).toContain(`Picture: ${lookB.picture} (attached)`)
    expect(start.text).toContain('What he wrote in the prototype thread, oldest first:\n> Tighter rows on B, and drop the avatars')
    expect(start.text).toContain('With the pick he said: Keep the search field')
    // The prototype thread and the look's picture ride along.
    expect(start.opts?.attachments).toEqual([
      { path: 'thread:proto', name: 'Menu looks', kind: 'thread', sessionId: 'proto' },
      { path: lookB.picture, name: 'Feed.png', kind: 'image', mime: 'image/png' }
    ])
    // The pick is kept, and the thread is no longer showing looks.
    const doc = w.looks.get('proto')
    expect(doc.picks).toMatchObject([{ lookId: lookB.id, threadId: 'built1' }])
    expect(showingCount({ status: 'idle' }, doc)).toBe(0)
    // The master hears which look won, once.
    expect(w.reports).toHaveLength(1)
    expect(w.reports[0]).toMatchObject({ to: 'master', agentId: 'proto' })
    expect(w.reports[0].text).toContain('he picked a look from prototype thread "Menu looks" (proto): look B, "Feed" (One list by time)')
    expect(w.reports[0].text).toContain('Implementation thread "Build Feed" (built1) is building it in your batch, from the scratch branch proto/menu. Continue')
  })

  it("the thread's own build_look starts nothing on its own recommendation: only on his own word, submitted after the picture as it stands was pinned", async () => {
    const w = world()
    w.add({ id: 'master', threadType: 'chat' })
    const proto = w.add({ masterId: 'master' })
    // He queued "show me three versions" while it worked: submitted before any look was pinned.
    w.looks.heard('proto', { kind: 'owner' })
    await pinThree(w, proto)
    const refused = 'refused: he has written nothing in this thread since "Two modes" was pinned as it stands, so he has not picked it. Show him the looks, say which you would pick, and wait for his word; his Build this starts the build itself.'
    const thread = { kind: 'thread', sessionId: 'proto' } as const
    expect(await w.looks.build(proto, { look: 'C' }, thread)).toBe(refused)
    // A master's message, another thread's, the app's: none is his word.
    for (const by of [{ kind: 'thread', sessionId: 'master' }, { kind: 'app' }, { kind: 'key', keyId: 'k', owner: false }] as const) w.looks.heard('proto', by)
    expect(await w.looks.build(proto, { look: 'C' }, thread)).toBe(refused)
    // His notes on a look reach the thread as his message, but by the looks' own path: they grant nothing either.
    w.looks.note('proto', { lookId: w.looks.get('proto').looks[0].id, text: 'Bigger title' }, { kind: 'owner' })
    expect(await w.looks.build(proto, { look: 'C' }, thread)).toBe(refused)
    expect(w.started).toEqual([])
    // His answer on its card, or a message he types now: the thread may act on it.
    w.looks.heard('proto', { kind: 'key', keyId: 'phone', owner: true })
    expect(await w.looks.build(proto, { look: 'C' }, thread)).toMatchObject({ threadId: 'built1' })
    // The master is told the thread started it, the brief says so, and the pick keeps who started it.
    expect(w.reports[0].text).toContain('the prototype thread started the build of a look, after a message of his, from prototype thread "Menu looks" (proto): look C')
    expect(w.reports[0].text).not.toContain('he picked a look')
    expect(w.started[0].text).toContain('Build the look the prototype thread started on his word from the prototype thread "Menu looks"')
    expect(w.looks.get('proto').picks).toMatchObject([{ by: 'thread' }])
    // A look pinned again after his word is a picture he has not seen: no build of it on the thread's call.
    await w.looks.pin(proto, { title: 'Feed', note: 'Denser', url: 'http://localhost:5199/b2' })
    expect(await w.looks.build(proto, { look: 'B' }, thread)).toMatch(/^refused: he has written nothing in this thread since "Feed"/)
    // His press on B, then: the master hears what each build was, the thread's on his word and his own pick.
    const b = w.looks.get('proto').looks[1]
    await w.looks.build(proto, { look: b.id, rev: b.rev }, { kind: 'owner' })
    expect(w.reports[1].text).toContain('he picked a look from prototype thread')
    expect(w.reports[1].text).toContain('Before it, the thread started look C, "Two modes" (built1) on his word; that build stands until he says otherwise.')
    expect(w.looks.get('proto').picks.map((pick) => pick.by)).toEqual(['thread', 'him'])
  })

  it("the thread's own build_look takes a letter or a title, starts an agent's child at the prototype's access, and answers where the pick went", async () => {
    const w = world()
    const proto = w.add({ permission: 'edits' })
    await pinThree(w, proto)
    w.looks.heard('proto', { kind: 'owner' }, 1e12)
    const said = buildAnswer(await w.looks.build(proto, { look: 'c' }, { kind: 'thread', sessionId: 'proto' }))
    expect(said).toBe('Started implementation thread "Build Two modes" (built1) for that look. It builds the pick; this thread builds nothing more of it.')
    expect(w.started[0].input).toMatchObject({ permission: 'edits', title: 'Build Two modes' })
    // A look with no picture attaches the thread alone, and says where it ran live.
    expect(w.started[0].opts?.attachments).toEqual([{ path: 'thread:proto', name: 'Menu looks', kind: 'thread', sessionId: 'proto' }])
    expect(w.started[0].text).toContain("It ran live at http://localhost:5199/c while the prototype thread's server was up.")
    // No master and no starter: nobody to tell.
    expect(w.reports).toEqual([])
    expect((await w.looks.build(proto, { look: 'Feed' }, { kind: 'thread', sessionId: 'proto' })) as { title: string }).toMatchObject({ title: 'Build Feed' })
    expect((await w.looks.build(proto, { look: 'look A' }, { kind: 'thread', sessionId: 'proto' })) as { title: string }).toMatchObject({ title: 'Build Head' })
  })

  it('a look already picked answers its build and starts nothing more; an archived build starts again', async () => {
    const w = world()
    const proto = w.add({})
    await pinThree(w, proto)
    const first = await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toEqual(first)
    expect(w.started).toHaveLength(1)
    w.sessions.set('built1', { ...w.sessions.get('built1')!, archived: true })
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toMatchObject({ threadId: 'built2' })
    // The look built again replaces its own pick: one a look.
    expect(w.looks.get('proto').picks).toMatchObject([{ threadId: 'built2' }])
  })

  it('a pick is of the picture he saw: a look pinned again is a new picture, his press on an old one is refused, and the earlier build stands', async () => {
    const w = world()
    w.add({ id: 'master', threadType: 'chat' })
    const proto = w.add({ masterId: 'master' })
    await pinThree(w, proto)
    const seen = w.looks.get('proto').looks[0]
    expect(seen.rev).toMatch(/^[\w-]{6}$/)
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: seen.id, rev: seen.rev }), { kind: 'owner' })).toMatchObject({ threadId: 'built1' })
    expect(w.looks.get('proto').picks).toMatchObject([{ lookId: seen.id, rev: seen.rev, threadId: 'built1' }])
    // The thread pins A again: the same look, a new picture. It is not the one he picked.
    await w.looks.pin(proto, { title: 'Head', note: 'Status leads, denser', url: 'http://localhost:5199/a2' })
    const now = w.looks.get('proto').looks[0]
    expect(now.id).toBe(seen.id)
    expect(now.rev).not.toBe(seen.rev)
    expect(pickOf(w.looks.get('proto'), now)).toBeUndefined()
    expect(pickOf(w.looks.get('proto'), seen)).toMatchObject({ threadId: 'built1' })
    // A press made from the old picture, landing after the new one: refused, nothing starts.
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: seen.id, rev: seen.rev }), { kind: 'owner' })).toBe('refused: "Head" was pinned again since you saw it. Look at it again, then pick it.')
    expect(w.started).toHaveLength(1)
    // His press on the new picture is a build of its own; the first build's pick stays beside it.
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: now.id, rev: now.rev }), { kind: 'owner' })).toMatchObject({ threadId: 'built2' })
    expect(w.looks.get('proto').picks).toMatchObject([
      { rev: seen.rev, threadId: 'built1' },
      { rev: now.rev, threadId: 'built2' }
    ])
    expect(w.reports[1].text).toContain('Before it, he picked an earlier picture of look A, "Head" (built1); that build stands')
  })

  it('a press joins only a build of the very picture it saw; a row from before revisions keeps its pick on its own picture; a press naming no picture is refused', async () => {
    let release = (): void => {}
    const w = world({}, {})
    const proto = w.add({})
    await pinThree(w, proto)
    const first = w.looks.get('proto').looks[0]
    const plain = (w.looks as unknown as { deps: LooksDeps }).deps.registry.startWith
    ;(w.looks as unknown as { deps: LooksDeps }).deps.registry.startWith = async (input, text, opts) => {
      await new Promise<void>((resolve) => (release = resolve))
      return plain(input, text, opts)
    }
    // A starts; the thread pins A again while it does, and a press on the new picture comes from another window.
    const starting = w.looks.build(proto, { look: first.id, rev: first.rev }, { kind: 'owner' })
    await w.looks.pin(proto, { title: 'Head', note: 'Status leads, denser', url: 'http://localhost:5199/a2' })
    const now = w.looks.get('proto').looks[0]
    expect(await w.looks.build(proto, { look: now.id, rev: now.rev }, { kind: 'owner' })).toBe(
      'refused: the build of another picture of this look is starting. Once it has started, pick "Head" again if he wants that one built too.'
    )
    release()
    expect(await starting).toMatchObject({ threadId: 'built1' })
    // A press that names no picture (an older app) is refused; the thread's own call names none, and is gated by his word.
    expect(await w.looks.build(proto, { look: now.id }, { kind: 'owner' })).toBe('refused: this press does not say which picture of "Head" you saw. Look at it again, then pick it.')

    // A row kept before revisions: its pick stays bound to its own picture, and a picture pinned over it is not picked.
    const old = world()
    old.add({})
    old.settings.set(
      'looks:proto',
      JSON.stringify({ sessionId: 'proto', looks: [{ id: 'a', round: 1, title: 'Head', note: 'n', url: 'http://localhost:5199/a', at: 7 }], picks: [{ lookId: 'a', threadId: 'b1', at: 8 }] })
    )
    const read = old.looks.get('proto')
    expect(read.looks[0].rev).toBe('legacy-7')
    expect(read.picks[0].rev).toBe('legacy-7')
    expect(pickOf(read, read.looks[0])).toMatchObject({ threadId: 'b1' })
    await old.looks.pin(old.sessions.get('proto')!, { title: 'Head', note: 'n2', url: 'http://localhost:5199/a2' })
    const repinned = old.looks.get('proto')
    expect(pickOf(repinned, repinned.looks[0])).toBeUndefined()
    expect(pickOf(repinned, read.looks[0])).toMatchObject({ threadId: 'b1' })
  })

  it('a second look he picks starts a second build and the first stands: each look keeps its own build, and the master hears both', async () => {
    const w = world()
    w.add({ id: 'master', threadType: 'chat' })
    const proto = w.add({ masterId: 'master' })
    await pinThree(w, proto)
    const [head, feed] = w.looks.get('proto').looks
    const first = await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })
    const second = await w.looks.build(proto, saw(w.looks, proto, { look: 'B' }), { kind: 'owner' })
    expect(first).toMatchObject({ threadId: 'built1' })
    expect(second).toMatchObject({ threadId: 'built2' })
    expect(w.looks.get('proto').picks).toMatchObject([
      { lookId: head.id, threadId: 'built1' },
      { lookId: feed.id, threadId: 'built2' }
    ])
    // A press on either answers its own build: nothing more starts, and no pick is lost.
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toEqual(first)
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'B' }), { kind: 'owner' })).toEqual(second)
    expect(w.started).toHaveLength(2)
    // The master is never told the first look lost: the second report names the build that stands.
    expect(w.reports).toHaveLength(2)
    expect(w.reports[0].text).not.toContain('before it')
    expect(w.reports[1].text).toContain('look B, "Feed"')
    expect(w.reports[1].text).toContain('Before it, he picked look A, "Head" (built1); that build stands until he says otherwise.')
    for (const report of w.reports) expect(report.text).not.toContain('were not picked')
    expect(digestLooks({ status: 'idle' }, w.looks.get('proto'))).toMatchObject({ showing: false, picked: 'Feed' })
  })

  it('one pick makes one build: a press after a start whose message failed, or whose host exited, finds the build its row left', async () => {
    let fail: 'after-row' | 'before-row' | null = 'after-row'
    const w = world({}, {})
    const proto = w.add({})
    await pinThree(w, proto)
    const plain = (w.looks as unknown as { deps: LooksDeps }).deps.registry.startWith
    ;(w.looks as unknown as { deps: LooksDeps }).deps.registry.startWith = async (input, text, opts) => {
      if (fail === 'before-row') throw new Error('the store is closed')
      const made = await plain(input, text, opts)
      if (fail === 'after-row') {
        w.sessions.set(made.id, { ...made, status: 'error' })
        throw new Error('the harness would not start')
      }
      return made
    }
    // The row stood, its message did not go: the pick names it, and the answer says where it is.
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toBe(
      'refused: the build thread "Build Head" (built1) was made but did not start (the harness would not start). It is error: open it and send it its first message, or archive it and pick again.'
    )
    expect(w.looks.get('proto').picks).toMatchObject([{ threadId: 'built1' }])
    // The second press starts nothing: it answers the build that exists.
    fail = null
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toEqual({ threadId: 'built1', title: 'Build Head' })
    expect(w.started).toHaveLength(1)
    // A start that failed before any row keeps no pick, and the next press starts it.
    fail = 'before-row'
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'B' }), { kind: 'owner' })).toBe('refused: the build did not start (the store is closed).')
    fail = null
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'B' }), { kind: 'owner' })).toMatchObject({ title: 'Build Feed' })
  })

  it('two presses at once on one look start one build; a press on another look while it starts is refused, not answered with the first', async () => {
    const w = world()
    const proto = w.add({})
    await pinThree(w, proto)
    const [a, b, other] = await Promise.all([
      w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' }),
      w.looks.build(proto, saw(w.looks, proto, { look: 'Head' }), { kind: 'owner' }),
      w.looks.build(proto, saw(w.looks, proto, { look: 'B' }), { kind: 'owner' })
    ])
    expect(a).toEqual(b)
    expect(other).toBe('refused: the build of another look of this thread is starting. Once it has started, pick "Feed" again if he wants that one built too.')
    expect(w.started).toHaveLength(1)
    expect(w.looks.get('proto').picks).toMatchObject([{ lookId: w.looks.get('proto').looks[0].id }])
  })

  it('Build this is his press: a thread, a host or the app on the socket is refused there', () => {
    expect(pressRefusal({ kind: 'owner' })).toBeNull()
    expect(pressRefusal({ kind: 'key', keyId: 'k', owner: false })).toBeNull()
    for (const by of [{ kind: 'thread', sessionId: 'other' }, { kind: 'host', environmentId: 'mac' }, { kind: 'app' }] as const) {
      expect(pressRefusal(by)).toBe('a thread picks a look with its own build_look tool, on his word; Build this is his press')
    }
  })

  it("the look's picture rides to the build as a picture a harness takes: its kind and its mime", async () => {
    const w = world()
    const proto = w.add({})
    await pinThree(w, proto)
    await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })
    const head = w.looks.get('proto').looks[0]
    expect(w.started[0].opts?.attachments?.[1]).toEqual({ path: head.picture, name: 'Head.png', kind: 'image', mime: 'image/png' })
  })

  it('a prototype deleted while its build starts gets no row back', async () => {
    const w = world()
    const proto = w.add({})
    await pinThree(w, proto)
    w.looks.attach()
    const registry = (w.looks as unknown as { deps: LooksDeps }).deps.registry
    const start = registry.startWith
    registry.startWith = async (...args) => {
      w.sessions.delete('proto')
      w.remove(['proto'])
      return start(...args)
    }
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toMatchObject({ threadId: 'built1' })
    expect(w.settings.has('looks:proto')).toBe(false)
    expect(w.reports).toEqual([])
  })

  it('a key without approve is held to its ceiling', async () => {
    const w = world()
    const proto = w.add({})
    await pinThree(w, proto)
    await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'key', keyId: 'k', owner: false }, 'edits')
    expect(w.started[0].opts?.ceiling).toBe('edits')
  })

  it('refuses in words: no looks yet, an unknown look, a thread that is no prototype, a start that failed', async () => {
    const w = world()
    const proto = w.add({})
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), { kind: 'owner' })).toBe('refused: this thread has pinned no looks yet; pin them with pin_look first.')
    await pinThree(w, proto)
    expect(await w.looks.build(proto, saw(w.looks, proto, { look: 'Z' }), { kind: 'owner' })).toBe('refused: no look "Z". The newest round has A "Head", B "Feed", C "Two modes".')
    const chat = w.add({ id: 'chat', threadType: 'chat' })
    expect(await w.looks.build(chat, saw(w.looks, chat, { look: 'A' }), { kind: 'owner' })).toMatch(/^refused: build_look is a prototype thread's tool/)
    const failing = world({})
    const p2 = failing.add({})
    await pinThree(failing, p2)
    ;(failing.looks as unknown as { deps: LooksDeps }).deps.registry.startWith = async () => {
      throw new Error('the host is at its cap')
    }
    expect(await failing.looks.build(p2, saw(failing.looks, p2, { look: 'A' }), { kind: 'owner' })).toBe('refused: the build did not start (the host is at its cap).')
    expect(failing.looks.get('proto').picks).toEqual([])
  })

  it('the brief says so when the look was a picture alone, and names the round when there is more than one', () => {
    const doc: ThreadLooks = {
      sessionId: 'proto',
      picks: [],
      looks: [
        { id: 'a', round: 1, title: 'Head', note: 'n', at: 1 },
        { id: 'b', round: 2, title: 'Head, tighter', note: 'Rows at 28px', picture: '/x/b.png', thumb: '/x/b.png', at: 2 }
      ]
    }
    const text = buildBrief({ id: 'proto', title: 'Menu looks' }, doc, doc.looks[1], [])
    expect(text).toContain('look A of round 2, "Head, tighter"')
    expect(text).toContain('The look was shown as a picture alone: there is no code to start from.')
    expect(text).not.toContain('What he wrote')
    expect(text).not.toContain('With the pick he said')
  })
})

describe('the pictures on disk', () => {
  it('a replaced picture takes a path of its own, and the one before it stays on disk for a build that already named it', async () => {
    const w = world({ scale: async () => ({ width: 10, height: 10, small: Buffer.from('small') }) })
    const proto = w.add({})
    await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.png', 'first') })
    const first = w.looks.get('proto').looks[0]
    // The same kind of file again: a window that kept the first by its path must not show it for the second.
    await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.png', 'second') })
    const second = w.looks.get('proto').looks[0]
    expect(second.id).toBe(first.id)
    expect(second.picture).not.toBe(first.picture)
    expect(second.thumb).not.toBe(first.thumb)
    expect((await readFile(second.picture!)).equals(pictureBytes('a.png', 'second'))).toBe(true)
    // A build that picked the look a moment before the replacement still reads the picture it named.
    expect((await readFile(first.picture!)).equals(pictureBytes('a.png', 'first'))).toBe(true)
    expect((await stat(first.thumb!)).isFile()).toBe(true)
    // Another kind of file, then no picture at all.
    await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.webp') })
    expect(w.looks.get('proto').looks[0].picture!.endsWith('.webp')).toBe(true)
    await w.looks.pin(proto, { title: 'Head', note: 'n', url: 'http://localhost:1/a' })
    expect(w.looks.get('proto').looks[0].picture).toBeUndefined()
  })

  it('keeps the bytes it checked: a path swapped after the read changes nothing, and a small copy that cannot be written is the picture itself', async () => {
    let swapped = ''
    const w = world({
      scale: async () => {
        // The path now names something else: the look keeps what was read.
        await writeFile(swapped, 'not a picture any more')
        return null
      }
    })
    const proto = w.add({})
    swapped = await w.picture('a.png', 'as read')
    await w.looks.pin(proto, { title: 'Head', note: 'n', picture: swapped })
    expect((await readFile(w.looks.get('proto').looks[0].picture!)).equals(pictureBytes('a.png', 'as read'))).toBe(true)
  })

  // POSIX alone: mkfifo, and a folder made read-only by its mode (an unprivileged user's).
  it.skipIf(process.platform === 'win32')('a named pipe with a picture\'s name is refused at once, never waited on', async () => {
    const w = world()
    const proto = w.add({})
    const pipe = join(root, 'pipe.png')
    execFileSync('mkfifo', [pipe])
    const said = await Promise.race([w.looks.pin(proto, { title: 'Head', note: 'n', picture: pipe }), new Promise<string>((resolve) => setTimeout(() => resolve('waited'), 2_000))])
    expect(said).toBe(`refused: no picture at ${pipe}.`)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a small copy whose write fails leaves no file behind, and the picture stands in for it', async () => {
    const dir = join(root, 'attachments', 'proto', 'looks')
    // The folder takes the picture, then turns read-only before the small copy's write: that write really fails.
    const w = world({
      scale: async () => {
        await chmod(dir, 0o555)
        return { width: 100, height: 50, small: Buffer.from('small') }
      }
    })
    const proto = w.add({})
    try {
      expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.png') })).toMatch(/^Pinned look A/)
    } finally {
      await chmod(dir, 0o755)
    }
    const [look] = w.looks.get('proto').looks
    expect(look).toMatchObject({ width: 100, height: 50 })
    expect(look.thumb).toBe(look.picture)
    expect(await readdir(dir)).toEqual([look.picture!.slice(dir.length + 1)])
  })

  it("refuses to keep a picture when the thread's looks folder is a link to another place", async () => {
    const w = world()
    const proto = w.add({})
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await mkdir(join(root, 'attachments', 'proto'), { recursive: true })
    await symlink(elsewhere, join(root, 'attachments', 'proto', 'looks'))
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.png') })).toBe("refused: the picture could not be kept (the thread's looks folder is a link to another place).")
    expect(await readdir(elsewhere)).toEqual([])
    expect(w.looks.get('proto').looks).toEqual([])
  })

  it('pins made at once land one after another: the same title is one look, and a full round stays full', async () => {
    const w = world()
    const proto = w.add({})
    const said = await Promise.all([
      w.looks.pin(proto, { title: 'Head', note: 'first', picture: await w.picture('a.png') }),
      w.looks.pin(proto, { title: 'Head', note: 'second', picture: await w.picture('b.png') }),
      w.looks.pin(proto, { title: 'Feed', note: 'n', picture: await w.picture('c.png') })
    ])
    expect(said.map((line) => line.split(':')[0])).toEqual(['Pinned look A', 'Replaced look A', 'Pinned look B'])
    expect(w.looks.get('proto').looks.map((l) => [l.title, l.note])).toEqual([
      ['Head', 'second'],
      ['Feed', 'n']
    ])
    const full = world()
    const p2 = full.add({})
    const many = await Promise.all(Array.from({ length: LOOKS_PER_ROUND_MAX + 2 }, (_, i) => full.looks.pin(p2, { title: `Look ${i}`, note: 'n', url: 'http://localhost:1/a' })))
    expect(many.filter((line) => line.startsWith('Pinned'))).toHaveLength(LOOKS_PER_ROUND_MAX)
    expect(full.looks.get('proto').looks).toHaveLength(LOOKS_PER_ROUND_MAX)
  })

  it('a thread deleted while its picture is copied gets no row back, and the copy goes', async () => {
    const w = world({
      scale: async () => {
        w.sessions.delete('proto')
        w.remove(['proto'])
        return null
      }
    })
    const proto = w.add({})
    w.looks.attach()
    expect(await w.looks.pin(proto, { title: 'Head', note: 'n', picture: await w.picture('a.png') })).toBe('refused: this thread is gone.')
    expect(w.settings.has('looks:proto')).toBe(false)
    expect(await readdir(join(root, 'attachments', 'proto', 'looks'))).toEqual([])
  })
})

describe("a prototype's settle report (orchestration.ts prototypeLooksLines)", () => {
  const doc: ThreadLooks = {
    sessionId: 'proto',
    picks: [],
    looks: [
      { id: 'a', round: 1, title: 'Head', note: 'Status leads', picture: '/att/looks/a.png', thumb: '/att/looks/a.thumb.png', url: 'http://localhost:5199/a', at: 1 },
      { id: 'b', round: 1, title: 'Feed', note: 'One list by time', picture: '/att/looks/b.png', thumb: '/att/looks/b.png', at: 2 }
    ]
  }

  it('names each look it is showing with its picture and live address, so a master can show them on', () => {
    expect(prototypeLooksLines(meta({ status: 'idle' }), doc)).toBe(
      '\nIt is showing him 2 looks; he picks one in the thread, and the pick starts its build. Never pick for him.\nA "Head": Status leads Picture: /att/looks/a.png Live: http://localhost:5199/a\nB "Feed": One list by time Picture: /att/looks/b.png'
    )
  })

  it('says nothing while the thread still works, once he has picked, for a subagent, or for another type', () => {
    expect(prototypeLooksLines(meta({ status: 'running' }), doc)).toBe('')
    expect(prototypeLooksLines(meta({ status: 'idle' }), { ...doc, picks: [{ lookId: 'b', threadId: 't', at: 3 }] })).toBe('')
    expect(prototypeLooksLines(meta({ status: 'idle', parentId: 'x' }), doc)).toBe('')
    expect(prototypeLooksLines(meta({ status: 'idle', threadType: 'implementation' }), doc)).toBe('')
    expect(prototypeLooksLines(meta({ status: 'idle' }), { looks: [], picks: [] })).toBe('')
  })

  it('says them for a thread that ended its turn watching its own dev server, and not while a subagent of it is out', () => {
    const watching = (agents: string[]) => meta({ status: 'watching', background: { tasks: [], agents, batch: null, watchingSince: 1 } })
    expect(prototypeLooksLines(watching([]), doc)).toContain('It is showing him 2 looks')
    expect(prototypeLooksLines(watching(['sub1']), doc)).toBe('')
  })
})

describe("what a build runs on (buildRunOf)", () => {
  const proto = { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: true } as const

  it("is the prototype's own model, effort and window with no recipe row", () => {
    expect(buildRunOf(proto)).toEqual({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: true })
  })

  it("is the implementer row of the master's recipe where there is one: its model, its effort and window where the model takes them", () => {
    expect(buildRunOf(proto, { model: 'claude-opus-5-5', reasoning: 'xhigh', context1m: true })).toEqual({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'xhigh', context1m: true })
    // A row that names only a model takes that model's own default effort, and no window it did not ask for.
    const plain = buildRunOf(proto, { model: 'claude-opus-5-5' })
    expect(plain).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', context1m: false })
    // A model of another provider routes to it.
    expect(buildRunOf(proto, { model: 'gpt-6.2-sol', reasoning: 'high' })).toMatchObject({ provider: 'codex', model: 'gpt-6.2-sol', reasoning: 'high', context1m: false })
  })

  it("falls back to the prototype's own when the row names a model no provider serves", () => {
    expect(buildRunOf(proto, { model: 'no-such-model' })).toEqual({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: true })
  })

  it('Build this starts the thread on that row', async () => {
    const w = world({ implementer: () => ({ model: 'claude-opus-5-5', reasoning: 'high', context1m: true }) })
    const p = w.add({ model: 'claude-fable-5-2', masterId: 'master' })
    await w.looks.pin(p, { title: 'Head', note: 'n', url: 'http://localhost:1/a' })
    await w.looks.build(p, saw(w.looks, p, { look: 'A' }), { kind: 'owner' })
    expect(w.started[0].input).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true })
  })
})

describe('his notes on a look', () => {
  /** A world that delivers his messages, as his own composer does (forward.ts `deliverAsPerson`). */
  const noting = (deliver?: (thread: SessionMeta, text: string, by: UserTextBy) => Promise<void | 'sent' | 'steered' | null>) => {
    const sent: { sessionId: string; text: string; by?: UserTextBy }[] = []
    const w = world({
      deliver: async (thread, text, by) => {
        if (!deliver) {
          sent.push({ sessionId: thread.id, text, by })
          return 'sent'
        }
        const went = await deliver(thread, text, by)
        return went === undefined ? 'sent' : went
      }
    })
    return { ...w, sent }
  }
  const pinTwo = async (w: ReturnType<typeof world>, proto: SessionMeta): Promise<[string, string]> => {
    await w.looks.pin(proto, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    await w.looks.pin(proto, { title: 'Feed', note: 'One list by time', url: 'http://localhost:5199/b' })
    const [a, b] = w.looks.get(proto.id).looks
    return [a.id, b.id]
  }
  const owner: UserTextBy = { kind: 'owner' }

  it('keeps his note at once, trimmed, with its point, and pushes the row', async () => {
    const w = noting()
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    const pushed: ThreadLooks[] = []
    w.looks.onChange((doc) => pushed.push(doc))
    const rev = w.looks.get('proto').looks[0].rev
    const doc = w.looks.note('proto', { lookId: a, text: '  Bigger title  ', point: { x: 0.4, y: 0.1, what: 'h1 "Menu"' }, rev, size: 'Phone', theme: 'Dark' }, owner)
    expect(typeof doc).toBe('object')
    const [note] = notesOf(doc as ThreadLooks)
    expect(note).toMatchObject({ lookId: a, text: 'Bigger title', point: { x: 0.4, y: 0.1, what: 'h1 "Menu"' }, size: 'Phone', theme: 'Dark' })
    expect(note.id).toHaveLength(10)
    expect(note.sentAt).toBeUndefined()
    expect(pushed).toHaveLength(1)
    expect(JSON.parse(w.settings.get('looks:proto')!).notes).toHaveLength(1)
    // A pin after it keeps the notes.
    await w.looks.pin(proto, { title: 'Two modes', note: 'A toggle', url: 'http://localhost:5199/c' })
    expect(notesOf(w.looks.get('proto'))).toHaveLength(1)
  })

  it('refuses in words: a thread on the socket, an unknown look, no words, a thread that is no prototype, a full thread', async () => {
    const w = noting()
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    expect(w.looks.note('proto', { lookId: a, text: 'x' }, { kind: 'thread', sessionId: 'proto' })).toBe('refused: a note on a look is his to write, from his own window.')
    expect(w.looks.note('proto', { lookId: 'nope', text: 'x' }, owner)).toBe("refused: that look is not one of this thread's looks.")
    expect(w.looks.note('proto', { lookId: a, text: '   ' }, owner)).toBe('refused: a note needs words.')
    expect(w.looks.note('proto', { lookId: a, text: 'x', point: { x: 2, y: 0 } }, owner)).toMatch(/^refused: a point is two fractions/)
    w.add({ id: 'chat', threadType: 'chat' })
    expect(w.looks.note('chat', { lookId: a, text: 'x' }, owner)).toBe('refused: notes are on the looks of a prototype thread, and this is not one.')
    expect(w.looks.note('gone', { lookId: a, text: 'x' }, owner)).toBe('refused: this thread is gone.')
    expect(notesOf(w.looks.get('proto'))).toEqual([])
    for (let i = 0; i < LOOK_NOTES_MAX; i++) w.looks.note('proto', { lookId: a, text: `n${i}` }, owner)
    expect(w.looks.note('proto', { lookId: a, text: 'one more' }, owner)).toBe(`refused: this thread keeps ${LOOK_NOTES_MAX} notes at most. Send them, or remove some.`)
    // Once sent, the oldest sent note makes room.
    await w.looks.sendNotes('proto', owner)
    const doc = w.looks.note('proto', { lookId: a, text: 'one more' }, owner) as ThreadLooks
    expect(notesOf(doc)).toHaveLength(LOOK_NOTES_MAX)
    expect(notesOf(doc)[0].text).toBe('n1')
    expect(notesOf(doc).at(-1)!.text).toBe('one more')
  })

  it('sends every unsent note as one message of his, each look named, and stamps them only after', async () => {
    const w = noting()
    const proto = w.add({})
    const [a, b] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: b, text: 'Drop the avatars' }, owner)
    w.looks.note('proto', { lookId: a, text: 'Bigger title', point: { x: 0.4, y: 0.1 }, rev: w.looks.get('proto').looks[0].rev }, owner)
    const doc = (await w.looks.sendNotes('proto', owner)) as ThreadLooks
    expect(w.sent).toEqual([
      {
        sessionId: 'proto',
        by: owner,
        text: 'Notes on the looks:\n- Look A, "Head", at 40% across, 10% down: Bigger title\n- Look B, "Feed": Drop the avatars'
      }
    ])
    expect(notesOf(doc).every((note) => typeof note.sentAt === 'number')).toBe(true)
    expect(unsentNotes(w.looks.get('proto'))).toEqual([])
    // None unsent: refused, and nothing more is sent.
    expect(await w.looks.sendNotes('proto', owner)).toBe('refused: no notes wait to be sent.')
    expect(w.sent).toHaveLength(1)
    // Only his press sends.
    w.looks.note('proto', { lookId: a, text: 'Again' }, owner)
    expect(await w.looks.sendNotes('proto', { kind: 'thread', sessionId: 'proto' })).toBe('refused: a note on a look is his to write, from his own window.')
    expect(w.sent).toHaveLength(1)
  })

  it('a failed send stamps nothing and says why', async () => {
    const w = noting(async () => {
      throw new Error('the host is at its cap')
    })
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
    expect(await w.looks.sendNotes('proto', owner)).toBe('refused: the notes were not sent (the host is at its cap).')
    expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
  })

  it('a paused thread is refused before anything is delivered, and its notes stay unsent', async () => {
    const deliver = vi.fn(async () => 'sent' as const)
    const w = noting(deliver)
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
    w.sessions.set('proto', { ...w.sessions.get('proto')!, status: 'paused' })
    expect(await w.looks.sendNotes('proto', owner)).toBe('refused: "Menu looks" is paused. Resume it, then send the notes.')
    expect(deliver).not.toHaveBeenCalled()
    expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
  })

  it('a delivery that could not take the notes (null) is refused and stamps nothing; a later send goes', async () => {
    let answer: 'sent' | null = null
    const w = noting(async () => answer)
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
    const pushed: ThreadLooks[] = []
    w.looks.onChange((doc) => pushed.push(doc))
    expect(await w.looks.sendNotes('proto', owner)).toBe('refused: "Menu looks" could not take the notes just now. They are kept: send them again in a moment.')
    expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
    expect(pushed).toEqual([])
    answer = 'sent'
    expect(typeof (await w.looks.sendNotes('proto', owner))).toBe('object')
    expect(unsentNotes(w.looks.get('proto'))).toEqual([])
  })

  describe("the receipt is the thread's own log", () => {
    /** A world whose log is `log`: a delivery writes to it only when `writes`, and fails when `fails`. */
    const logged = (how: { writes: boolean; fails?: boolean; answer?: 'sent' | null }) => {
      const log: { seq: number; text: string; at: number }[] = []
      const w = world({
        deliver: async (_thread, text) => {
          if (how.writes) log.unshift({ seq: (log[0]?.seq ?? 0) + 1, text, at: 1 })
          if (how.fails) throw new Error('the harness did not start')
          return how.answer === undefined ? 'sent' : how.answer
        },
        hisRows: async () => [...log]
      })
      return { ...w, log }
    }

    it('a send that fails after its row is written is sent: the notes are stamped, and a second press sends nothing', async () => {
      const w = logged({ writes: true, fails: true })
      const proto = w.add({})
      const [a] = await pinTwo(w, proto)
      w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
      expect(typeof (await w.looks.sendNotes('proto', owner))).toBe('object')
      expect(unsentNotes(w.looks.get('proto'))).toEqual([])
      expect(w.log).toHaveLength(1)
      expect(await w.looks.sendNotes('proto', owner)).toBe('refused: no notes wait to be sent.')
      expect(w.log).toHaveLength(1)
    })

    it('a send that fails with no row written is refused with its reason, and stamps nothing', async () => {
      const w = logged({ writes: false, fails: true })
      const proto = w.add({})
      const [a] = await pinTwo(w, proto)
      w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
      expect(await w.looks.sendNotes('proto', owner)).toBe('refused: the notes were not sent (the harness did not start).')
      expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
    })

    it('a send that answers well with no row on the log is not sent', async () => {
      const w = logged({ writes: false })
      const proto = w.add({})
      const [a] = await pinTwo(w, proto)
      w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
      expect(await w.looks.sendNotes('proto', owner)).toBe('refused: "Menu looks" could not take the notes just now. They are kept: send them again in a moment.')
      expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
    })

    it('the same words on the log from before are no receipt for this send', async () => {
      const w = logged({ writes: false })
      const proto = w.add({})
      const [a] = await pinTwo(w, proto)
      w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
      // An earlier message of his, word for word what this send would write.
      w.log.push({ seq: 3, text: notesMessage(w.looks.get('proto').looks, unsentNotes(w.looks.get('proto'))), at: 1 })
      expect(await w.looks.sendNotes('proto', owner)).toBe('refused: "Menu looks" could not take the notes just now. They are kept: send them again in a moment.')
      expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
    })
  })

  it('two sends at once send once', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const sent: string[] = []
    const w = noting(async (_thread, text) => {
      sent.push(text)
      await gate
    })
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner)
    const first = w.looks.sendNotes('proto', owner)
    const second = w.looks.sendNotes('proto', owner)
    release()
    const [one, two] = await Promise.all([first, second])
    expect(one).toEqual(two)
    expect(sent).toEqual(['Note on look A, "Head": Bigger title'])
  })

  it('removes a note that has not been sent, and refuses one that has', async () => {
    const w = noting()
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    const kept = notesOf(w.looks.note('proto', { lookId: a, text: 'Keep' }, owner) as ThreadLooks)[0]
    await w.looks.sendNotes('proto', owner)
    const gone = notesOf(w.looks.note('proto', { lookId: a, text: 'Take back' }, owner) as ThreadLooks).at(-1)!
    expect(notesOf(w.looks.removeNote('proto', gone.id, owner) as ThreadLooks).map((note) => note.text)).toEqual(['Keep'])
    expect(w.looks.removeNote('proto', kept.id, owner)).toBe('refused: that note has reached the thread already, so it stays.')
    expect(w.looks.removeNote('proto', 'nope', owner)).toBe('refused: no such note on this thread.')
    expect(w.looks.removeNote('proto', kept.id, { kind: 'thread', sessionId: 'proto' })).toBe('refused: a note on a look is his to write, from his own window.')
  })

  it('a note in a send that is under way cannot be removed until the send ends: a removed note never reaches the thread', async () => {
    let release = (): void => {}
    let fail = true
    const gate = (): Promise<void> => new Promise<void>((resolve) => (release = resolve))
    const w = noting(async () => {
      await gate()
      if (fail) throw new Error('the host is at its cap')
    })
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    const note = notesOf(w.looks.note('proto', { lookId: a, text: 'Bigger title' }, owner) as ThreadLooks)[0]
    const sending = w.looks.sendNotes('proto', owner)
    // Pressed while the send waits: held, not taken out from under it.
    expect(w.looks.removeNote('proto', note.id, owner)).toBe('refused: that note is being sent now. Once the send ends, remove it if it did not go.')
    // A note he writes during the send is not part of it, and is his to remove.
    const later = notesOf(w.looks.note('proto', { lookId: a, text: 'Later' }, owner) as ThreadLooks).at(-1)!
    expect(typeof w.looks.removeNote('proto', later.id, owner)).toBe('object')
    await Promise.resolve()
    release()
    expect(await sending).toBe('refused: the notes were not sent (the host is at its cap).')
    // The send gave them back: now he may take it out, and the next send carries nothing of it.
    expect(notesOf(w.looks.removeNote('proto', note.id, owner) as ThreadLooks)).toEqual([])
    fail = false
    expect(await w.looks.sendNotes('proto', owner)).toBe('refused: no notes wait to be sent.')
  })

  it('is his alone: a key that is not his own neither writes, removes nor sends, and an archived thread is not brought back', async () => {
    const w = noting()
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    const guest: UserTextBy = { kind: 'key', keyId: 'k1', owner: false }
    const mine: UserTextBy = { kind: 'key', keyId: 'k2', owner: true }
    const refusal = 'refused: a note on a look is his to write, from his own window.'
    expect(w.looks.note('proto', { lookId: a, text: 'x' }, guest)).toBe(refusal)
    const kept = notesOf(w.looks.note('proto', { lookId: a, text: 'From his phone' }, mine) as ThreadLooks)[0]
    expect(w.looks.removeNote('proto', kept.id, guest)).toBe(refusal)
    expect(await w.looks.sendNotes('proto', guest)).toBe(refusal)
    expect(w.sent).toEqual([])
    w.sessions.set('proto', { ...w.sessions.get('proto')!, archived: true })
    expect(await w.looks.sendNotes('proto', mine)).toBe('refused: "Menu looks" is archived. Restore it, then send the notes.')
    expect(unsentNotes(w.looks.get('proto'))).toHaveLength(1)
  })

  it('a point is bound to the picture it was placed on: pinned again under its title, the note says it was the earlier picture, in his message and the brief; one sent with no picture named is words alone (I R4-S5, R5-S4)', async () => {
    const w = noting()
    const proto = w.add({})
    const [a] = await pinTwo(w, proto)
    const first = w.looks.get('proto').looks[0].rev
    w.looks.note('proto', { lookId: a, text: 'Too much room here', point: { x: 0.4, y: 0.1, what: 'h1' }, rev: first }, owner)
    w.looks.note('proto', { lookId: a, text: 'Warmer' }, owner)
    expect(notesOf(w.looks.get('proto'))[0].rev).toBe(first)
    // Before a re-pin the point is on the look as it stands.
    expect(noteLine(w.looks.get('proto').looks, notesOf(w.looks.get('proto'))[0])).toBe('look A, "Head", at h1 (40% across, 10% down): Too much room here')
    await w.looks.pin(proto, { title: 'Head', note: 'Status leads, quieter', url: 'http://localhost:5199/a2' })
    const doc = w.looks.get('proto')
    expect(doc.looks[0].rev).not.toBe(first)
    expect(noteLine(doc.looks, notesOf(doc)[0])).toBe('look A, "Head", on the picture before it was pinned again, at h1 (40% across, 10% down): Too much room here')
    // A note with no point has nothing to place.
    expect(noteLine(doc.looks, notesOf(doc)[1])).toBe('look A, "Head": Warmer')
    // A point placed on the new picture is on it.
    w.looks.note('proto', { lookId: a, text: 'Better', point: { x: 0.2, y: 0.2 }, rev: doc.looks[0].rev }, owner)
    expect(noteLine(w.looks.get('proto').looks, notesOf(w.looks.get('proto'))[2])).toBe('look A, "Head", at 20% across, 20% down: Better')
    // A point an older window sends with no revision could be of either picture: its words are kept, with no point.
    const bare = notesOf(w.looks.note('proto', { lookId: a, text: 'Here', point: { x: 0.3, y: 0.3 } }, owner) as ThreadLooks).at(-1)!
    expect(bare).toMatchObject({ text: 'Here' })
    expect(bare.point).toBeUndefined()
    expect(bare.rev).toBeUndefined()
    expect(noteLine(w.looks.get('proto').looks, bare)).toBe('look A, "Head": Here')
    await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), owner)
    expect(w.started[0].text).toContain('> on the picture before it was pinned again, at h1 (40% across, 10% down): Too much room here\n')
    expect(w.started[0].text).toContain('> at 20% across, 20% down: Better')
  })

  it("the build's brief carries his notes on the picked look, sent or not, and none of another look's", async () => {
    const w = noting()
    const proto = w.add({})
    const [a, b] = await pinTwo(w, proto)
    w.looks.note('proto', { lookId: a, text: 'Bigger title\nand bolder', point: { x: 0.4, y: 0.1, what: 'h1' }, rev: w.looks.get('proto').looks[0].rev, size: 'Phone' }, owner)
    await w.looks.sendNotes('proto', owner)
    w.looks.note('proto', { lookId: a, text: 'Keep the search' }, owner)
    w.looks.note('proto', { lookId: b, text: 'Not this one' }, owner)
    await w.looks.build(proto, saw(w.looks, proto, { look: 'A' }), owner)
    const text = w.started[0].text
    expect(text).toContain('His notes on this look:\n> at h1 (40% across, 10% down of Phone): Bigger title\n> and bolder\n> Keep the search\n')
    expect(text).not.toContain('Not this one')
    expect(text.indexOf('His notes on this look:')).toBeLessThan(text.indexOf('The prototype thread is attached'))
    // No notes: the brief is as it was.
    const doc = w.looks.get('proto')
    expect(buildBrief({ id: 'proto', title: 'Menu looks' }, { ...doc, notes: [] }, doc.looks[1], [])).not.toContain('His notes')
    expect(buildBrief({ id: 'proto', title: 'Menu looks' }, { ...doc, notes: undefined }, doc.looks[1], [])).toBe(buildBrief({ id: 'proto', title: 'Menu looks' }, { ...doc, notes: [] }, doc.looks[1], []))
  })
})

describe('the Prototypes place (looks.list)', () => {
  it("answers the looks of the project's root prototypes that pinned one, archived ones included", async () => {
    const held: { sessions?: Map<string, SessionMeta> } = {}
    const w = world({}, { list: (opts) => [...held.sessions!.values()].filter((s) => opts.archived === undefined || !!s.archived === opts.archived) })
    held.sessions = w.sessions
    const proto = w.add({})
    const old = w.add({ id: 'old', archived: true })
    w.add({ id: 'empty' })
    const child = w.add({ id: 'child', parentId: 'proto' })
    const elsewhere = w.add({ id: 'elsewhere', projectId: 'p2' })
    const chat = w.add({ id: 'chat', threadType: 'chat' })
    for (const s of [proto, old, elsewhere]) await w.looks.pin(s, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    // A chat and a subagent never pin; their rows are written here to prove the list reads no further than prototype roots.
    for (const s of [child, chat]) w.settings.set(`looks:${s.id}`, JSON.stringify({ sessionId: s.id, looks: w.looks.get('proto').looks, picks: [] }))
    expect(w.looks.list('p1').map((doc) => doc.sessionId).sort()).toEqual(['old', 'proto'])
    expect(w.looks.list('p2').map((doc) => doc.sessionId)).toEqual(['elsewhere'])
    expect(w.looks.list('p3')).toEqual([])
  })
})

describe('the words of his notes (shared/looks.ts)', () => {
  const looks = [
    { id: 'a', round: 1, title: 'Head', note: 'n', at: 1 },
    { id: 'b', round: 1, title: 'Feed', note: 'n', at: 2 },
    { id: 'c', round: 2, title: 'Feed, tighter', note: 'n', at: 3 }
  ]
  const note = (over: Partial<LookNote>): LookNote => ({ id: 'n', lookId: 'a', text: 'Bigger', at: 1, ...over })

  it('reads the notes of a row, of a look, and the unsent ones; a row from before notes has none', () => {
    const doc = { notes: [note({ id: '1' }), note({ id: '2', lookId: 'b', sentAt: 5 }), note({ id: '3' })] }
    expect(notesOf(undefined)).toEqual([])
    expect(notesOf({})).toEqual([])
    expect(notesOn(doc, 'a').map((n) => n.id)).toEqual(['1', '3'])
    expect(unsentNotes(doc).map((n) => n.id)).toEqual(['1', '3'])
  })

  it('says where a note points: what is there, the view he had, how far across and down', () => {
    expect(pointWords(note({}))).toBe('')
    expect(pointWords(note({ point: { x: 0.404, y: 1 } }))).toBe('at 40% across, 100% down')
    expect(pointWords(note({ point: { x: 0, y: 0.5, what: 'button "Save"' }, size: 'Phone', theme: 'Dark' }))).toBe('at button "Save" (0% across, 50% down of Phone, Dark)')
    expect(pointWords(note({ point: { x: 0.5, y: 0.5 }, theme: 'Light' }))).toBe('at 50% across, 50% down of Light')
  })

  it('names a look by its letter and title, and its round once there is more than one', () => {
    expect(lookNamed(looks.slice(0, 2), looks[1])).toBe('look B, "Feed"')
    expect(lookNamed(looks, looks[2])).toBe('look A, "Feed, tighter" (round 2)')
    expect(noteLine(looks, note({ lookId: 'gone', text: '  Bigger  ' }))).toBe('a look no longer pinned: Bigger')
  })

  it('one note is one line; several are a list in the order of the looks, then of writing', () => {
    expect(notesMessage(looks.slice(0, 2), [note({ lookId: 'b', point: { x: 0.1, y: 0.2 } })])).toBe('Note on look B, "Feed", at 10% across, 20% down: Bigger')
    expect(
      notesMessage(looks, [note({ id: '1', lookId: 'c', text: 'Later', at: 1 }), note({ id: '2', lookId: 'a', text: 'Two\nlines', at: 3 }), note({ id: '3', lookId: 'a', text: 'First', at: 2 })])
    ).toBe(
      ['Notes on the looks:', '- Look A, "Head" (round 1): First', '- Look A, "Head" (round 1): Two\n  lines', '- Look A, "Feed, tighter" (round 2): Later'].join('\n')
    )
  })
})
