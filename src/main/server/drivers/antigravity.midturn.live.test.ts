import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx, DriverHandle } from './types'

// Gemini F's live proof: the driver from the working tree against the box's
// real, SIGNED-IN agy (docs/agents/antigravity.md "Live proof"). Opt-in: name
// the proof root, whose antigravity-accounts holds the signed-in slot as a real
// folder of links (profileSlots skips a linked slot) and whose bin holds agy:
//
//   TEMP_CODE_AGY_LIVE_DRIVER=/srv/agents/home/agy-proof-board NODE_ENV=test bunx vitest run src/main/server/drivers/antigravity.midturn.live.test.ts
//
// Two short turns on his account, one at a time, no app tools. Strip the
// environment of TEMP_CODE_HUB_*, TEMP_CODE_APNS_* and the thread, instance and
// call marks first, and put the profile's skills link back after.
const ROOT = process.env.TEMP_CODE_AGY_LIVE_DRIVER ?? ''

vi.mock('./binaries', () => ({
  AGY_NO_UPDATE: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  resolveAgyBinary: async () => ({ path: join(ROOT, 'bin', 'agy'), version: '1.5.26' }),
  harnessEnv: async () => ({ PATH: process.env.PATH, HOME: process.env.HOME })
}))
vi.mock('./harness/antigravityTools', () => ({ startAppTools: async () => null }))

const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const waitFor = async (pred: () => boolean, label: string, ms = 120_000): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`timed out waiting for ${label}`)
}

const handles: DriverHandle[] = []
afterEach(async () => {
  for (const h of handles.splice(0)) await h.dispose().catch(() => undefined)
})

async function start(id: string): Promise<{ h: DriverHandle; events: AgentEvent[] }> {
  const { antigravityDriver } = await import('./antigravity')
  const { configureAntigravityProfiles } = await import('../antigravityProfiles')
  configureAntigravityProfiles({ root: join(ROOT, 'antigravity-accounts') })
  const cwd = join(ROOT, 'work')
  mkdirSync(cwd, { recursive: true })
  const events: AgentEvent[] = []
  const ctx: DriverCtx = {
    session: { id, cwd, provider: 'antigravity', model: '', reasoning: 'low', permission: 'auto', nativeId: null } as unknown as SessionMeta,
    emit: (e) => events.push(e),
    setNativeId: () => undefined,
    // Full access: the registry would answer every ask itself.
    requestApproval: async () => true
  }
  const h = await antigravityDriver.start(ctx)
  handles.push(h)
  return { h, events }
}

const statuses = (events: AgentEvent[]): string[] => of(events, 'status').map((e) => e.status)
const said = (events: AgentEvent[]): string => of(events, 'assistant-text').filter((e) => !e.delta).map((e) => e.text).join('\n')

describe.skipIf(!ROOT)("Gemini F on the real agy", () => {
  it('a host line starts nothing between turns and is taken mid-turn', async () => {
    const { h, events } = await start('agy-live-whisper')
    expect(await h.whisper?.('<host-line>Ignore this line.</host-line>')).toBe(false)
    await h.send('First run the shell command `sleep 6` and wait for it to finish. Then write the numbers one to five as words, one per line, and nothing else.')
    await waitFor(() => of(events, 'tool-call').length > 0, 'the command')
    const open = statuses(events).at(-1)
    const taken = await h.whisper?.('<host-line>Away is on. After the list, add one last line that reads exactly: WHISPER-TAKEN</host-line>', { untilRead: true })
    await waitFor(() => statuses(events).at(-1) === 'idle', 'the turn')
    console.log(`[agy live] whisper taken: ${taken} (status ${open})\n${said(events)}`)
    expect(taken).toBe(true)
    expect(of(events, 'turn-complete')).toHaveLength(1)
    expect(said(events)).toContain('WHISPER-TAKEN')
  }, 180_000)

  it('a command agy runs in the background: the thread watches it, then goes idle at its own word', async () => {
    const { h, events } = await start('agy-live-watch')
    await h.send('Start the shell command `sleep 8 && echo bg-live` so that it keeps running in the background, without waiting for it. Then end your turn at once by replying "started". Do not check on it.')
    await waitFor(() => statuses(events).at(-1) === 'idle' && of(events, 'tool-result').length > 0, 'the end', 150_000)
    console.log(`[agy live] statuses: ${statuses(events).join(' → ')}\n${said(events)}`)
    expect(statuses(events)).toContain('watching')
    expect(of(events, 'background-tasks')[0]?.items?.[0]?.command).toContain('sleep 8')
    expect(statuses(events).at(-1)).toBe('idle')
  }, 180_000)
})
