import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COPY_HELD_MARK, copyCase, copyDialog, runCopyChoice, scriptedAnswer, takeHeldMark, writeHeldMark, type CopyChoiceDeps, type CopyDialog } from './copyChoice'
import { START_FRESH_MARK, startFresh } from './startFresh'

type Run = CopyChoiceDeps & { did: string[]; asked: CopyDialog[] }

/** A run with scripted presses: each answer is the button's label, pressed in turn. */
function deps(presses: string[], over: Partial<CopyChoiceDeps> = {}): Run {
  const did: string[] = []
  const asked: CopyDialog[] = []
  return {
    headless: false,
    env: {},
    copied: true,
    heldWords: null,
    fresh: null,
    replace: null,
    ask: async (d) => {
      asked.push(d)
      const press = presses.shift() ?? 'Quit'
      return d.buttons.indexOf(press)
    },
    busy: () => null,
    takeIdentity: () => did.push('take'),
    startFresh: () => did.push('fresh'),
    quit: () => did.push('quit'),
    log: () => {},
    did,
    asked,
    ...over
  }
}

const fakeReplace = (state: 'none' | 'waiting' | 'allowed' | 'declined', fail = false) => {
  const calls: string[] = []
  return {
    calls,
    state: async () => {
      calls.push('state')
      return state
    },
    request: async () => {
      calls.push('request')
      if (fail) throw new Error('offline')
    }
  }
}

describe('copyCase', () => {
  it('asks nothing of an install made here', () => {
    expect(copyCase({ copied: false, heldWords: null, fresh: null, canReplace: true })).toBeNull()
  })
  it('asks a copy, a computer a host turned away, and after a set-aside that stopped', () => {
    expect(copyCase({ copied: true, heldWords: null, fresh: null, canReplace: false })?.why).toBe('copied')
    expect(copyCase({ copied: false, heldWords: 'identity-held: x', fresh: null, canReplace: false })?.why).toBe('held')
    expect(copyCase({ copied: false, heldWords: null, fresh: { v: 1, aside: null, did: [], held: 'Aliax is open.', left: [] }, canReplace: false })?.stopped).toBe('Aliax is open.')
  })
})

describe('copyDialog', () => {
  it('offers Make This Its Own Computer first and Quit as the cancel, and the replace only with a road to a host', () => {
    const c = copyCase({ copied: true, heldWords: null, fresh: null, canReplace: false })!
    expect(copyDialog(c).buttons).toEqual(['Make This Its Own Computer', 'Quit'])
    expect(copyDialog(c)).toMatchObject({ defaultId: 0, cancelId: 1 })
    expect(copyDialog({ ...c, canReplace: true }).answers).toEqual(['own', 'quit', 'replace'])
    expect(copyDialog({ ...c, canReplace: true, request: 'waiting' }).answers).toEqual(['own', 'quit'])
  })
  it('says computer, never Mac, and gives the host’s words without their code', () => {
    const d = copyDialog(copyCase({ copied: false, heldWords: 'identity-held: env_x is the identity of another computer, "Mini".', fresh: null, canReplace: false })!)
    expect(d.message).toBe('Another computer holds this computer’s identity.')
    expect(d.detail).toContain('env_x is the identity of another computer')
    expect(d.detail).not.toContain('identity-held')
    expect(`${d.message} ${d.detail}`).not.toMatch(/\bMac\b/)
  })
})

describe('scriptedAnswer', () => {
  it('answers for an isolated instance only', () => {
    expect(scriptedAnswer({ TEMP_CODE_COPY_CHOICE: 'own' })).toBeNull()
    expect(scriptedAnswer({ TEMP_CODE_USER_DATA: '/tmp/x', TEMP_CODE_COPY_CHOICE: 'own' })).toBe('own')
    expect(scriptedAnswer({ TEMP_CODE_USER_DATA: '/tmp/x', TEMP_CODE_COPY_CHOICE: 'nope' })).toBeNull()
  })
})

describe('runCopyChoice', () => {
  it('goes on with nothing to ask', async () => {
    const d = deps([], { copied: false })
    expect(await runCopyChoice(d)).toBe('go')
    expect(d.asked).toEqual([])
  })

  it('Make This Its Own Computer starts fresh', async () => {
    const d = deps(['Make This Its Own Computer'])
    expect(await runCopyChoice(d)).toBe('leaving')
    expect(d.did).toEqual(['fresh'])
  })

  it('Quit quits', async () => {
    const d = deps(['Quit'])
    expect(await runCopyChoice(d)).toBe('leaving')
    expect(d.did).toEqual(['quit'])
  })

  it('while Aliax holds the vault it asks again with the reason, moving nothing', async () => {
    let busy: string | null = 'Aliax is open. Quit Aliax, then choose again.'
    const d = deps(['Make This Its Own Computer', 'Make This Its Own Computer'], {
      busy: () => {
        const was = busy
        busy = null
        return was
      }
    })
    expect(await runCopyChoice(d)).toBe('leaving')
    expect(d.asked).toHaveLength(2)
    expect(d.asked[1].detail).toMatch(/^Aliax is open/)
    expect(d.did).toEqual(['fresh'])
  })

  it('a headless host keeps its data and only says so', async () => {
    const lines: string[] = []
    const d = deps([], { headless: true, log: (line) => lines.push(line) })
    expect(await runCopyChoice(d)).toBe('go')
    expect(d.asked).toEqual([])
    expect(d.did).toEqual([])
    expect(lines[0]).toMatch(/identity\.own/)
  })

  it('a proof’s scripted answer is taken once, without a dialog', async () => {
    const d = deps([], { env: { TEMP_CODE_USER_DATA: '/tmp/x', TEMP_CODE_COPY_CHOICE: 'own' } })
    expect(await runCopyChoice(d)).toBe('leaving')
    expect(d.asked).toEqual([])
    expect(d.did).toEqual(['fresh'])
  })

  it('asks to replace, then waits: the dialog says where to allow it and offers no second ask', async () => {
    const replace = fakeReplace('none')
    const d = deps(['Ask to Replace the Other Computer', 'Quit'], { replace })
    expect(await runCopyChoice(d)).toBe('leaving')
    expect(replace.calls).toEqual(['state', 'request'])
    expect(d.asked[1].detail).toContain('Allow it on that computer’s Settings page or on your phone')
    expect(d.asked[1].answers).toEqual(['own', 'quit'])
    expect(d.did).toEqual(['quit'])
  })

  it('a request no host took says so and offers it again', async () => {
    const d = deps(['Ask to Replace the Other Computer', 'Quit'], { replace: fakeReplace('none', true) })
    await runCopyChoice(d)
    expect(d.asked[1].detail).toMatch(/^The request did not reach the box: offline/)
    expect(d.asked[1].answers).toContain('replace')
  })

  it('an allowed replace takes the identity and goes on, with no dialog', async () => {
    const d = deps([], { replace: fakeReplace('allowed') })
    expect(await runCopyChoice(d)).toBe('go')
    expect(d.asked).toEqual([])
    expect(d.did).toEqual(['take'])
  })

  it('a declined replace says so', async () => {
    const d = deps(['Quit'], { replace: fakeReplace('declined') })
    await runCopyChoice(d)
    expect(d.asked[0].detail).toContain('was declined')
  })
})

describe('the marks', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('a held mark asks once', () => {
    dir = mkdtempSync(join(tmpdir(), 'copy-choice-'))
    expect(takeHeldMark(dir)).toBeNull()
    writeHeldMark(dir, 'identity-held: env_x is held')
    expect(takeHeldMark(dir)).toBe('identity-held: env_x is held')
    expect(existsSync(join(dir, COPY_HELD_MARK))).toBe(false)
    expect(takeHeldMark(dir)).toBeNull()
  })

  it('startFresh writes the ask, then starts again', () => {
    dir = mkdtempSync(join(tmpdir(), 'copy-choice-'))
    const order: string[] = []
    startFresh({ userData: dir, pid: 42, now: 7, restart: () => order.push(existsSync(join(dir, START_FRESH_MARK)) ? 'restart after mark' : 'restart') })
    expect(order).toEqual(['restart after mark'])
  })
})
