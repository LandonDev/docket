import { describe, expect, it } from 'vitest'
import { batchAtWork, masterRunning, ownWork, subsOf, threadAtWork, threadWorking } from './mastersRules'

const thread = (status: string, id = 'c1') => ({ id, title: 'Lane', status, host: 'box' })
const batch = (id: string, statuses: string[], parent?: string) => ({ id, parent, threads: statuses.map((s, i) => thread(s, `${id}-${i}`)) })

describe('masterRunning: a master at rest over a batch at work counts as running', () => {
  it.each([
    ['starting', true],
    ['running', true],
    ['watching', true],
    ['queued', true],
    // Needs you wins: the reader puts it first, it does not count here
    ['waiting', false],
    // his pause, and what the board says of a failed or stopped thread, stay as they are
    ['paused', false],
    ['error', false],
    ['stopped', false],
    ['idle', false],
    ['done', false]
  ])('a %s thread → %s', (status, running) => {
    expect(masterRunning('watching', batch('m', [status]))).toBe(running)
    expect(masterRunning('idle', batch('m', [status]))).toBe(running)
  })

  it('only a master whose own turn is over: its own turn, his pause or Stop, and a question say themselves', () => {
    for (const status of ['running', 'starting', 'waiting', 'paused', 'stopped', 'error', 'queued']) {
      expect(masterRunning(status, batch('m', ['running']))).toBe(false)
    }
    expect(masterRunning('watching', undefined)).toBe(false)
  })

  it('falls back the moment the last live thread is done', () => {
    expect(masterRunning('watching', batch('m', ['running', 'idle']))).toBe(true)
    // an archived or finished thread leaves the brief: only threads out or asking are in it
    expect(masterRunning('watching', batch('m', ['idle']))).toBe(false)
    expect(masterRunning('watching', batch('m', []))).toBe(false)
  })

  it('a step of the batch’s end counts', () => {
    expect(masterRunning('idle', { ...batch('m', []), runningStep: { name: 'gate', at: 1 } })).toBe(true)
  })

  it('a sub-master’s live threads count for the master above it, at depth two', () => {
    const top = batch('m', [])
    const mid = batch('s1', [], 'm')
    const leaf = batch('s2', ['queued'], 's1')
    const subs = subsOf([top, mid, leaf])
    expect(masterRunning('watching', top, subs)).toBe(true)
    expect(masterRunning('watching', top)).toBe(false)
    // and it falls back when that last one is done
    expect(masterRunning('watching', top, subsOf([top, mid, batch('s2', ['idle'], 's1')]))).toBe(false)
  })

  it('masters that name each other in a ring end', () => {
    const a = batch('a', [], 'b')
    const b = batch('b', [], 'a')
    expect(batchAtWork(a, subsOf([a, b]))).toBe(false)
  })
})

describe('threadWorking: a queued thread is not done, and not working either', () => {
  it('holds for a thread starting, running or watching, and for no other', () => {
    for (const status of ['starting', 'running', 'watching']) expect(threadWorking(status)).toBe(true)
    for (const status of ['queued', 'waiting', 'paused', 'idle', 'done', 'error', 'stopped']) expect(threadWorking(status)).toBe(false)
  })
  it('leaves the rule a master reads Running by as it was', () => {
    expect(threadAtWork('queued')).toBe(true)
  })
})

describe('ownWork: what one thread adds to the count of threads working', () => {
  it('counts a thread starting, running or watching, and one at rest over its landing or live subagents', () => {
    for (const status of ['starting', 'running', 'watching']) expect(ownWork({ status })).toBe(1)
    expect(ownWork({ status: 'idle', treeHasLiveWork: true })).toBe(1)
    expect(ownWork({ status: 'done', landing: {} })).toBe(1)
  })
  it('counts nothing queued, done, failed, stopped, paused, idle or waiting on him', () => {
    for (const status of ['queued', 'done', 'error', 'stopped', 'paused', 'idle', 'waiting']) expect(ownWork({ status })).toBe(0)
  })
  it('never counts a subagent, and a master only for its own running turn', () => {
    expect(ownWork({ status: 'running', parentId: 'p' })).toBe(0)
    expect(ownWork({ status: 'running', isMaster: true })).toBe(1)
    for (const status of ['idle', 'watching', 'queued']) expect(ownWork({ status, isMaster: true, treeHasLiveWork: true })).toBe(0)
  })
})
