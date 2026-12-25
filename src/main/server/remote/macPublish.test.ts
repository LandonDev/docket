import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { noSigningIdentity, readNoSigningIdentity, type PublishStartArgs } from '@shared/contract-publish'
import type { Publisher } from '../hostJobs'
import { HostLog } from '../hostJobs'
import { LocalPublish, MacPublish, RELEASE_BRANCH, SigningWatch, canSign, hasSigningIdentity, macPublishOffers } from './macPublish'

const checkout = mkdtempSync(join(tmpdir(), 'mac-publish-'))
writeFileSync(join(checkout, '.git'), 'gitdir: /worktree')
afterAll(() => rmSync(checkout, { recursive: true, force: true }))

const BOX = 'box'
const SHA = 'a'.repeat(40)
const args: PublishStartArgs = {
  sha: SHA,
  branch: 'master',
  version: '1.0.277',
  notes: 'Ship the fixes'
}
const params = { caller: { environmentId: BOX, sessionId: 'thread' }, args }
const context = () => ({
  from: BOX,
  callId: 'call',
  deadlineAt: Date.now() + 60_000,
  progress: vi.fn()
})

const AT = { train: false, at: { sha: SHA, version: args.version } }

function setup(
  state: { offBranch?: boolean; version?: string; gitError?: string; refusal?: string; canSign?: boolean } = {}
) {
  const log = new HostLog('publish', true)
  const publisher = {
    log,
    checkout: () => checkout,
    git: vi.fn(async (argv: string[], cwd: string) => {
      expect(cwd).toBe(checkout)
      if (state.gitError) throw new Error(state.gitError)
      if (argv[0] === 'merge-base' && state.offBranch) throw new Error('Command failed: git merge-base --is-ancestor')
      if (argv[0] === 'show') return JSON.stringify({ version: state.version ?? args.version })
      return ''
    }),
    publish: vi.fn(async () => {
      if (state.refusal) throw new Error(state.refusal)
      log.reset({ ...log.status, phase: 'running' })
    }),
    stop: vi.fn(() => log.setStatus({ ...log.status, phase: 'done', exit: 143 }))
  }
  const cannotSign = vi.fn()
  const replies: { method: string; params: unknown }[] = []
  const request = vi.fn(async (method: string, body?: unknown) => {
    replies.push({ method, params: body })
  })
  const mac = new MacPublish({
    environmentId: 'mac',
    hostName: () => 'Mac Mini',
    environments: () => [{ id: BOX, name: 'Box' }],
    link: () => request,
    canSign: async () => state.canSign ?? true,
    cannotSign,
    publisher: publisher as unknown as Publisher
  })
  const finish = (exit: number) => log.setStatus({ ...log.status, phase: 'done', exit })
  return { mac, publisher, log, finish, replies, request, cannotSign }
}

describe('MacPublish', () => {
  it('names the Mac and missing checkout before running Git', async () => {
    const { mac, publisher } = setup()
    const missing = join(checkout, 'missing')
    publisher.checkout = () => missing
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(
      `On Mac Mini, ${missing} is not a checkout of temp-code.`
    )
    expect(publisher.git).not.toHaveBeenCalled()
  })

  it("fetches the branch by its exact ref, holds the release's commit to it and to the version, then publishes that commit without cutting a release", async () => {
    const { mac, publisher, finish } = setup()
    const run = mac.handle('publish.start', params, context())
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalledWith(args.notes, AT))
    // The checkout is never pulled or moved: only its repository takes the fetch. No tags: one old tag that
    // moved makes a whole tag fetch fail.
    expect(publisher.git.mock.calls).toEqual([
      [['fetch', '-q', '--no-tags', 'origin', '+refs/heads/master:refs/remotes/origin/master'], checkout],
      [['merge-base', '--is-ancestor', SHA, 'refs/remotes/origin/master'], checkout],
      [['show', `${SHA}:package.json`], checkout]
    ])
    finish(0)
    await expect(run).resolves.toEqual({
      ok: true,
      exit: 0,
      version: args.version,
      text: 'Published 1.0.277'
    })
  })

  it('a Mac whose Keychain holds no signing identity refuses at once, before any git, in words the box reads', async () => {
    const { mac, publisher, cannotSign } = setup({ canSign: false })
    const refusal = await mac.handle('publish.start', params, context()).then(
      () => '',
      (err: Error) => err.message
    )
    expect(refusal).toBe(noSigningIdentity('Mac Mini'))
    expect(refusal).toContain('security find-identity -v -p codesigning')
    expect(readNoSigningIdentity(refusal)).toBe(true)
    // The watch is told, so this Mac registers again once its Keychain lists an identity.
    expect(cannotSign).toHaveBeenCalledOnce()
    expect(readNoSigningIdentity('a publish is already running')).toBe(false)
    expect(publisher.git).not.toHaveBeenCalled()
    expect(publisher.publish).not.toHaveBeenCalled()
    // The slot is free again for a Mac that can.
    const again = setup()
    const run = again.mac.handle('publish.start', params, context())
    await vi.waitFor(() => expect(again.publisher.publish).toHaveBeenCalled())
    again.finish(0)
    await run
  })

  it('publishes from master alone: no other branch is ever fetched to be built and signed here', async () => {
    expect(RELEASE_BRANCH).toBe('master')
    // A feature branch, a review branch, an option, a second ref: none reaches git.
    for (const branch of ['r9-publish-clean', 'feature/x', '--upload-pack=x', 'master:refs/heads/master', 'refs/heads/master', 'Master', ' master']) {
      const { mac, publisher } = setup()
      await expect(mac.run({ ...args, branch }, context())).rejects.toThrow('a release is published from master alone')
      expect(publisher.git).not.toHaveBeenCalled()
      expect(publisher.publish).not.toHaveBeenCalled()
    }
  })

  it('streams every append, returns the last meaningful failure line, and unsubscribes when done', async () => {
    const { mac, publisher, log, finish } = setup()
    const ctx = context()
    const run = mac.handle('publish.start', params, ctx)
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalled())
    log.append('building\nnotarization failed\n')
    log.append('\n== exited 1\n')
    expect(ctx.progress.mock.calls).toEqual([
      ['building\nnotarization failed\n'],
      ['\n== exited 1\n']
    ])
    finish(1)
    await expect(run).resolves.toEqual({
      ok: false,
      exit: 1,
      version: args.version,
      text: 'notarization failed'
    })
    expect(log.subscriberCount).toBe(0)
  })

  it("says why no clean tree was made as the failure's line, not the tree line before it", async () => {
    const { mac, publisher, log, finish } = setup()
    const run = mac.handle('publish.start', params, context())
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalled())
    log.append('== release v1.0.277 from /Users/me/IdeaProjects/temp-code\n')
    log.append('ERROR: no clean tree at aaaaaaaaaa: only 3.1 GB free on the disk that holds /x/publish, and a release tree needs 15.0 GB: free some space, then run it again\n== exited 1\n')
    finish(1)
    expect(await run).toMatchObject({ ok: false, text: 'no clean tree at aaaaaaaaaa: only 3.1 GB free on the disk that holds /x/publish, and a release tree needs 15.0 GB: free some space, then run it again' })
  })

  it("refuses a commit that is not on origin's branch, and never publishes", async () => {
    const { mac, publisher } = setup({ offBranch: true })
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(
      "the release's commit aaaaaaa is not on origin's master, as this Mac fetched it"
    )
    expect(publisher.publish).not.toHaveBeenCalled()
    expect(publisher.git.mock.calls.map(([argv]) => argv[0])).toEqual(['fetch', 'merge-base'])
  })

  it("refuses a commit whose package version is not the release's before spawning", async () => {
    const { mac, publisher } = setup({ version: '1.0.278' })
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(
      "the release's commit aaaaaaa is at 1.0.278, not 1.0.277"
    )
    expect(publisher.publish).not.toHaveBeenCalled()
  })

  it('passes git errors back unchanged and releases its start slot', async () => {
    const state = { gitError: "fatal: couldn't find remote ref refs/heads/master" }
    const { mac, publisher, finish } = setup(state)
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(state.gitError)
    state.gitError = ''
    const run = mac.handle('publish.start', params, context())
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalled())
    finish(0)
    await run
  })

  it.each([
    'the tree has uncommitted changes; commit first',
    'the checkout is on feature, not master',
    'v1.0.277 is already published; the feed serves it',
    'a publish is already running'
  ])('returns the Publisher refusal: %s', async (refusal) => {
    const { mac, log } = setup({ refusal })
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(refusal)
    expect(log.subscriberCount).toBe(0)
  })

  it('checks the host and caller on both methods before doing work', async () => {
    const { mac, publisher } = setup()
    for (const method of ['publish.start', 'publish.stop'] as const) {
      const body = { ...params, ...(method === 'publish.stop' ? { args: {} } : {}) }
      await expect(mac.handle(method, body, { ...context(), from: 'stranger' })).rejects.toThrow(
        'this Mac does not know that host'
      )
      await expect(
        mac.handle(
          method,
          { ...body, caller: { ...params.caller, environmentId: 'other' } },
          context()
        )
      ).rejects.toThrow('the call names another host as its caller')
    }
    expect(publisher.git).not.toHaveBeenCalled()
    expect(publisher.stop).not.toHaveBeenCalled()
  })

  it('refuses a second start during preparation and an existing local publish before pulling', async () => {
    const { mac, publisher, log, finish } = setup()
    log.setStatus({ ...log.status, phase: 'running' })
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(
      'a publish is already running'
    )
    expect(publisher.git).not.toHaveBeenCalled()
    finish(0)
    const first = mac.handle('publish.start', params, context())
    // The slot's holder names its version: the batch's step reads whether it is its own.
    await expect(mac.handle('publish.start', params, context())).rejects.toThrow(
      'a publish of v1.0.277 is already running'
    )
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalled())
    finish(0)
    await first
  })

  it('stops the Publisher and settles the waiting call', async () => {
    const { mac, publisher } = setup()
    const run = mac.handle('publish.start', params, context())
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalled())
    await expect(
      mac.handle('publish.stop', { caller: params.caller, args: {} }, context())
    ).resolves.toEqual({ stopped: true })
    expect(publisher.stop).toHaveBeenCalledOnce()
    await expect(run).resolves.toMatchObject({ ok: false, exit: 143 })
  })

  it('leaves the Windows files out when the caller makes them itself', async () => {
    const { mac, publisher, finish } = setup()
    const run = mac.handle('publish.start', { ...params, args: { ...args, leaveWindows: true } }, context())
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalledWith(args.notes, { ...AT, leaveWindows: true }))
    finish(0)
    await run
  })

  it('takes only publish pushes and sends the outcome through the peer link', async () => {
    const { mac, publisher, replies } = setup()
    expect(macPublishOffers()).toEqual(['publish', 'publish-leaves-windows'])
    expect(macPublishOffers('darwin')).toEqual(['publish', 'publish-leaves-windows'])
    expect(macPublishOffers('win32')).toEqual([])
    expect(
      mac.onPeerPush(BOX, {
        push: 'peer.call',
        callId: 'x',
        method: 'thread.list',
        params: {} as never,
        deadlineMs: 1000
      })
    ).toBe(false)
    expect(
      mac.onPeerPush(BOX, {
        push: 'peer.call',
        callId: 'x',
        method: 'publish.stop',
        params: { caller: params.caller, args: {} },
        deadlineMs: 1000
      })
    ).toBe(true)
    await vi.waitFor(() =>
      expect(replies).toContainEqual({
        method: 'peer.reply',
        params: { callId: 'x', ok: true, result: { stopped: true } }
      })
    )
    expect(publisher.stop).toHaveBeenCalledOnce()
  })

  it('does not start a publish whose deadline passed during the fetch', async () => {
    const { mac, publisher } = setup()
    await expect(
      mac.handle('publish.start', params, { ...context(), deadlineAt: Date.now() - 1 })
    ).rejects.toThrow('the publish deadline passed')
    expect(publisher.publish).not.toHaveBeenCalled()
  })

  it('cleans up its subscription if the call deadline passes', async () => {
    const { mac, log } = setup()
    await expect(
      mac.handle('publish.start', params, { ...context(), deadlineAt: Date.now() + 20 })
    ).rejects.toThrow('the publish deadline passed')
    expect(log.subscriberCount).toBe(0)
  })
})

describe('LocalPublish', () => {
  it("runs the Mac's own job for the Mac's batch, lines joined across chunks, stop through the Publisher", async () => {
    const { mac, publisher, log, finish } = setup()
    const local = new LocalPublish(mac, { stop: () => publisher.stop() })
    expect(local.resolveMac()).toBe('this Mac')
    const lines: string[] = []
    const run = local.start('m', args, (line) => lines.push(line))
    await vi.waitFor(() => expect(publisher.publish).toHaveBeenCalledWith(args.notes, AT))
    log.append('phase › gate\nphase ✓ ga')
    log.append('te 71s\nphase ✓ total 4m12s 1.0.277\n')
    expect(lines).toEqual(['phase › gate', 'phase ✓ gate 71s', 'phase ✓ total 4m12s 1.0.277'])
    finish(0)
    await expect(run.done).resolves.toEqual({ ok: true, exit: 0, version: '1.0.277', text: 'Published 1.0.277 in 4m12s' })
    await run.stop()
    expect(publisher.stop).toHaveBeenCalled()
  })
})

describe('canSign', () => {
  const ID = '  1) ABC "Developer ID Application: L (TEAM1)"\n     1 valid identities found\n'
  const NONE = '     0 valid identities found\n'

  it('is what the Keychain lists each time it is asked, never an answer kept from before', async () => {
    expect(hasSigningIdentity(ID)).toBe(true)
    expect(hasSigningIdentity(NONE)).toBe(false)
    expect(hasSigningIdentity('  1) ABC "Apple Development: x (T1)"\n     1 valid identities found\n')).toBe(false)
    let asks = 0
    const listing = (text: string) => async () => (asks++, text)
    expect(await canSign('darwin', listing(NONE))).toBe(false)
    // A certificate added while the app runs is seen at the next ask, and one removed too.
    expect(await canSign('darwin', listing(ID))).toBe(true)
    expect(await canSign('darwin', listing(NONE))).toBe(false)
    expect(asks).toBe(3)
  })

  it('a question that fails is no, never a guess; off a Mac nothing is said and nothing is asked', async () => {
    expect(await canSign('darwin', async () => Promise.reject(new Error('security: timed out')))).toBe(false)
    let asks = 0
    const ask = async () => (asks++, ID)
    expect(await canSign('linux', ask)).toBeUndefined()
    expect(await canSign('win32', ask)).toBeUndefined()
    expect(asks).toBe(0)
  })

  it('watched: each new answer is kept BEFORE it is said, so the registration it starts says the new one', async () => {
    vi.useFakeTimers()
    try {
      let can: boolean | undefined = false
      let asks = 0
      /** what a registration started by `changed` would say: `known()` at that moment */
      const registered: (boolean | undefined)[] = []
      const watch: SigningWatch = new SigningWatch({ ask: async () => (asks++, can), changed: () => registered.push(watch.known()), everyMs: 1_000 })
      // Before the first answer a registration says nothing, as an older Mac does.
      expect(watch.known()).toBeUndefined()
      watch.start()
      await vi.advanceTimersByTimeAsync(0)
      // The first answer registers: links that opened before it said nothing.
      expect(registered).toEqual([false])
      await vi.advanceTimersByTimeAsync(3_000)
      expect(registered).toEqual([false])
      // The certificate arrives while the app runs (the Mac mini's, 2026-12-21): the box hears true, not the old false.
      can = true
      await vi.advanceTimersByTimeAsync(1_000)
      expect(registered).toEqual([false, true])
      expect(watch.known()).toBe(true)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(registered).toEqual([false, true])
      // A publish here was refused for want of an identity (one failed read), and the box struck this Mac from the
      // choice: the next look, finding the identity, says true again, though the watch's own answer never changed.
      watch.said(false)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(registered).toEqual([false, true, true])
      // The certificate goes: the box hears false, not the old true.
      can = false
      await vi.advanceTimersByTimeAsync(1_000)
      expect(registered).toEqual([false, true, true, false])
      watch.stop()
      can = true
      const before = asks
      await vi.advanceTimersByTimeAsync(5_000)
      expect(registered).toHaveLength(4)
      expect(asks).toBe(before)
      // Off a Mac the first answer is "nothing to say": the watch stops itself and says nothing.
      let offAsks = 0
      const off = new SigningWatch({ ask: () => (offAsks++, undefined), changed: () => registered.push(true), everyMs: 1_000 })
      off.start()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(offAsks).toBe(1)
      expect(off.known()).toBeUndefined()
      expect(registered).toHaveLength(4)
    } finally {
      vi.useRealTimers()
    }
  })
})
