import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkScope } from '@shared/work'
import { workClock } from '../clock'
import type { ToolCtx, WorkCtx } from '../modules'
import { ensureGuestTables, GUEST_LINKS_TABLE } from '../guests/store'
import { lifeos } from '.'
import { linksNamed, pageText, personPageTool, resolvePerson } from './people'

const NOW = new Date(2026, 10, 23, 12).getTime()
beforeEach(() => void vi.setSystemTime(NOW))
afterEach(() => vi.useRealTimers())

/*
 * person_page on a LifeOS that stands in: who it finds, the sector it reads
 * (the thread's own, never another), the guest links it asks LifeOS about,
 * and the page it answers.
 */

const people = [
  { _id: 'p_maya', name: 'Maya Chen', emails: ['maya@school.edu'], lastAt: NOW - 1000 },
  { _id: 'p_tom', name: 'Tom Beck', emails: ['tom@school.edu'] },
  { _id: 'p_tom2', name: 'Tom Rivera', emails: [] }
]
const page = {
  person: { _id: 'p_maya', name: 'Maya Chen', notes: 'Runs the front desk.', emails: ['maya@school.edu'], phones: ['5551110000'] },
  lastAt: Date.UTC(2026, 10, 19, 15, 0),
  mail: [{ _id: 'mt1', subject: 'Bracket for Friday', snippet: 'Here it is', lastMessageAt: Date.UTC(2026, 10, 19, 5, 30), unread: true }],
  coming: [{ _id: 'ev1', title: 'Tryouts', startsAt: Date.UTC(2026, 10, 21, 18, 0), location: 'Arena' }, { _id: 'ev2', title: 'Conference', startsAt: Date.UTC(2026, 10, 22), allDay: true }],
  recent: [],
  tasks: [
    { _id: 't1', title: 'Send the bracket', status: 'todo', relation: 'asked' as const },
    { _id: 't2', title: 'Seat list', status: 'todo', dueAt: Date.UTC(2026, 10, 24, 14, 0), relation: 'waiting' as const }
  ],
  shared: [{ table: 'docs' as const, id: 'd1', title: 'Run of show' }]
}

let db: DatabaseSync
let asked: { fn: string; args: Record<string, unknown> }[]
let ctx: WorkCtx

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  ensureGuestTables(db)
  asked = []
  ctx = {
    db,
    clock: workClock('America/Chicago'),
    lifeos: {
      owner: () => ({
        query: async (fn: string, args: Record<string, unknown>) => {
          asked.push({ fn, args })
          if (fn === 'people:directory') return args.sector === 'purdue' ? people : []
          if (fn === 'people:page') return args.id === 'p_maya' ? page : null
          return null
        }
      })
    }
  } as unknown as WorkCtx
})

const link = (id: string, name: string, source: object, over: { expires?: number; revoked?: number | null; created?: number } = {}) =>
  db
    .prepare(`INSERT INTO ${GUEST_LINKS_TABLE} (id, secret_hash, name, source, title, role, created_at, expires_at, revoked_at, by_session) VALUES (?, 'h', ?, ?, 't', 'comment', ?, ?, ?, NULL)`)
    .run(id, name, JSON.stringify(source), over.created ?? NOW - 10, over.expires ?? NOW + 86_400_000, over.revoked ?? null)

const scope = (over: Partial<WorkScope> = {}): WorkScope => ({ sessionId: 't1', workspaceId: 'ws', sector: 'purdue', host: 'env_box', away: false, routineRunId: null, shared: () => false, ...over })
const run = async (args: unknown, s: WorkScope = scope()) => {
  const parsed = personPageTool.input.safeParse(args)
  if (!parsed.success) throw new Error(parsed.error.message)
  const answer = await personPageTool.run(parsed.data, { ...ctx, sessionId: 't1', scope: s, signal: new AbortController().signal } as ToolCtx)
  return { text: (answer.content[0] as { text: string }).text, isError: answer.isError === true }
}

describe('resolvePerson', () => {
  it('finds by id, by address in any case, by whole name, and by every word asked', () => {
    expect(resolvePerson(people, 'p_tom')).toEqual({ person: people[1] })
    expect(resolvePerson(people, 'MAYA@school.edu')).toEqual({ person: people[0] })
    expect(resolvePerson(people, 'maya  chen')).toEqual({ person: people[0] })
    expect(resolvePerson(people, 'chen')).toEqual({ person: people[0] })
  })
  it('names everyone an ask fits more than one of, and says none for an unknown address', () => {
    expect(resolvePerson(people, 'Tom')).toEqual({ several: [people[1], people[2]] })
    expect(resolvePerson(people, 'nobody@school.edu')).toEqual({ none: true })
  })
})

describe('linksNamed', () => {
  it('keeps live links named for them, folded for case and accents, newest first, one an item', () => {
    const held = [
      { name: 'maya chen', table: 'docs' as const, id: 'd1', role: 'view', expiresAt: NOW + 1, createdAt: 1 },
      { name: 'Maya  Chen', table: 'docs' as const, id: 'd1', role: 'edit', expiresAt: NOW + 1, createdAt: 2 },
      { name: 'Máya Chen', table: 'sheets' as const, id: 's1', role: 'view', expiresAt: NOW + 1, createdAt: 3 },
      { name: 'Maya Chen', table: 'docs' as const, id: 'd_old', role: 'view', expiresAt: NOW - 1, createdAt: 4 },
      { name: 'Tom Beck', table: 'docs' as const, id: 'd2', role: 'view', expiresAt: NOW + 1, createdAt: 5 }
    ]
    expect(linksNamed(held, 'Maya Chen', NOW).map((l) => [l.id, l.role])).toEqual([
      ['s1', 'view'],
      ['d1', 'edit']
    ])
  })
})

describe('person_page', () => {
  it("answers the page in the thread's own sector, asking LifeOS about the links named for them", async () => {
    link('g1', 'Maya Chen', { at: 'lifeos', table: 'docs', id: 'd1' })
    link('g2', 'Maya Chen', { at: 'lifeos', table: 'sheets', id: 's9' }, { revoked: NOW - 5 })
    link('g3', 'Tom Beck', { at: 'lifeos', table: 'docs', id: 'd2' })
    const { text, isError } = await run({ person: 'Maya' })
    expect(isError).toBe(false)
    expect(asked).toEqual([
      { fn: 'people:directory', args: { sector: 'purdue' } },
      { fn: 'people:page', args: { id: 'p_maya', sector: 'purdue', shared: [{ table: 'docs', id: 'd1' }] } }
    ])
    expect(text).toContain('# Maya Chen (person p_maya, purdue)')
    expect(text).toContain('- Bracket for Friday, 2026-11-18 11:30 PM Central, unread (mail thread mt1)')
    expect(text).toContain('## Asked for by them\n- Send the bracket (task t1, todo)')
    expect(text).toContain('## Waiting on them\n- Seat list, due 2026-11-24 8:00 AM Central (task t2, todo)')
    expect(text).toContain('- Tryouts, 2026-11-21 12:00 PM Central, Arena (event ev1)')
    expect(text).toContain('- Conference, 2026-11-22 (event ev2)')
    expect(text).toContain('- Run of show (document d1), can comment until')
  })

  it('never reads another sector than its own, and a Work Chat must name one', async () => {
    expect(await run({ person: 'Maya', sector: 'cosmic' })).toEqual({ text: 'This thread reads only the purdue sector.', isError: true })
    expect(await run({ person: 'Maya' }, scope({ workspaceId: null, sector: null }))).toEqual({ text: 'Name a built-in sector: this chat reads every one.', isError: true })
    expect(await run({ person: 'Maya' }, scope({ sector: null }))).toEqual({ text: 'This workspace is linked to no LifeOS sector.', isError: true })
    expect(asked).toEqual([])
    expect((await run({ person: 'Maya', sector: 'purdue' }, scope({ workspaceId: null, sector: null }))).isError).toBe(false)
  })

  it('says who it could not tell apart, and who is not in the sector', async () => {
    expect((await run({ person: 'Tom' })).text).toBe("Several of purdue's people match Tom: Tom Beck (p_tom), Tom Rivera (p_tom2). Ask again by id.")
    expect(await run({ person: 'Pat' })).toEqual({ text: "No one in purdue's people is Pat. Check the name, or find them with work_search, and ask again.", isError: true })
  })

  it('is listed to a Work thread as read-only, by the lifeos pillar', () => {
    const tools = lifeos.tools!(scope())
    expect(tools.map((t) => [t.name, t.readOnly])).toEqual([['person_page', true]])
  })

  it('lists the Microsoft forms they answered, and nothing else when that is all', () => {
    const quiet = { ...page, mail: [], coming: [], recent: [], tasks: [], shared: [], person: { ...page.person, notes: '', phones: [] }, lastAt: undefined }
    const text = pageText(quiet, [], 'purdue', 'America/Chicago', [{ formId: 'f1', title: 'Spring LAN sign-up', at: null }])
    expect(text).toContain('## Answered\n- Spring LAN sign-up (Microsoft form f1)')
    expect(text).not.toContain('Nothing live')
    expect(pageText(quiet, [], 'purdue', 'America/Chicago', [])).not.toContain('Answered')
  })

  it('says when nothing is live with them', () => {
    const quiet = { ...page, mail: [], coming: [], tasks: [], shared: [], person: { ...page.person, notes: '', phones: [] }, lastAt: undefined }
    expect(pageText(quiet, [], 'purdue', 'America/Chicago')).toBe('# Maya Chen (person p_maya, purdue)\nAddresses: maya@school.edu\n\nNothing live with them in purdue.')
  })

  it('lists the meetings set up with them: bookings and polls answered, his titles, times and states', () => {
    const quiet = { ...page, mail: [], coming: [], recent: [], tasks: [], shared: [], person: { ...page.person, notes: '', phones: [] }, lastAt: undefined }
    const text = pageText(quiet, [], 'purdue', 'America/Chicago', [], {
      bookings: [{ id: 'b1', pageId: 'g1', title: 'Office hours', start: Date.UTC(2026, 10, 25, 15, 0), end: Date.UTC(2026, 10, 25, 15, 30), state: 'booked' }],
      polls: [{ id: 'p1', title: 'Spring planning', at: Date.UTC(2026, 10, 20, 16, 0), state: 'open' }]
    })
    expect(text).toContain(
      '## Meetings set up\n- Booked Office hours, 2026-11-25 9:00 AM Central, booked (booking b1)\n- Answered the poll Spring planning, 2026-11-20 10:00 AM Central, open (poll p1)'
    )
    expect(text).not.toContain('Nothing live')
    expect(pageText(quiet, [], 'purdue', 'America/Chicago', [], { bookings: [], polls: [] })).not.toContain('Meetings set up')
  })

  it('says the withhold in its own section and reads the rest of the page', () => {
    const text = pageText(page, [], 'purdue', 'America/Chicago', [], { withheld: 'refused: withheld.' })
    expect(text).toContain('## Meetings set up\nrefused: withheld.')
    expect(text).toContain('## Asked for by them')
  })
})

describe("person_page's meetings, through the meet pillar", () => {
  const withWorkspace = (routine: boolean, meetAnswer: unknown) => {
    db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT)')
    db.prepare("INSERT INTO workspaces (id, kind, sector) VALUES ('ws', 'work', 'purdue')").run()
    const query = async (fn: string, args: Record<string, unknown>) => {
      asked.push({ fn, args })
      if (fn === 'people:directory') return people
      if (fn === 'people:page') return page
      if (fn === 'meetPeople:byPerson') return meetAnswer
      return null
    }
    ctx = { ...ctx, lifeos: { owner: () => ({ query, mutation: query }) }, scopeOf: () => ({ routineRunId: routine ? 'run1' : null }) } as unknown as WorkCtx
  }

  it("asks for this workspace's sector with their addresses, and lists what comes back", async () => {
    withWorkspace(false, { bookings: [{ _id: 'b1', pageId: 'g1', title: 'Office hours', start: Date.UTC(2026, 10, 25, 15, 0), end: 0, state: 'booked' }], polls: [] })
    const { text } = await run({ person: 'Maya' })
    expect(asked.find((a) => a.fn === 'meetPeople:byPerson')?.args).toEqual({ sector: 'purdue', emails: ['maya@school.edu'] })
    expect(text).toContain('## Meetings set up\n- Booked Office hours, 2026-11-25 9:00 AM Central, booked (booking b1)')
  })

  it("tells a routine's thread in Purdue the withhold, reads nothing of meet, and still answers the page", async () => {
    withWorkspace(true, { bookings: [{ _id: 'b1', pageId: 'g1', title: 'Secret', start: 0, end: 0, state: 'booked' }], polls: [] })
    const { text, isError } = await run({ person: 'Maya' })
    expect(isError).toBe(false)
    expect(asked.some((a) => a.fn === 'meetPeople:byPerson')).toBe(false)
    expect(text).toContain("## Meetings set up\nrefused: a routine's thread does not read Purdue answers")
    expect(text).toContain('# Maya Chen (person p_maya, purdue)')
    expect(text).not.toContain('Secret')
  })

  it('names the meetings in its description, beside the forms answered', () => {
    expect(personPageTool.description).toContain('Microsoft forms they answered')
    expect(personPageTool.description).toContain('meetings set up with them')
  })
})
