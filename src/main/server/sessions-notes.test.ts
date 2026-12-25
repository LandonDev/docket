import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { SendStoodDown } from './drivers/types'
import {
  NOTES_MECHANICS,
  NOTES_REARM_MS,
  NOTES_REMINDER_CONTEXT,
  WORK_NOTES_MECHANICS,
  STEER_MECHANICS,
  isCommitCall,
  isNoteDecisionCall,
  isNotesCall,
  notesAfterCompaction,
  wrapAsk,
  wrapSteer
} from './notesPrompts'
import { MASTER_MECHANICS, chatSpawnPrompt, implementerSpawnPrompt, orchestratorPrompt } from './orchestration'
import { threadPreamble } from './threads'
import { appNoteDecision, appUpdateNotes, setAppBridge } from './apptools'
import { NOTES_STREAK_STOP } from '@shared/notes'
import { WORK_SETTING_KEY } from '@shared/work'
import { cancelMirrors, threadDigest, writeThreadDigest } from './mirror'
import { readFile } from 'node:fs/promises'

/** One controlled driver: every send is recorded, and the test drives
 *  the harness's events through the captured ctx. */
const sends: string[] = []
/** Host lines the registry put into a live turn (DriverHandle.whisper); the
 *  driver takes them while `whisperTaken`, else answers false. */
const whispers: string[] = []
let whisperTaken = true
let emit: ((e: AgentEvent) => void) | null = null
let returnWhispers: ((texts: string[]) => void) | null = null
/** The lines sent until read, each answered by the test as the driver would: read at the hand-over, or not. */
const reads: ((read: boolean) => void)[] = []
/** Set: the next send waits for it inside the driver, before its last check (`SendOpts.still`). */
let dispatchGate: Promise<void> | null = null
/** Goal calls a Codex harness took (`/goal clear` opens no turn). */
const goals: string[] = []
vi.mock('./drivers', () => {
  const fake = (id: string) => ({
      id,
      start: async (ctx: { emit: (e: AgentEvent) => void; returnWhispers?: (texts: string[]) => void }) => {
        emit = ctx.emit
        returnWhispers = ctx.returnWhispers ?? null
        return {
          send: async (text: string, _attachments?: unknown, opts?: { still?: () => boolean }) => {
            // The driver's own preparation (Codex's first-turn gate, Claude's skills reload), then its last check.
            if (dispatchGate) {
              const gate = dispatchGate
              dispatchGate = null
              await gate
            }
            if (opts?.still && !opts.still()) throw new SendStoodDown()
            sends.push(text)
          },
          whisper: async (text: string, opts?: { untilRead?: boolean }) => {
            if (!whisperTaken) return false
            whispers.push(text)
            // Sent until read: answered at the hook's hand-over, or unread when the turn ends first (claude.ts).
            if (opts?.untilRead) return new Promise<boolean>((read) => void reads.push(read))
            return true
          },
          clearGoal: async () => void goals.push('clear'),
          interrupt: () => {},
          dispose: async () => {}
        }
      }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

beforeEach(async () => {
  sends.length = 0
  goals.length = 0
  dispatchGate = null
  whispers.length = 0
  reads.length = 0
  whisperTaken = true
  emit = null
  returnWhispers = null
  root = await mkdtemp(join(tmpdir(), 'tc-notes-reg-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
})
afterEach(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

async function startThread(): Promise<string> {
  const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
  await registry.send(s.id, 'build it')
  await flush()
  expect(sends.length).toBe(1)
  return s.id
}

const running = (): void => emit!({ type: 'status', status: 'running' })
const settle = (): void => {
  emit!({ type: 'turn-complete' })
  emit!({ type: 'status', status: 'idle' })
}

describe('the reminder after a commit', () => {
  it('a turn that committed without update_notes gets its own reminder turn, once', async () => {
    const id = await startThread()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -am "notes"' } })
    settle()
    await flush()
    expect(sends.length).toBe(2)
    expect(sends[1]).toContain('<notes-reminder reason="commit">')
    const rows = registry.eventsAfter(id, 0).map((r) => r.event)
    expect(rows.some((e) => e.type === 'turn-pass' && e.actions.join() === 'Notes')).toBe(true)
    // The reminder turn ends without a commit: nothing more is owed, and
    // even another commit-only turn before a user message is not nagged.
    running()
    emit!({ type: 'tool-call', callId: 'c2', name: 'Bash', input: { command: 'git merge feature' } })
    settle()
    await flush()
    expect(sends.length).toBe(2)
  })

  it('his Pause while the reminder readies its harness: nothing is sent and no marker written; the reminder stays owed for the next settle (R1-O6)', async () => {
    const id = await startThread()
    let ready!: () => void
    vi.spyOn(registry as unknown as { rebootIfStale: (id: string) => Promise<void> }, 'rebootIfStale').mockImplementationOnce(() => new Promise<void>((r) => (ready = r)))
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -am "notes"' } })
    settle()
    await flush()
    await registry.pauseRun(id)
    ready()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    // His next turn settles: the reminder it still owes goes then.
    await registry.send(id, 'go on')
    await flush()
    settle()
    await flush()
    expect(sends.at(-1)).toContain('<notes-reminder reason="commit">')
  })

  it('his Pause while the completed-turn pass prepares: the pass does not send, writes no marker, and goes at the next settle (R1-O6)', async () => {
    registry.setTurnPass('ws1', { verify: true, build: false, commit: 'off' })
    const id = await startThread()
    let ready!: () => void
    vi.spyOn(registry as unknown as { rebootIfStale: (id: string) => Promise<void> }, 'rebootIfStale').mockImplementationOnce(() => new Promise<void>((r) => (ready = r)))
    const edit = (callId: string): void => {
      emit!({ type: 'tool-call', callId, name: 'Edit', input: { file_path: 'a.ts' } } as AgentEvent)
      emit!({ type: 'tool-result', callId, output: 'ok' } as AgentEvent)
    }
    running()
    edit('e1')
    settle()
    await flush()
    await registry.pauseRun(id)
    ready()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    await registry.send(id, 'go on')
    await flush()
    edit('e2')
    settle()
    await expect.poll(() => sends.at(-1)).toContain('<turn-pass>')
  })

  it('a paused pass still preparing when the next turn settles cannot swallow or repeat its replacement', async () => {
    registry.setTurnPass('ws1', { verify: true, build: false, commit: 'off' })
    const id = await startThread()
    const host = registry as unknown as {
      rebootIfStale(id: string): Promise<void>
      runTurnPass(id: string, pass: unknown): Promise<void>
    }
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const passes = vi.spyOn(host, 'runTurnPass')
    vi.spyOn(host, 'rebootIfStale').mockReturnValueOnce(gate)
    const finishEdit = (callId: string): void => {
      running()
      emit!({ type: 'tool-call', callId, name: 'Edit', input: { file_path: 'a.ts' } } as AgentEvent)
      emit!({ type: 'tool-result', callId, output: 'ok' } as AgentEvent)
      settle()
    }
    finishEdit('before')
    expect(passes).toHaveBeenCalledTimes(1)
    try {
      await registry.pauseRun(id)
      await registry.send(id, 'go on')
      finishEdit('after')
    } finally {
      release()
    }
    await Promise.all(passes.mock.results.map(({ value }) => value))
    expect(sends.map(t => t.includes('<turn-pass>'))).toEqual([false, false, true])
    settle()
    expect(passes).toHaveBeenCalledTimes(2)
    expect(registry.eventsAfter(id, 0).filter(r => r.event.type === 'turn-pass')).toHaveLength(1)
  })

  it("his Pause while the driver prepares the reminder's text: nothing goes, no marker; his Resume sends it, with no new turn (R2-S6)", async () => {
    const id = await startThread()
    let go!: () => void
    dispatchGate = new Promise<void>((r) => (go = r))
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -am "notes"' } })
    settle()
    await expect.poll(() => dispatchGate).toBeNull()
    await registry.pauseRun(id)
    go()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    await registry.resumePausedRun(id)
    await flush()
    expect(sends.length).toBe(2)
    expect(sends[1]).toContain('<notes-reminder reason="commit">')
    expect(registry.eventsAfter(id, 0).filter((r) => r.event.type === 'turn-pass')).toHaveLength(1)
  })

  it("his Pause while the driver prepares the pass's text: nothing goes, no marker; his Resume runs the same pass with no new edit (R2-S6)", async () => {
    registry.setTurnPass('ws1', { verify: true, build: false, commit: 'off' })
    const id = await startThread()
    let go!: () => void
    dispatchGate = new Promise<void>((r) => (go = r))
    running()
    emit!({ type: 'tool-call', callId: 'e1', name: 'Edit', input: { file_path: 'a.ts' } } as AgentEvent)
    emit!({ type: 'tool-result', callId: 'e1', output: 'ok' } as AgentEvent)
    settle()
    await expect.poll(() => dispatchGate).toBeNull()
    await registry.pauseRun(id)
    go()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    await registry.resumePausedRun(id)
    await expect.poll(() => sends.length).toBe(2)
    expect(sends[1]).toContain('<turn-pass>')
  })

  it('an owed pass and a message queued while paused: his Resume sends his message alone, and the pass waits for its settle (R3-O3)', async () => {
    registry.setTurnPass('ws1', { verify: true, build: false, commit: 'off' })
    const id = await startThread()
    let go!: () => void
    dispatchGate = new Promise<void>((r) => (go = r))
    running()
    emit!({ type: 'tool-call', callId: 'e1', name: 'Edit', input: { file_path: 'a.ts' } } as AgentEvent)
    emit!({ type: 'tool-result', callId: 'e1', output: 'ok' } as AgentEvent)
    settle()
    await expect.poll(() => dispatchGate).toBeNull()
    // His Pause lands while the pass prepares, and pauses the root uncut (a nudge on its way stands for its tree).
    const nudging = (registry as unknown as { nudging: Map<string, Promise<void>> }).nudging
    nudging.set(id, Promise.resolve())
    await registry.pauseRun(id)
    nudging.delete(id)
    go()
    await flush()
    expect(sends.length).toBe(1)
    expect(store.getSession(id)?.status).toBe('paused')
    // He types while paused: it queues.
    await registry.send(id, 'also rename the helper')
    await flush()
    expect(sends.length).toBe(1)
    await registry.resumePausedRun(id)
    await flush()
    expect(sends.length).toBe(2)
    expect(sends[1]).toContain('also rename the helper')
    expect(sends[1]).not.toContain('<turn-pass>')
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    // His message's turn settles: the pass it owed runs then, once (R4-S5).
    // Wait for the actual pass, including its asynchronous Git check.
    const passes = vi.spyOn(registry as unknown as { runTurnPass(id: string, pass: unknown): Promise<void> }, 'runTurnPass')
    settle()
    expect(passes).toHaveBeenCalledTimes(1)
    await passes.mock.results[0].value
    expect(sends.filter((t) => t.includes('<turn-pass>'))).toHaveLength(1)
    settle()
    await flush()
    expect(passes).toHaveBeenCalledTimes(1)
    expect(sends.filter((t) => t.includes('<turn-pass>'))).toHaveLength(1)
  })

  it('an owed pass and /goal clear queued while paused on Codex: the command opens no turn, and the pass goes once the release ends at rest (R4-S5)', async () => {
    registry.setTurnPass('ws1', { verify: true, build: false, commit: 'off' })
    const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'codex' })
    await registry.send(s.id, 'build it')
    await flush()
    const id = s.id
    let go!: () => void
    dispatchGate = new Promise<void>((r) => (go = r))
    running()
    emit!({ type: 'tool-call', callId: 'e1', name: 'Edit', input: { file_path: 'a.ts' } } as AgentEvent)
    emit!({ type: 'tool-result', callId: 'e1', output: 'ok' } as AgentEvent)
    settle()
    await expect.poll(() => dispatchGate).toBeNull()
    const nudging = (registry as unknown as { nudging: Map<string, Promise<void>> }).nudging
    nudging.set(id, Promise.resolve())
    await registry.pauseRun(id)
    nudging.delete(id)
    go()
    await flush()
    const before = sends.length
    await registry.send(id, '/goal clear')
    await flush()
    await registry.resumePausedRun(id)
    await flush()
    expect(goals).toEqual(['clear'])
    await expect.poll(() => sends.slice(before).filter((t) => t.includes('<turn-pass>'))).toHaveLength(1)
  })

  it("his Stop after a commit, in Codex's order (the stopped turn still completes): no reminder turn, his Stop stands, and the reminder waits for his next turn (R4-S3)", async () => {
    const id = await startThread()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -am "notes"' } })
    await registry.stopRun(id, { person: true })
    // Codex: turn-complete for the interrupted turn, then idle.
    settle()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'turn-pass')).toBe(false)
    expect(registry.stopMarked(id)).toBe(true)
    // His next message is a turn he permits; at its end the reminder still owed goes.
    await registry.send(id, 'go on')
    await flush()
    expect(registry.stopMarked(id)).toBe(false)
    settle()
    await flush()
    expect(sends.at(-1)).toContain('<notes-reminder reason="commit">')
  })

  it('a turn that committed AND called update_notes owes nothing', async () => {
    await startThread()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -m x' } })
    emit!({ type: 'tool-call', callId: 'c2', name: 'mcp__app__update_notes', input: { section: 'State', content: 'landed' } })
    settle()
    await flush()
    expect(sends.length).toBe(1)
  })

  it("the tool's own write counts as the update, whatever the call was named", async () => {
    const id = await startThread()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'shell', input: { command: ['bash', '-lc', 'gh pr merge 12'] } })
    registry.notes.update(id, { section: 'State', content: 'merged' })
    settle()
    await flush()
    expect(sends.length).toBe(1)
  })

  it('with a queued message the reminder rides ahead of it instead of its own turn', async () => {
    const id = await startThread()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -m x' } })
    registry.queueAdd(id, 'next thing')
    settle()
    await flush()
    expect(sends.length).toBe(2)
    expect(sends[1].startsWith('<notes-reminder reason="commit">')).toBe(true)
    expect(sends[1]).toContain('next thing')
  })

  it('a subagent is never reminded', async () => {
    const parent = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
    const child = await registry.create({ projectId: 'p1', provider: 'claude', parentId: parent.id, agentType: 'implementer' })
    await registry.send(child.id, 'do it')
    await flush()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -m x' } })
    settle()
    await flush()
    // The parent hears the settle; nobody hears a notes reminder.
    expect(sends.some((t) => t.includes('<notes-reminder'))).toBe(false)
  })

  it('a Work thread is never reminded of a commit', async () => {
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const s = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null, provider: 'claude' })
    expect(s.scope).toBe('work')
    await registry.send(s.id, 'tidy the folder')
    await flush()
    running()
    emit!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'git commit -am "x"' } })
    settle()
    await flush()
    expect(sends.some((t) => t.includes('<notes-reminder'))).toBe(false)
  })
})

describe('the reminder before a compaction', () => {
  it('fires once into the live turn; a squeezed window re-arms it only after 15 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await startThread()
      running()
      emit!({ type: 'context', tokens: 100_000, window: 200_000 })
      await flush()
      expect(whispers).toHaveLength(0)
      emit!({ type: 'context', tokens: 141_000, window: 200_000 })
      await flush()
      expect(whispers).toHaveLength(1)
      expect(whispers[0]).toContain('<notes-reminder reason="context">')
      emit!({ type: 'context', tokens: 150_000, window: 200_000 })
      await flush()
      expect(whispers).toHaveLength(1)
      // Squeezed and refilled 5 minutes on: the same cause, no second reminder.
      vi.setSystemTime(Date.now() + 5 * 60_000)
      emit!({ type: 'compaction', phase: 'done', trigger: 'auto', preTokens: 150_000, postTokens: 20_000 })
      emit!({ type: 'context', tokens: 20_000, window: 200_000 })
      emit!({ type: 'context', tokens: 145_000, window: 200_000 })
      await flush()
      expect(whispers.filter((t) => t.includes('<notes-reminder'))).toHaveLength(1)
      // 16 minutes after the first: armed again.
      vi.setSystemTime(Date.now() + 11 * 60_000)
      emit!({ type: 'context', tokens: 146_000, window: 200_000 })
      await flush()
      expect(whispers.filter((t) => t.includes('<notes-reminder'))).toHaveLength(2)
      // None of it was a send: no turn of its own.
      expect(sends).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('comes before the point the thread compacts at: a build and a master on 1M at 330k, his own chat at 700k', async () => {
    await startThread()
    running()
    emit!({ type: 'context', tokens: 329_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(0)
    emit!({ type: 'context', tokens: 330_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(1)
    whispers.length = 0
    const chat = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
    await registry.send(chat.id, 'hello')
    await flush()
    running()
    emit!({ type: 'context', tokens: 699_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(0)
    emit!({ type: 'context', tokens: 700_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(1)
    // Made a master, the same kind of chat compacts at 400k: the reminder reads the row as it stands now.
    const master = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
    registry.setMaster(master.id, true)
    await registry.send(master.id, 'hello')
    await flush()
    running()
    whispers.length = 0
    emit!({ type: 'context', tokens: 329_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(0)
    emit!({ type: 'context', tokens: 330_000, window: 1_000_000 })
    await flush()
    expect(whispers).toHaveLength(1)
  })

  it('never fires within 15 minutes of an update_notes call', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const id = await startThread()
      running()
      appUpdateNotes(registry, registry.get(id)!, { section: 'State', content: 'current' })
      vi.setSystemTime(Date.now() + 14 * 60_000)
      emit!({ type: 'context', tokens: 160_000, window: 200_000 })
      await flush()
      expect(whispers).toHaveLength(0)
      vi.setSystemTime(Date.now() + 2 * 60_000)
      emit!({ type: 'context', tokens: 161_000, window: 200_000 })
      await flush()
      expect(whispers.filter((t) => t.includes('<notes-reminder reason="context">'))).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a subagent's reminder follows the same rules", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const parent = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
      const child = await registry.create({ projectId: 'p1', provider: 'claude', parentId: parent.id, agentType: 'implementer' })
      await registry.send(child.id, 'do it')
      await flush()
      running()
      emit!({ type: 'context', tokens: 190_000, window: 200_000 })
      await flush()
      expect(whispers).toHaveLength(1)
      emit!({ type: 'compaction', phase: 'done', trigger: 'auto' })
      emit!({ type: 'context', tokens: 10_000, window: 200_000 })
      emit!({ type: 'context', tokens: 190_000, window: 200_000 })
      await flush()
      expect(whispers.filter((t) => t.includes('<notes-reminder'))).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('with no live turn the reminder waits for the next message', async () => {
    const id = await startThread()
    running()
    settle()
    await flush()
    emit!({ type: 'context', tokens: 160_000, window: 200_000 })
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.heldNotices(id)).toHaveLength(1)
    await registry.send(id, 'carry on')
    await flush()
    expect(sends.length).toBe(2)
    expect(sends[1].startsWith('<notes-reminder reason="context">')).toBe(true)
    expect(sends[1].endsWith('carry on')).toBe(true)
    expect(registry.heldNotices(id)).toHaveLength(0)
  })
})

describe('the notes after a compaction', () => {
  it('the thread notes ride into the live turn right after the squeeze', async () => {
    const id = await startThread()
    registry.notes.update(id, { section: 'State', content: '- parser done\n- panel in flight' })
    running()
    emit!({ type: 'compaction', phase: 'done', trigger: 'auto' })
    await flush()
    // Into the turn as a host line, never a send that would run as a turn.
    expect(sends.length).toBe(1)
    expect(whispers).toHaveLength(1)
    expect(whispers[0]).toContain('<thread-notes>')
    expect(whispers[0]).toContain('## State\n\n- parser done\n- panel in flight')
    expect(registry.heldNotices(id)).toEqual([])
  })

  it('an idle thread gets them ahead of its next message; empty notes send nothing', async () => {
    const id = await startThread()
    running()
    settle()
    await flush()
    emit!({ type: 'compaction', phase: 'done', trigger: 'manual' })
    await flush()
    expect(registry.heldNotices(id)).toHaveLength(0)
    registry.notes.update(id, { section: 'Goal', content: 'Keep notes.' })
    emit!({ type: 'compaction', phase: 'done', trigger: 'manual' })
    await registry.send(id, 'resume')
    await flush()
    expect(sends[1].startsWith('<thread-notes>')).toBe(true)
    expect(sends[1]).toContain('## Goal\n\nKeep notes.')
    expect(sends[1].endsWith('resume')).toBe(true)
  })
})

describe('a host line never starts a turn', () => {
  it('a whisper the driver cannot place is held and rides the next send; the thread stays idle meanwhile', async () => {
    const id = await startThread()
    registry.notes.update(id, { section: 'State', content: 'in flight' })
    running()
    whisperTaken = false
    emit!({ type: 'compaction', phase: 'done', trigger: 'auto' })
    await flush()
    expect(whispers).toEqual([])
    expect(registry.heldNotices(id)).toHaveLength(1)
    settle()
    await flush()
    expect(sends.length).toBe(1)
    expect(registry.get(id)?.status).toBe('idle')
    await registry.send(id, 'next')
    await flush()
    expect(sends[1].startsWith('<thread-notes>')).toBe(true)
    expect(sends[1].endsWith('next')).toBe(true)
  })

  it("a dev-server line is held the same way, and so is what the driver hands back unread", async () => {
    const id = await startThread()
    running()
    whisperTaken = false
    registry.whisper(id, '<dev-server port="5173">\nlistening\n</dev-server>')
    await flush()
    expect(registry.heldNotices(id)).toEqual(['<dev-server port="5173">\nlistening\n</dev-server>'])
    whisperTaken = true
    registry.whisper(id, 'taken then returned')
    await flush()
    expect(whispers).toEqual(['taken then returned'])
    returnWhispers!(['taken then returned'])
    expect(registry.heldNotices(id)).toEqual(['<dev-server port="5173">\nlistening\n</dev-server>', 'taken then returned'])
    expect(sends.length).toBe(1)
  })

  it('a line bound to its turn is answered at its hand-over to the model, and unread when the turn ends first, never held for the next message (R1-S2)', async () => {
    const id = await startThread()
    running()
    let answer: boolean | undefined
    void registry.whisperLive(id, '<estimate-check>\nfirst\n</estimate-check>', true).then((v) => (answer = v))
    await flush()
    // Taken into the turn and not read yet (Claude Code hands it over at the next tool result): no answer.
    expect(whispers).toEqual(['<estimate-check>\nfirst\n</estimate-check>'])
    expect(answer).toBeUndefined()
    reads[0](true)
    await flush()
    expect(answer).toBe(true)
    // A long tool wait, then his Stop: the turn ends before the next line is read. It is answered unread and is the
    // sender's: the driver hands back the other lines alone, which are held as before.
    void registry.whisperLive(id, '<estimate-check>\nsecond\n</estimate-check>', true).then((v) => (answer = v))
    await flush()
    reads[1](false)
    returnWhispers!(['another line'])
    settle()
    await flush()
    expect(answer).toBe(false)
    expect(registry.heldNotices(id)).toEqual(['another line'])
    // His next message carries no ask from the turn before.
    await registry.send(id, 'next')
    await flush()
    expect(sends.at(-1)).not.toContain('estimate-check')
    // One the harness refuses, or with no turn open, is not taken.
    whisperTaken = false
    expect(await registry.whisperLive(id, 'refused', true)).toBe(false)
  })

  it('a thread with no live turn holds the line without asking the driver', async () => {
    const id = await startThread()
    running()
    settle()
    await flush()
    registry.whisper(id, 'later')
    await flush()
    expect(whispers).toEqual([])
    expect(registry.heldNotices(id)).toEqual(['later'])
  })
})

describe('the notes streak', () => {
  const update = (id: string, n: number): string => appUpdateNotes(registry, registry.get(id)!, { section: 'State', content: `pass ${n}` })

  it('five updates in a row pass, the sixth is refused and writes nothing', async () => {
    const id = await startThread()
    running()
    for (let i = 1; i <= 5; i++) expect(update(id, i)).toMatch(/^notes updated/)
    const before = registry.notes.read(id).text
    expect(update(id, 6)).toBe(NOTES_STREAK_STOP)
    expect(registry.notes.read(id).text).toBe(before)
  })

  it('another tool call resets it; a note_decision, a status post or a host line does not; a send does', async () => {
    const id = await startThread()
    running()
    for (let i = 1; i <= 5; i++) update(id, i)
    emit!({ type: 'tool-call', callId: 'b1', name: 'Bash', input: { command: 'ls' } })
    for (let i = 1; i <= 5; i++) expect(update(id, i)).toMatch(/^notes updated/)
    emit!({ type: 'tool-call', callId: 'd1', name: 'mcp__app__note_decision', input: {} })
    emit!({ type: 'tool-call', callId: 'p1', name: 'mcp__app__post_status', input: {} })
    emit!({ type: 'tool-call', callId: 'u1', name: 'mcp__app__update_notes', input: {} })
    registry.whisper(id, 'a host line')
    await flush()
    expect(update(id, 6)).toBe(NOTES_STREAK_STOP)
    settle()
    await flush()
    await registry.send(id, 'next')
    await flush()
    expect(update(id, 7)).toMatch(/^notes updated/)
  })

  it('the same decision twice is one row; distinct decisions each land', async () => {
    const id = await startThread()
    const caller = registry.get(id)!
    expect(appNoteDecision(registry, caller, { decision: 'Used tabs.' })).toBe('noted')
    expect(appNoteDecision(registry, caller, { decision: 'Used tabs.' })).toBe('already noted')
    for (let i = 0; i < 6; i++) expect(appNoteDecision(registry, caller, { decision: `Decision ${i}.` })).toBe('noted')
    const rows = registry.eventsAfter(id, 0).map((r) => r.event).filter((e) => e.type === 'notice' && e.kind === 'away')
    expect(rows).toHaveLength(7)
  })
})

describe('the mechanics text', () => {
  it('rides every claude system prompt and the preamble of a bridged codex thread', async () => {
    const impl = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
    expect(implementerSpawnPrompt(impl)).toContain(NOTES_MECHANICS)
    const orch = await registry.create({ projectId: 'p1', threadType: 'orchestration', provider: 'claude' })
    expect(orchestratorPrompt(orch)).toContain(NOTES_MECHANICS)
    // A claude preamble never repeats what its system prompt carries.
    expect(threadPreamble(impl)).not.toContain(NOTES_MECHANICS)
    setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
    try {
      const codex = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'codex' })
      expect(threadPreamble(codex)).toContain(NOTES_MECHANICS)
    } finally {
      setAppBridge(null)
    }
  })

  it('the steer rule rides beside the notes in every prompt, and the wrapper holds the text and the one-line answer', async () => {
    const impl = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
    expect(implementerSpawnPrompt(impl)).toContain(STEER_MECHANICS)
    const orch = await registry.create({ projectId: 'p1', threadType: 'orchestration', provider: 'claude' })
    expect(orchestratorPrompt(orch)).toContain(STEER_MECHANICS)
    expect(threadPreamble(impl)).not.toContain(STEER_MECHANICS)
    setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
    try {
      const codex = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'codex' })
      expect(threadPreamble(codex)).toContain(STEER_MECHANICS)
    } finally {
      setAppBridge(null)
    }
    expect(MASTER_MECHANICS).toMatch(/His message reaches you at once: answer it first in one short line/)
    const wrapped = wrapSteer('use the other table')
    expect(wrapped.startsWith('<user-steer>\nuse the other table\n</user-steer>\n')).toBe(true)
    expect(wrapped).toMatch(/answer it in one short line of your own words/)
  })

  it('a harness the app tools do not reach reads no mechanics, and is still told the question rule in its first message', async () => {
    setAppBridge(null)
    const codex = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'codex' })
    const preamble = threadPreamble(codex)
    expect(preamble).not.toContain(STEER_MECHANICS)
    expect(preamble).toContain('A plain question gets an answer only: start and change nothing.')
  })

  it('every thread is told a plain question gets an answer and starts nothing, in its mechanics and on each steer', () => {
    expect(STEER_MECHANICS).toMatch(/A plain question gets an answer only: start and change nothing\./)
    // A harness that lost the mechanics to a compaction still reads it on the steer itself, and the work goes on.
    expect(wrapSteer('is it deployed?')).toMatch(/then carry on\. If it only asks a question, answer it and change nothing for it\.$/)
  })

  it('a question a client marked is wrapped in its own tag with one line: answer, change nothing, start nothing', () => {
    const asked = wrapAsk('is it deployed?')
    expect(asked).toBe('<user-question>\nis it deployed?\n</user-question>\nThe person asks this as a question. Answer it; change nothing and start nothing.')
    // Into a running turn it stays a steer, and the work under way carries on.
    const steered = wrapSteer('is it deployed?', true)
    expect(steered.startsWith('<user-steer>\nis it deployed?\n</user-steer>\n')).toBe(true)
    expect(steered).toMatch(/asks this as a question, into your running turn/)
    expect(steered).toMatch(/change nothing and start nothing because of it, then carry on\.$/)
    expect(steered.split('\n')).toHaveLength(4)
  })

  it('the reminder and the notes block ask for no write unconditionally, and the mechanics bound the habit', () => {
    expect(NOTES_REMINDER_CONTEXT).not.toMatch(/Before anything else/)
    expect(NOTES_REMINDER_CONTEXT).toMatch(/If the notes are behind what you know/)
    expect(NOTES_REMINDER_CONTEXT).toMatch(/If they are current, carry on\./)
    const block = notesAfterCompaction('## State\n\nin flight')
    expect(block).not.toMatch(/keep them current with update_notes/)
    expect(block).toMatch(/They are current: carry on with the task/)
    expect(NOTES_MECHANICS).toMatch(/Never update them in place of doing the task/)
    expect(NOTES_MECHANICS).not.toMatch(/after every decision/)
    expect(NOTES_REARM_MS).toBe(15 * 60_000)
  })

  it("a Work thread's mechanics name no branch, commit or merge; a code thread's keep them", async () => {
    expect(NOTES_MECHANICS).toContain('— files, commands, ids, branches, URLs that matter.')
    expect(NOTES_MECHANICS).toContain('when work lands or gets blocked (State), after a commit or merge. One call')
    expect(WORK_NOTES_MECHANICS).toContain('— files, links and ids that matter.')
    expect(WORK_NOTES_MECHANICS).toContain('when a step is done or gets blocked (State). One call')
    expect(WORK_NOTES_MECHANICS).not.toMatch(/branch|commit|merge/i)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const work = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null, provider: 'claude' })
    const code = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
    expect(chatSpawnPrompt(work)).toContain(WORK_NOTES_MECHANICS)
    expect(chatSpawnPrompt(work)).not.toContain(NOTES_MECHANICS)
    expect(chatSpawnPrompt(code)).toContain(NOTES_MECHANICS)
  })

  it('tells a commit from any shell tool and the notes tool from any surface', () => {
    expect(isCommitCall('Bash', { command: 'git commit -m "x"' })).toBe(true)
    expect(isCommitCall('Bash', { command: 'git -C /repo merge main' })).toBe(true)
    expect(isCommitCall('shell', { command: ['bash', '-lc', 'gh pr merge 3 --squash'] })).toBe(true)
    expect(isCommitCall('Bash', { command: 'git status && git log' })).toBe(false)
    expect(isCommitCall('Read', { file_path: 'git commit' })).toBe(false)
    expect(isNotesCall('mcp__app__update_notes')).toBe(true)
    expect(isNotesCall('update_notes')).toBe(true)
    expect(isNotesCall('app.update_notes')).toBe(true)
    expect(isNotesCall('mcp__app__app_read_thread')).toBe(false)
    expect(isNoteDecisionCall('mcp__app__note_decision')).toBe(true)
    expect(isNoteDecisionCall('app.note_decision')).toBe(true)
    expect(isNoteDecisionCall('mcp__app__update_notes')).toBe(false)
  })
})

describe('successors start from the notes', () => {
  it('a digest carries the notes verbatim ahead of the outcome and the dialogue', async () => {
    const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' })
    registry.append(s.id, { type: 'user-text', text: 'build the notes feature' })
    registry.append(s.id, { type: 'assistant-text', text: 'Done: the panel and the tool.', delta: false })
    registry.notes.update(s.id, { section: 'Goal', content: 'Per-thread notes.' })
    registry.notes.update(s.id, { section: 'Pointers', content: '- src/main/server/threadNotes.ts' })
    const digest = threadDigest(registry, registry.get(s.id)!)
    const notesAt = digest.indexOf('## Notes\n\n### Goal\n\nPer-thread notes.')
    expect(notesAt).toBeGreaterThan(0)
    expect(digest).toContain('### Pointers\n\n- src/main/server/threadNotes.ts')
    expect(notesAt).toBeLessThan(digest.indexOf('## Outcome'))
    expect(notesAt).toBeLessThan(digest.indexOf('## User'))
    // A thread without notes digests as before.
    const bare = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
    expect(threadDigest(registry, registry.get(bare.id)!)).not.toContain('## Notes')
  })

  it('a seed digest file written for a new thread keeps the notes in its head', async () => {
    const src = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
    registry.notes.update(src.id, { section: 'Decisions', content: '- SQLite mirror.' })
    for (let i = 0; i < 40; i++) {
      registry.append(src.id, { type: 'user-text', text: `turn ${i} ${'x'.repeat(400)}` })
      registry.append(src.id, { type: 'assistant-text', text: `reply ${i} ${'y'.repeat(400)}`, delta: false })
    }
    const cwd = store.getProject('p1')!.cwd
    const rel = await writeThreadDigest(registry, registry.get(src.id)!, cwd)
    const text = await readFile(join(cwd, rel), 'utf8')
    expect(text).toContain('## Notes\n\n### Decisions\n\n- SQLite mirror.')
    expect(text).toContain('_[earlier turns trimmed]_')
    expect(text.indexOf('## Notes')).toBeLessThan(text.indexOf('_[earlier turns trimmed]_'))
  })

  it("a build thread's first message carries the planning thread's notes with the plan", async () => {
    const plan = await registry.create({ projectId: 'p1', threadType: 'planning', provider: 'claude', title: 'Notes plan' })
    registry.notes.update(plan.id, { section: 'Decisions', content: '- One file per thread.' })
    registry.notes.update(plan.id, { section: 'Open questions', content: '- Panel or segment?' })
    const build = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude', planPath: plan.planPath! })
    await registry.send(build.id, 'go')
    await flush()
    const first = sends[0]
    expect(first).toContain(`The plan for this work is in ${plan.planPath}`)
    expect(first).toContain('<planning-notes thread="Notes plan">')
    expect(first).toContain('## Decisions\n\n- One file per thread.')
    expect(first).toContain('## Open questions\n\n- Panel or segment?')
    // A build whose planner kept no notes gets the plan line alone.
    sends.length = 0
    const plan2 = await registry.create({ projectId: 'p1', threadType: 'planning', provider: 'claude' })
    const build2 = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude', planPath: plan2.planPath! })
    await registry.send(build2.id, 'go')
    await flush()
    expect(sends[0]).not.toContain('<planning-notes')
  })
})

describe('a thrashing window (the update_notes loop)', () => {
  it('the context reminder stays bounded while the window refills and compacts on every request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const id = await startThread()
      running()
      const window = 200_000
      // Every line the host sends is answered with an update_notes call,
      // as the looping models did.
      const answered = (): number => [...sends, ...whispers].filter((t) => t.includes('<notes-reminder reason="context">')).length
      for (let cycle = 0; cycle < 10; cycle++) {
        emit!({ type: 'context', tokens: window * 0.95, window })
        await flush()
        appUpdateNotes(registry, registry.get(id)!, { section: 'State', content: `cycle ${cycle}` })
        emit!({ type: 'tool-call', callId: `n${cycle}`, name: 'mcp__app__update_notes', input: {} })
        emit!({ type: 'compaction', phase: 'done', trigger: 'auto', preTokens: window * 0.95, postTokens: window * 0.1 })
        emit!({ type: 'context', tokens: window * 0.1, window })
        await flush()
        vi.setSystemTime(Date.now() + 60_000)
      }
      // On master this was one reminder per cycle (10 in 10); now one per
      // 15 minutes at most, and never a send that starts a turn.
      expect(answered()).toBeLessThanOrEqual(1)
      expect(sends).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
