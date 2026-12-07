import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { LIFEOS_TRIGGER_KINDS } from '@shared/contract-work-routines'
import type { WorkCtx } from '../modules'
import { MEET_TRIGGER_KINDS, MEET_WITHHELD_ROUTINE, meetRoutineRefusal } from './routine'

/* A routine on meet's events: a thread on Purdue's bookings and polls is never started; a job or another job's is. */

const db = new DatabaseSync(':memory:')
db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT)')
db.prepare("INSERT INTO workspaces VALUES ('ws-purdue', 'work', 'purdue'), ('ws-cosmic', 'work', 'cosmic')").run()
const ctx = { db } as unknown as WorkCtx
const on = (...kinds: string[]) => ({ on: 'lifeos' as const, kinds })

describe('meet routines', () => {
  it("are offered on both of LifeOS's meet events, in the form's words", () => {
    expect(MEET_TRIGGER_KINDS.map((k) => LIFEOS_TRIGGER_KINDS[k as keyof typeof LIFEOS_TRIGGER_KINDS])).toEqual(['A booking is made', 'A poll is complete'])
  })

  it('refuse a thread on Purdue bookings or polls', () => {
    expect(meetRoutineRefusal(ctx, { workspaceId: 'ws-purdue', trigger: on('meet.booking.made'), job: null })).toBe(MEET_WITHHELD_ROUTINE)
    expect(meetRoutineRefusal(ctx, { workspaceId: 'ws-purdue', trigger: on('mail.received', 'meet.poll.complete'), job: null })).toBe(MEET_WITHHELD_ROUTINE)
  })

  it('take a job that starts no thread, another job, and every other trigger', () => {
    expect(meetRoutineRefusal(ctx, { workspaceId: 'ws-purdue', trigger: on('meet.booking.made'), job: 'some.job' })).toBeNull()
    expect(meetRoutineRefusal(ctx, { workspaceId: 'ws-cosmic', trigger: on('meet.booking.made'), job: null })).toBeNull()
    expect(meetRoutineRefusal(ctx, { workspaceId: 'ws-purdue', trigger: on('mail.received'), job: null })).toBeNull()
    expect(meetRoutineRefusal(ctx, { workspaceId: 'home', trigger: on('meet.booking.made'), job: null })).toBeNull()
  })
})
