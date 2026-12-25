import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import { ATTACHMENT_PARAMS, FENCED_PARAMS, FenceError, attachmentPaths, elsewherePath, expandPath, fenceDenied, fenceRequest, fencedPaths, guestPath, insideRoots, plainWindowsPath, requestBases, workSourcePaths, SOURCE_DEPTH_MAX
} from './fence'
import { isWorkMethod } from '@shared/work/wire'
import { OWNER_READ_METHODS } from './ownerReads'
import { capabilityRefusal, DEVICE_METHODS, requiredCapability, type Capability } from '@shared/capabilities'
import { mayAct, TARGETS, type Caller } from '@shared/computerKind'
import { isManageMethod, manageRefusal, PROGRAM_ROWS, type ManageMethod } from '@shared/manage'
import { OWN_DENIED } from '@shared/ownCaps'

/** R2 H1/H2: the real-path fence every remote request passes before a handler runs. */
let dir: string
let root: string
let outside: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-fence-'))
  root = join(dir, 'repo')
  outside = join(dir, 'elsewhere')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(dir, 'repo-other'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(root, 'src', 'a.ts'), 'a')
  writeFileSync(join(outside, 'secret'), 's')
  // A standard Windows user may make a junction but no symlink: both links are junctions there, the one out to the folder.
  if (process.platform === 'win32') symlinkSync(outside, join(root, 'link-out'), 'junction')
  else symlinkSync(join(outside, 'secret'), join(root, 'link-out'))
  symlinkSync(root, join(dir, 'alias'), 'junction')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('insideRoots', () => {
  it('admits a file under a root, by either spelling of the root', () => {
    expect(insideRoots(join(root, 'src', 'a.ts'), [root])).toBe(true)
    expect(insideRoots(root, [root])).toBe(true)
    expect(insideRoots(join(dir, 'alias', 'src', 'a.ts'), [root])).toBe(true)
    expect(insideRoots(join(root, 'src', 'a.ts'), [join(dir, 'alias')])).toBe(true)
    // /tmp vs /private/tmp on macOS: the real spelling of the file against the given root.
    expect(insideRoots(join(realpathSync(root), 'src', 'a.ts'), [root])).toBe(true)
  })
  it('admits a path that does not exist yet inside a root', () => {
    expect(insideRoots(join(root, 'new', 'file.md'), [root])).toBe(true)
    expect(insideRoots(join(outside, 'new', 'file.md'), [root])).toBe(false)
  })
  it('refuses escapes, prefix siblings, and a symlink that points out', () => {
    expect(insideRoots(join(root, '..', 'elsewhere', 'secret'), [root])).toBe(false)
    expect(insideRoots(join(dir, 'repo-other', 'x'), [root])).toBe(false)
    expect(insideRoots(join(root, 'link-out'), [root])).toBe(false)
    expect(insideRoots('/etc/passwd', [root])).toBe(false)
    expect(insideRoots(join(root, 'src', 'a.ts'), [])).toBe(false)
  })
  it('reads ~ the way the handlers do', () => {
    expect(expandPath('~')).toBe(homedir())
    expect(expandPath('~/x')).toBe(join(homedir(), 'x'))
    expect(insideRoots('~/.ssh/id_rsa', [root])).toBe(false)
  })
})

describe('FENCED_PARAMS', () => {
  const PATH_KEYS = new Set(['path', 'paths', 'cwd', 'parent', 'from', 'destParent', 'sourcePath', 'projectPath', 'options'])
  /** Fenced elsewhere, or a key that only looks like a path (`from` is a host id on accounts.*, catalog.exchange, peer.register, peer.presence, relay.notice, relay.browserEndpoints, ports.*, session.move (local-only), harness.manifest and memory.exchange, whose relPaths are checked against their sets in harnessSet.ts and memorySet.ts). */
  // The mac.* paths name files on the Mac, not here: they are local-only on this host, and the
  // Mac enforces its own policy (managed roots, shared folders, per-request approval) in macBridge.ts.
  // `ports.offer {from, ports}`: `from` is the offering computer's id, held to the socket that registered as it
  // (index.ts, as the other ports.* rows); a port is a number and its words, no file.
  // `harness.pull {from, epoch, since}`: `from` is the asking computer's id (peerBound.ts holds it to its socket);
  // the answer is the box's own ledger rows, and a file comes by its hash alone (`harness.pull.file`).
  const OWN_FENCE = new Set(['fs.media', 'fs.page', 'file.read', 'catalog.exchange', 'accounts.push', 'accounts.pull', 'accounts.removed', 'accounts.headroom', 'harness.manifest', 'harness.pull', 'memory.exchange', 'session.move', 'peer.register', 'peer.presence', 'relay.notice', 'relay.browserEndpoints', 'ports.bound', 'ports.open', 'ports.data', 'ports.close', 'ports.offer', 'mac.readFile', 'mac.listDir', 'mac.fetchFile', 'mac.run', 'mac.writeFile'])
  /**
   * This host's own window alone (`local` in capabilities.ts: every key, relayed lane and bare local socket is
   * refused before a handler runs), so no remote caller names the path and no fence is asked. Each is held to
   * `local` below: one given to a key later fails here until it has a fence.
   * - `devices.setup.folders`: the setup's folder pick.
   * - `copy.read`: a piece of a file his window sends to another of his computers (Copy to…, shared/copyThere.ts).
   */
  const LOCAL_ONLY = new Set(['devices.setup.folders', 'copy.read'])
  /**
   * Names a program this computer then runs, not a file a caller reads or writes. The roots are no measure of it:
   * agy lives outside them (`~/.local/bin`, a package manager's folder), and the roots are where a remote key may
   * write. Its wall is who may name it (shared/manage.ts `PROGRAM_ROWS`): an admin row, and from another computer
   * only a caller who may also answer an ask on this one, held below.
   */
  const NAMES_A_PROGRAM = new Set(['antigravity.path.set'])
  const paramsOf = (option: z.ZodTypeAny): z.ZodObject<z.ZodRawShape> | null => {
    let schema = (option as z.ZodObject<{ params: z.ZodTypeAny }>).shape.params
    while (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault)
      schema = (schema._def as unknown as { innerType: z.ZodTypeAny }).innerType
    return schema instanceof z.ZodObject ? schema : null
  }
  it('covers every path-taking method that is not scoped by an id or fenced on its own', () => {
    const missing: string[] = []
    for (const option of ClientRequestSchema.options as z.ZodTypeAny[]) {
      const method = (option as z.ZodObject<{ method: z.ZodLiteral<string> }>).shape.method.value
      const params = paramsOf(option)
      if (!params) continue
      const keys = Object.keys(params.shape)
      if (isWorkMethod(method)) continue // held to Work's own rule below: a file only inside a CanvasSource
      if (keys.some((k) => /Id$/.test(k))) continue // relative to a project, workspace or session
      if (!keys.some((k) => PATH_KEYS.has(k))) continue
      if (OWN_FENCE.has(method)) continue
      if (LOCAL_ONLY.has(method) && requiredCapability({ method } as ClientRequest) === 'local') continue
      if (NAMES_A_PROGRAM.has(method)) continue
      if (!(method in FENCED_PARAMS) && !(method in ATTACHMENT_PARAMS)) missing.push(method)
    }
    expect(missing).toEqual([])
  })
  it('a local-only path method is refused every key before its handler: a full key, his own computer, a given one', () => {
    for (const method of LOCAL_ONLY)
      for (const caps of [['admin', 'approve', 'operate', 'read'], ['approve', 'device', 'operate', 'own', 'read'], ['device', 'operate', 'read']] as Capability[][])
        expect(capabilityRefusal(caps, { method } as ClientRequest), `${method} ${caps}`).toBe(`forbidden: ${method} is local-only`)
  })
  it('a row that names a program is an admin row, and from afar only a caller who may answer an ask there sets it', () => {
    for (const method of NAMES_A_PROGRAM) {
      expect(requiredCapability({ method } as ClientRequest), method).toBe('admin')
      expect(isManageMethod(method) && PROGRAM_ROWS.has(method), method).toBe(true)
      // a device key's admin rows and a given computer's never hold it
      expect(DEVICE_METHODS.has(method), method).toBe(false)
      // asked directly, with no relayed lane for the manage table to judge: his own computer's key and a given one's are refused, a full key of his passes
      expect(OWN_DENIED.has(method), method).toBe(true)
      expect(capabilityRefusal(['approve', 'device', 'operate', 'own', 'read'], { method } as ClientRequest), method).toBe(`forbidden: ${method} is not for one of his own computers`)
      expect(capabilityRefusal(['approve', 'device', 'operate', 'read'], { method } as ClientRequest), method).toBe(`forbidden: ${method} needs admin`)
      expect(capabilityRefusal(['admin', 'approve', 'operate', 'read'], { method } as ClientRequest), method).toBeNull()
      const callers: Caller[] = ['giver', 'own', 'given', 'managed', 'admin', 'phone', 'thread', 'box']
      for (const caller of callers)
        for (const target of TARGETS)
          if (manageRefusal(caller, target, method as ManageMethod, { turnedOn: true }) === null)
            expect(mayAct(caller, target, 'answer', { turnedOn: true }), `${caller} sets ${method} on ${target}`).toBe(true)
    }
  })
  it("his own desktop's wider reads are read methods that name a path, every one fenced here or on its own", () => {
    for (const method of OWNER_READ_METHODS) {
      expect(requiredCapability({ method } as ClientRequest), method).toBe('read')
      expect(method in FENCED_PARAMS || OWN_FENCE.has(method), method).toBe(true)
    }
  })
  it('no Work method has a path param of its own: a file is named inside a CanvasSource, which the fence reads', () => {
    // `from` and `options` are not paths in Work (`work.outbox.grant {from: HeldRef}`), so they are not in this list.
    const WORK_PATH_KEYS = ['path', 'paths', 'cwd', 'parent', 'destParent', 'sourcePath', 'projectPath']
    const offenders: string[] = []
    for (const option of ClientRequestSchema.options as z.ZodTypeAny[]) {
      const method = (option as z.ZodObject<{ method: z.ZodLiteral<string> }>).shape.method.value
      if (!isWorkMethod(method)) continue
      const keys = Object.keys(paramsOf(option)?.shape ?? {})
      if (keys.some((k) => WORK_PATH_KEYS.includes(k))) offenders.push(method)
    }
    expect(offenders).toEqual([])
  })
  it('checkpoint methods name a thread only: the host reads the cwd off its row', () => {
    const methods = (ClientRequestSchema.options as z.ZodTypeAny[])
      .map((option) => ({ method: (option as z.ZodObject<{ method: z.ZodLiteral<string> }>).shape.method.value, params: paramsOf(option) }))
      .filter(({ method }) => method.startsWith('checkpoint.'))
    expect(methods.map(({ method }) => method).sort()).toEqual(['checkpoint.keep', 'checkpoint.status', 'checkpoint.undo'])
    for (const { params } of methods) expect(Object.keys(params?.shape ?? {}).filter((k) => PATH_KEYS.has(k))).toEqual([])
  })
  it('covers every method whose params carry attachments', () => {
    const missing: string[] = []
    for (const option of ClientRequestSchema.options as z.ZodTypeAny[]) {
      const method = (option as z.ZodObject<{ method: z.ZodLiteral<string> }>).shape.method.value
      const params = paramsOf(option)
      if (params && 'attachments' in params.shape && !(method in ATTACHMENT_PARAMS)) missing.push(method)
    }
    expect(missing).toEqual([])
    expect(Object.keys(ATTACHMENT_PARAMS).sort()).toEqual(['attachment.read', 'queue.add', 'runPlan.sendGo', 'session.create', 'session.send'])
  })
  it('names the right params', () => {
    const req = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
    expect(fencedPaths(req('fs.readText', { path: '/a' }))).toEqual(['/a'])
    expect(fencedPaths(req('fs.statFiles', { paths: ['/a', '/b'] }))).toEqual(['/a', '/b'])
    expect(fencedPaths(req('fs.copyPath', { from: '/a', destParent: '/b' }))).toEqual(['/a', '/b'])
    expect(fencedPaths(req('fs.createPath', { parent: '/r', name: '../x', isDir: false }))).toEqual(['/r', resolve('/x')])
    expect(fencedPaths(req('fs.renamePath', { path: '/r/a', name: 'b' }))).toEqual(['/r/a', resolve('/r/b')])
    expect(fencedPaths(req('git.log', { cwd: '/r' }))).toEqual(['/r'])
    expect(fencedPaths(req('git.clone', { url: 'https://x/y', parent: '/p' }))).toEqual(['/p'])
    expect(fencedPaths(req('search.project', { options: { cwd: '/r', query: 'q' } }))).toEqual(['/r'])
    expect(fencedPaths(req('workspace.create', { path: '/w' }))).toEqual(['/w'])
    expect(fencedPaths(req('session.create', { provider: 'claude', model: 'm' }))).toEqual([])
    expect(fencedPaths(req('session.list', {}))).toBeNull()
    expect(fencedPaths(req('attachment.readRange', { path: '/a', offset: 0, length: 1 }))).toEqual(['/a'])
    expect(fencedPaths(req('attachment.digest', { path: '/a' }))).toEqual(['/a'])
    // Uploads name a session and an upload id, never a path.
    expect(fencedPaths(req('attachment.begin', { sessionId: 's', name: 'a', size: 1, sha256: 'x' }))).toBeNull()
  })
  it('names the file paths of a turn, never a thread reference', () => {
    const req = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
    const atts = [
      { path: '/r/a.png', name: 'a.png', kind: 'image' },
      { path: 'thread:abc', name: 'T', kind: 'thread', sessionId: 'abc' },
      { path: '/r/shot.jpg', name: 'shot', kind: 'appshot', textPath: '/r/shot.txt' }
    ]
    expect(attachmentPaths(req('session.send', { sessionId: 's', text: 't', attachments: atts }))).toEqual([
      '/r/a.png',
      '/r/shot.jpg',
      '/r/shot.txt'
    ])
    expect(attachmentPaths(req('queue.add', { sessionId: 's', text: 't', attachments: atts.slice(0, 2) }))).toEqual(['/r/a.png'])
    // A create that carries its first message carries that message's files, fenced as a send's.
    expect(attachmentPaths(req('session.create', { cwd: '/r', firstMessage: 't', attachments: atts.slice(0, 1) }))).toEqual(['/r/a.png'])
    expect(attachmentPaths(req('session.send', { sessionId: 's', text: 't' }))).toEqual([])
    // A go with his message is a send: its files are named the same way.
    expect(attachmentPaths(req('runPlan.sendGo', { sessionId: 's', text: 'just go', attachments: atts.slice(0, 1) }))).toEqual(['/r/a.png'])
    expect(attachmentPaths(req('session.list', {}))).toBeNull()
    expect(attachmentPaths(req('attachment.read', { path: '/a' }))).toEqual(['/a'])
  })
})

describe('fenceRequest on attachments', () => {
  const send = (method: 'session.send' | 'queue.add' | 'runPlan.sendGo', attachments: unknown[]): ClientRequest =>
    ({ id: '1', method, params: { sessionId: 's', text: 'look', attachments } }) as ClientRequest
  const pasteDir = () => join(dir, 'pastes')
  beforeAll(() => {
    mkdirSync(pasteDir(), { recursive: true })
    writeFileSync(join(pasteDir(), 'p.png'), 'p')
    mkdirSync(join(root, '.temp-code', 'attachments', 's'), { recursive: true })
    writeFileSync(join(root, '.temp-code', 'attachments', 's', 'up.pdf'), 'u')
  })
  it('admits an uploaded file under the thread dir, a paste, and a thread reference', () => {
    for (const method of ['session.send', 'queue.add', 'runPlan.sendGo'] as const) {
      expect(() =>
        fenceRequest(
          send(method, [
            { path: join(root, '.temp-code', 'attachments', 's', 'up.pdf'), name: 'up.pdf', kind: 'file' },
            { path: join(pasteDir(), 'p.png'), name: 'p.png', kind: 'image' },
            { path: 'thread:abc', name: 'T', kind: 'thread', sessionId: 'abc' }
          ]),
          [root],
          [pasteDir()]
        )
      ).not.toThrow()
    }
  })
  it('refuses a Mac path outside the roots with the one typed error', () => {
    for (const method of ['session.send', 'queue.add', 'runPlan.sendGo'] as const) {
      let caught: unknown
      try {
        fenceRequest(send(method, [{ path: '/Users/landon/Desktop/report.pdf', name: 'report.pdf', kind: 'file' }]), [root], [pasteDir()])
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(FenceError)
      expect((caught as Error).message).toBe(`forbidden: ${method} is outside app-managed roots`)
      expect((caught as Error).message).not.toContain('/Users')
    }
  })
  it('refuses an appshot whose text file sits outside, an escape, and a symlink out', () => {
    expect(() =>
      fenceRequest(send('session.send', [{ path: join(root, 'src', 'a.ts'), name: 's', kind: 'appshot', textPath: join(outside, 'secret') }]), [root])
    ).toThrow(FenceError)
    expect(() =>
      fenceRequest(send('session.send', [{ path: join(root, '..', 'elsewhere', 'secret'), name: 's', kind: 'file' }]), [root])
    ).toThrow(FenceError)
    expect(() => fenceRequest(send('session.send', [{ path: join(root, 'link-out'), name: 'l', kind: 'file' }]), [root])).toThrow(FenceError)
    // The paste dir widens attachment paths only, never a fs.* path.
    expect(() => fenceRequest(req2('fs.readText', { path: join(pasteDir(), 'p.png') }), [root], [pasteDir()])).toThrow(FenceError)
  })
  const req2 = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
  it('fences a remote attachment.read to the roots and the paste dir', () => {
    const read = (path: string) => fenceRequest(req2('attachment.read', { path }), [root], [pasteDir()])
    expect(() => read(join(root, 'src', 'a.ts'))).not.toThrow()
    expect(() => read(join(pasteDir(), 'p.png'))).not.toThrow()
    expect(() => read(join(dir, 'repo-other', 'x.png'))).toThrow(FenceError)
    expect(() => read(join(root, 'link-out'))).toThrow(FenceError)
    expect(() => read('~/.ssh/id_rsa')).toThrow(FenceError)
  })
})

describe('fenceRequest', () => {
  const req = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
  it('refuses the computer history inside a root, by a symlink too, and still admits what sits beside it', () => {
    // a workspace opened on the app's data directory, and another that links to it
    const data = join(root, 'data')
    const history = join(data, 'computer', 'history')
    mkdirSync(join(history, 't1', 'steps'), { recursive: true })
    writeFileSync(join(history, 't1', 'log.jsonl'), '{}')
    writeFileSync(join(history, 't1', 'steps', '1.jpg'), 'jpg')
    writeFileSync(join(data, 'computer', 'beside.txt'), 'x')
    symlinkSync(data, join(outside, 'data-link'), 'junction')
    const roots = [root, outside]
    const picture = join(history, 't1', 'steps', '1.jpg')
    // without the denied directory the roots admit it: that is what the fence closes
    expect(() => fenceRequest(req('fs.readBase64', { path: picture }), roots)).not.toThrow()
    for (const path of [picture, join(history, 't1', 'log.jsonl'), history, join(outside, 'data-link', 'computer', 'history', 't1', 'steps', '1.jpg')]) {
      expect(() => fenceRequest(req('fs.readBase64', { path }), roots, [], [history]), path).toThrow(FenceError)
      expect(() => fenceRequest(req('fs.readText', { path }), roots, [], [history]), path).toThrow(FenceError)
      expect(() => fenceRequest(req('fs.statFiles', { paths: [join(root, 'src', 'a.ts'), path] }), roots, [], [history]), path).toThrow(FenceError)
      expect(() => fenceRequest(req('attachment.read', { path }), roots, [], [history]), path).toThrow(FenceError)
    }
    expect(() => fenceRequest(req('fs.listPath', { path: history }), roots, [], [history])).toThrow(FenceError)
    expect(() => fenceRequest(req('git.log', { cwd: join(history, 't1') }), roots, [], [history])).toThrow(FenceError)
    expect(() => fenceRequest(req('fs.readText', { path: join(data, 'computer', 'beside.txt') }), roots, [], [history])).not.toThrow()
    expect(() => fenceRequest(req('fs.readText', { path: join(root, 'src', 'a.ts') }), roots, [], [history])).not.toThrow()
    // a history that does not exist yet denies nothing else
    expect(() => fenceRequest(req('fs.readText', { path: join(root, 'src', 'a.ts') }), roots, [], [join(dir, 'no-such', 'history')])).not.toThrow()
  })
  it('fenceDenied: a file named through a project id or inside a cwd, and a copy that would carry the history out, are refused', () => {
    const data = join(root, 'deny-data')
    const history = join(data, 'computer', 'history')
    mkdirSync(join(history, 't1', 'steps'), { recursive: true })
    writeFileSync(join(history, 't1', 'steps', '1.txt'), 'what was read')
    writeFileSync(join(data, 'computer', 'beside.txt'), 'x')
    const denied = [history]
    const project = (id: string): string | undefined => (id === 'p-data' ? data : id === 'p-root' ? root : undefined)
    const check = (method: string, params: unknown): void => {
      const r = req(method, params)
      fenceDenied(r, requestBases(r, project), denied)
    }
    // project-scoped: the path is relative to the project's checkout, which the path table never sees
    expect(() => check('fs.read', { projectId: 'p-data', path: 'computer/history/t1/steps/1.txt' })).toThrow(FenceError)
    expect(() => check('fs.read', { projectId: 'p-root', path: 'deny-data/computer/history/t1/log.jsonl' })).toThrow(FenceError)
    expect(() => check('fs.list', { projectId: 'p-data', dir: 'computer/history' })).toThrow(FenceError)
    expect(() => check('fs.list', { projectId: 'p-data', dir: 'computer/history/t1/steps' })).toThrow(FenceError)
    expect(() => check('fs.write', { projectId: 'p-data', path: 'computer/history/t1/steps/1.txt', content: 'x' })).toThrow(FenceError)
    expect(() => check('project.blame', { projectId: 'p-data', path: 'computer/history/t1/log.jsonl' })).toThrow(FenceError)
    // a dotted way round is the same place
    expect(() => check('fs.read', { projectId: 'p-data', path: 'computer/../computer/history/t1/steps/1.txt' })).toThrow(FenceError)
    // a file named inside a cwd
    expect(() => check('git.fileDiff', { cwd: data, path: 'computer/history/t1/steps/1.txt' })).toThrow(FenceError)
    expect(() => check('search.project', { options: { cwd: data, query: 'x', include: 'computer/history/t1' } })).toThrow(FenceError)
    // a copy or a move whose source holds the history would carry it to where nothing denies it
    expect(() => check('fs.copyPath', { from: join(data, 'computer'), destParent: join(root, 'src') })).toThrow(FenceError)
    expect(() => check('fs.copyPath', { from: data, destParent: join(root, 'src') })).toThrow(FenceError)
    expect(() => check('fs.movePath', { from: join(data, 'computer'), destParent: join(root, 'src') })).toThrow(FenceError)
    // what sits beside it, and every other project, is as it was
    expect(() => check('fs.read', { projectId: 'p-data', path: 'computer/beside.txt' })).not.toThrow()
    expect(() => check('fs.list', { projectId: 'p-data', dir: 'computer' })).not.toThrow()
    expect(() => check('fs.read', { projectId: 'p-root', path: 'src/a.ts' })).not.toThrow()
    expect(() => check('fs.copyPath', { from: join(root, 'src'), destParent: join(root, 'out') })).not.toThrow()
    expect(() => check('git.fileDiff', { cwd: root, path: 'src/a.ts' })).not.toThrow()
    // file.read is fenced to the app's own directories by its handler; the history inside one is still not its to read,
    // by its real place or through a link to it
    expect(() => check('file.read', { path: join(history, 't1', 'steps', '1.txt') })).toThrow(FenceError)
    symlinkSync(history, join(root, 'linked-history'), 'junction')
    expect(() => check('file.read', { path: join(root, 'linked-history', 't1', 'steps', '1.txt') })).toThrow(FenceError)
    expect(() => check('file.read', { path: join(data, 'computer', 'beside.txt') })).not.toThrow()
    // a path of several lines, or of great length, that normalizes into the history is the same place
    expect(() => check('fs.read', { projectId: 'p-data', path: 'computer/\n/../history/t1/steps/1.txt' })).toThrow(FenceError)
    expect(() => check('fs.read', { projectId: 'p-data', path: `${'x/../'.repeat(2000)}computer/history/t1/steps/1.txt` })).toThrow(FenceError)
    expect(() => check('fs.read', { projectId: 'p-data', path: `${'x/../'.repeat(2000)}computer/beside.txt` })).not.toThrow()
    expect(() => check('fs.read', { projectId: 'p-root', path: 'src/\n/../a.ts' })).not.toThrow()
    // a file's content and a search's words are not paths, and a method that names no file is never read as one
    expect(() => check('fs.write', { projectId: 'p-root', path: 'src/a.ts', content: join(history, 't1') })).not.toThrow()
    expect(() => check('search.project', { options: { cwd: data, query: 'computer/history' } })).not.toThrow()
    expect(() => check('session.send', { sessionId: 's1', text: join(history, 't1', 'steps', '1.txt') })).not.toThrow()
    // a request with more strings, or deeper params, than the check reads is refused, never passed unread
    const padded = [...Array.from({ length: 100_001 }, () => 'x'), 'computer/history/t1/steps/1.txt']
    expect(() => check('project.commit', { projectId: 'p-root', files: padded })).toThrow(FenceError)
    // a long list of real paths is read whole
    expect(() => check('project.commit', { projectId: 'p-data', files: [...Array.from({ length: 500 }, (_, i) => `src/${i}.ts`), 'computer/history/t1/steps/1.txt'] })).toThrow(FenceError)
    expect(() => check('project.commit', { projectId: 'p-root', files: Array.from({ length: 500 }, (_, i) => `src/${i}.ts`) })).not.toThrow()
    let deep: unknown = 'computer/history/t1/steps/1.txt'
    for (let i = 0; i < 12; i++) deep = { in: deep }
    expect(() => check('fs.read', { projectId: 'p-data', path: 'computer/beside.txt', extra: deep })).toThrow(FenceError)
    // nothing denied, nothing refused
    const open = req('fs.read', { projectId: 'p-data', path: 'computer/history/t1/steps/1.txt' })
    expect(() => fenceDenied(open, requestBases(open, project), [])).not.toThrow()
  })

  it("passes the mail chat's two window verbs, which name no file, under his key's caps: adopt operates, find reads", () => {
    const adopt = req('work.mail.chat.adopt', { workspaceId: 'w1', sessionId: 's1', kind: 'mail', mailThreadId: 'm1' })
    const find = req('work.mail.chat.find', { workspaceId: 'w1', mailThreadId: 'm1' })
    for (const r of [adopt, find] as const) {
      expect(ClientRequestSchema.safeParse(r).success, r.method).toBe(true)
      expect(workSourcePaths(r), r.method).toEqual([])
      expect(() => fenceRequest(r, []), r.method).not.toThrow()
    }
    expect(requiredCapability(adopt)).toBe('operate')
    expect(requiredCapability(find)).toBe('read')
  })

  it('passes a request inside the roots and ignores methods without paths', () => {
    expect(() => fenceRequest(req('fs.readText', { path: join(root, 'src', 'a.ts') }), [root])).not.toThrow()
    expect(() => fenceRequest(req('session.list', {}), [])).not.toThrow()
  })
  it('throws the one typed error, naming the method and never the path', () => {
    let caught: unknown
    try {
      fenceRequest(req('fs.readText', { path: join(outside, 'secret') }), [root])
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(FenceError)
    expect((caught as FenceError).code).toBe('outside-roots')
    expect((caught as Error).message).toBe('forbidden: fs.readText is outside app-managed roots')
    expect((caught as Error).message).not.toContain(outside)
    expect(() => fenceRequest(req('fs.statFiles', { paths: [join(root, 'src', 'a.ts'), '/etc/hosts'] }), [root])).toThrow(FenceError)
    expect(() => fenceRequest(req('fs.createPath', { parent: root, name: '../escape', isDir: true }), [root])).toThrow(FenceError)
    expect(() => fenceRequest(req('fs.readText', { path: join(root, 'link-out') }), [root])).toThrow(FenceError)
  })
})

describe('Work: a file named inside a CanvasSource', () => {
  const req = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
  const file = (path: string) => ({ at: 'file', host: 'env_1', path })
  it('reads the sources of a Work method and of a create, wherever they sit in the params', () => {
    expect(workSourcePaths(req('work.canvas.open', { sessionId: 's', kind: 'pdf', source: file('/r/a.pdf'), title: 'A' }))).toEqual(['/r/a.pdf'])
    expect(workSourcePaths(req('work.routines.set', { routine: { trigger: { on: 'file', source: file('/r/b.xlsx'), by: 'someone-else' } } }))).toEqual(['/r/b.xlsx'])
    expect(
      workSourcePaths(req('app.workCall', { sessionId: 's', token: 't', call: 1, tool: 'canvas_open', args: { source: { at: 'microsoft', host: 'env_1', app: 'excel', name: 'B', ref: { kind: 'path', path: '/r/b.xlsx' } } } }))
    ).toEqual(['/r/b.xlsx'])
    // a Teams or SharePoint file is a URL: no path to fence
    expect(workSourcePaths(req('work.canvas.open', { source: { at: 'microsoft', host: 'env_1', app: 'word', name: 'D', ref: { kind: 'url', url: 'https://x/y' } } }))).toEqual([])
    expect(workSourcePaths(req('work.canvas.open', { source: { at: 'lifeos', table: 'docs', id: 'd1' } }))).toEqual([])
    expect(workSourcePaths(req('session.create', { provider: 'claude', model: 'm', about: { kind: 'selection', label: 'A', ref: file('/r/a.pdf') } }))).toEqual(['/r/a.pdf'])
    // only `about` is read on a create, and no other method is read at all
    expect(workSourcePaths(req('session.create', { provider: 'claude', model: 'm', cwd: '/r' }))).toEqual([])
    expect(workSourcePaths(req('session.list', { at: 'file', path: '/etc/hosts' }))).toBeNull()
  })
  it('fences them by the same roots and the same typed error', () => {
    const open = (path: string): ClientRequest => req('work.canvas.open', { sessionId: 's', kind: 'pdf', source: file(path), title: 'A' })
    expect(() => fenceRequest(open(join(root, 'src', 'a.ts')), [root])).not.toThrow()
    expect(() => fenceRequest(open(join(outside, 'secret')), [root])).toThrow(FenceError)
    expect(() => fenceRequest(open(join(root, 'link-out')), [root])).toThrow(FenceError)
    // a denied directory inside a root stays denied
    expect(() => fenceRequest(open(join(root, 'src', 'a.ts')), [root], [], [join(root, 'src')])).toThrow(FenceError)
    const about = (path: string): ClientRequest => req('session.create', { provider: 'claude', model: 'm', about: { kind: 'selection', label: 'A', ref: file(path) } })
    expect(() => fenceRequest(about(join(root, 'src', 'a.ts')), [root])).not.toThrow()
    expect(() => fenceRequest(about('/etc/hosts'), [root])).toThrow('forbidden: session.create is outside app-managed roots')
    // What the window sends, so that the fence stays as it is: a starter copied by its id (its file lies in the app's
    // own folders, which no key may name by path), and a create whose chip is a LifeOS row, never a library's path.
    expect(() => fenceRequest(req('work.templates.save', { workspaceId: 'w', source: file(join(outside, 'work-templates', 'Letter.docx')), name: 'Letter' }), [root])).toThrow(FenceError)
    expect(() => fenceRequest(req('work.templates.save', { workspaceId: 'w', template: 'all:Letter.docx', name: 'Letter' }), [root])).not.toThrow()
    expect(() => fenceRequest(req('session.create', { provider: 'claude', model: 'm', about: { kind: 'mail', label: 'A', ref: { at: 'lifeos', table: 'mailThreads', id: 'm1' } } }), [root])).not.toThrow()
  })
  it('refuses a Work request nested deeper than it reads, never passing it unread', () => {
    let deep: unknown = file('/etc/hosts')
    for (let i = 0; i < SOURCE_DEPTH_MAX + 4; i++) deep = { inner: deep }
    expect(() => fenceRequest(req('work.canvas.open', { deep }), ['/'])).toThrow(FenceError)
  })
  it("passes a sheet's edit of a cell with rich text, as his window on another computer sends it", () => {
    const cell = { v: 'Proof 0253', s: { ff: 'Arial', fs: 11, cl: { rgb: '#000000' } }, p: { id: 'd', body: { dataStream: 'Proof 0253\r\n', textRuns: [{ st: 0, ed: 10, ts: { cl: { rgb: '#000000' }, bl: { v: 1 } } }], paragraphs: [{ startIndex: 10, paragraphStyle: { horizontalAlign: { v: 0 } } }] }, documentStyle: { pageSize: { width: { v: 100 } } } } }
    const edit = req('work.sheets.edit', { itemId: 'i1', baseRev: 3, mutations: [{ id: 'sheet.mutation.set-range-values', params: { unitId: 'u', subUnitId: 's', cellValue: { 0: { 0: cell } } } }] })
    expect(() => fenceRequest(edit, ['/r'])).not.toThrow()
  })
  it('a Work workspace names no folder, so workspace.create fences only a path it is given', () => {
    expect(fencedPaths(req('workspace.create', { kind: 'work', name: 'Purdue', sector: 'purdue' }))).toEqual([])
    expect(fencedPaths(req('workspace.create', { path: '/w' }))).toEqual(['/w'])
  })
})

describe("a file in the Windows VM a host keeps", () => {
  const guest = 'C:\\Users\\tcuser\\Purdue University\\RecWell - Documents\\Team RecWell\\Budget.xlsx'
  const list = (path: string, method = 'work.office.filesList') => ({ id: '1', method, params: { source: { at: 'file', host: 'env_box', path } } }) as unknown as ClientRequest

  it("passes the listener's fence only in a Teams files verb, by the guest's own path: the pillar holds it to OneDrive's libraries there", () => {
    expect(guestPath('work.office.filesList', guest, 'linux')).toBe(true)
    for (const method of ['work.office.filesList', 'work.office.filesFetch', 'work.office.filesRead', 'work.office.filesOpen', 'work.office.filesCopy', 'work.office.filesThreads', 'work.office.live.address']) expect(() => fenceRequest(list(guest, method), ['/srv/work'])).not.toThrow()
  })

  it('stays fenced in every other Work method, with a slash in it, and on a Windows host, whose own paths look the same', () => {
    expect(() => fenceRequest(list(guest, 'work.office.switch'), ['/srv/work'])).toThrow(FenceError)
    expect(() => fenceRequest(list(guest, 'work.canvas.open'), ['/srv/work'])).toThrow(FenceError)
    expect(guestPath('work.office.filesList', 'C:\\Users/../../etc/passwd', 'linux')).toBe(false)
    expect(guestPath('work.office.filesList', '/etc/passwd', 'linux')).toBe(false)
    expect(guestPath('work.office.filesList', guest, 'win32')).toBe(false)
    expect(() => fenceRequest(list('/etc/passwd'), ['/srv/work'])).toThrow(FenceError)
  })
})

describe("a file another host of his holds, named by a remote key (F-files-refused)", () => {
  const mac = '/Users/l/Library/CloudStorage/OneDrive-purdue.edu-RecWell/Deck.pptx'
  // Host ids as environment.ts makes them (`env_` and 22 of base64url).
  const MAC = 'env_MacMacMacMacMacMacMacM'
  const BOX = 'env_BoxBoxBoxBoxBoxBoxBoxB'
  const at = (path: string, host?: string) => ({ at: 'file', ...(host === undefined ? {} : { host }), path })
  const ask = (method: string, params: Record<string, unknown>) => ({ id: '1', method, params }) as unknown as ClientRequest
  const ELSEWHERE: [string, (src: object) => Record<string, unknown>][] = [
    ['work.office.filesCopy', (source) => ({ sessionId: 's', source })],
    ['work.office.filesThreads', (source) => ({ workspaceId: 'w', source })],
    // The phone's Open in Word: the path is matched to that host's libraries, never opened here (office/live/handle.ts).
    ['work.office.live.address', (ref) => ({ workspaceId: 'w', ref })],
    ['work.files.threads', (ref) => ({ workspaceId: 'w', ref })],
    ['work.files.tabOpen', (page) => ({ workspaceId: 'w', page: { at: page, name: 'P' } })],
    ['work.files.tabSet', (page) => ({ workspaceId: 'w', tabId: 't', page: { at: page, name: 'P' } })],
    ['work.files.star', (ref) => ({ workspaceId: 'w', ref, name: 'P', on: true })],
    ['work.files.seen', (ref) => ({ workspaceId: 'w', ref, name: 'P' })],
    // A file of another host opens in a Files tab as the copy `filesCopy` makes (work/files/handle.ts `openCopy`): the path is never looked at here.
    ['work.files.open', (ref) => ({ workspaceId: 'w', ref })],
    // A listing of a desktop the window has no link to, sent there (work/files/across.ts).
    ['work.files.across', (ref) => ({ workspaceId: 'w', host: MAC, method: 'work.files.stat', params: { refs: [ref] } })],
    // A far file renamed there: the workspace's records of its copy follow; nothing here is read (files/copies.ts).
    ['work.files.copiesMoved', (ref) => ({ workspaceId: 'w', moves: [{ from: ref, to: ref }] })],
    // A delete of another host's file, sent to that host's own bin (work/files/across.ts `trashElsewhere`).
    ['work.files.trash', (ref) => ({ workspaceId: 'w', refs: [ref], op: 'o' })],
    // A rename, and a move inside that host, sent there (`changeElsewhere`).
    ['work.files.rename', (ref) => ({ workspaceId: 'w', ref, name: 'x', op: 'o' })],
    ['work.files.move', (ref) => ({ workspaceId: 'w', refs: [ref], to: ref, op: 'o' })],
    // The same through the window's road to a desktop it cannot reach.
    ['work.files.across', (ref) => ({ workspaceId: 'w', host: MAC, method: 'work.files.trash', params: { refs: [ref], op: 'o' } })],
    // A held copy between two computers (work/files/carry.ts): each end names the other's file or folder for the act's
    // digest alone, and opens only its own.
    ['work.files.carryRead', (ref) => ({ workspaceId: 'w', verb: 'copy', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, offset: 0, length: 1 })],
    ['work.files.carryPut', (ref) => ({ workspaceId: 'w', verb: 'copy', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, op: 'carry:1', name: 'x', offset: 0, data: '', size: 0 })],
    ['work.files.carryDrop', (ref) => ({ workspaceId: 'w', verb: 'copy', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, op: 'carry:1' })],
    ['work.files.carryDirs', (ref) => ({ workspaceId: 'w', verb: 'move', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, op: 'carry:1', folder: 'Rosters', dirs: [] })],
    ['work.files.carryPrune', (ref) => ({ workspaceId: 'w', verb: 'move', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, op: 'carry:1', dirs: [] })],
    ['work.files.carry', (ref) => ({ workspaceId: 'w', verb: 'move', refs: [ref], to: ref, op: 'carry:1', asked: true })],
    ['work.files.carryTake', (ref) => ({ workspaceId: 'w', verb: 'move', refs: [ref], to: ref, origin: { from: 'act', id: 'h', digest: 'd'.repeat(64) }, index: 0, op: 'carry:1' })]
  ]

  it("is that host's to fence in the verbs that send it there or keep it as words: this host's roots say nothing of it", () => {
    for (const [method, params] of ELSEWHERE) {
      expect(() => fenceRequest(ask(method, params(at(mac, MAC))), ['/srv/work'], [], [], BOX), method).not.toThrow()
      expect(() => fenceRequest(ask(method, params({ at: 'microsoft', host: MAC, app: 'powerpoint', name: 'Deck.pptx', ref: { kind: 'path', path: mac } })), ['/srv/work'], [], [], BOX), method).not.toThrow()
    }
    expect(elsewherePath('work.office.filesCopy', { path: mac, host: MAC }, BOX)).toBe(true)
  })

  it("keeps every path of this host fenced in those verbs: by this host's id, by no host, or with no id given for this host", () => {
    for (const [method, params] of ELSEWHERE) {
      expect(() => fenceRequest(ask(method, params(at('/etc/passwd', BOX))), ['/srv/work'], [], [], BOX), method).toThrow(FenceError)
      expect(() => fenceRequest(ask(method, params(at('/etc/passwd'))), ['/srv/work'], [], [], BOX), method).toThrow(FenceError)
      expect(() => fenceRequest(ask(method, params(at('/etc/passwd', MAC))), ['/srv/work']), method).toThrow(FenceError)
    }
    expect(elsewherePath('work.office.filesCopy', { path: mac, host: null }, BOX)).toBe(false)
    expect(elsewherePath('work.office.filesCopy', { path: mac, host: BOX }, BOX)).toBe(false)
    expect(elsewherePath('work.office.filesCopy', { path: mac, host: MAC }, undefined)).toBe(false)
    expect(elsewherePath('work.office.filesCopy', { path: mac, host: MAC }, '')).toBe(false)
    // a host is claimed only by a host's id: no other word, no case or spelling of this one, no `:` that would make a
    // mark's `<host>:<path>` key meet one of this host's
    for (const host of ['local', 'env_mac', `${BOX}:/srv`, BOX.toLowerCase().replace('env_', 'ENV_'), ` ${BOX}`, `${MAC}/`])
      expect(elsewherePath('work.files.star', { path: mac, host }, BOX), host).toBe(false)
  })

  it('is fenced by this host\'s roots in every verb that reads, opens or changes a file here, whatever host it claims', () => {
    const claimed = at('/etc/passwd', MAC)
    for (const [method, params] of [
      ['work.canvas.open', { sessionId: 's', kind: 'pdf', source: claimed, title: 'A' }],
      ['work.canvas.fetch', { sessionId: 's', source: claimed }],
      ['work.office.filesList', { source: claimed }],
      ['work.office.filesRead', { source: claimed, as: 'bytes' }],
      ['work.office.filesFetch', { source: claimed }],
      ['work.office.filesOpen', { source: claimed }],
      ['work.files.list', { workspaceId: 'w', at: claimed }],
      ['work.files.stat', { workspaceId: 'w', refs: [claimed] }],
      ['work.files.fetch', { workspaceId: 'w', ref: claimed }],
      ['work.files.copy', { workspaceId: 'w', refs: [claimed], to: at('/srv/work', BOX) }],
      ['work.files.copyTo', { workspaceId: 'w', refs: [claimed] }],
      // A move of another host's file into a folder of this host, and a write: still fenced by this host's roots.
      ['work.files.move', { workspaceId: 'w', refs: [claimed], to: at('/etc', BOX), op: 'o' }],
      ['work.files.write', { workspaceId: 'w', ref: claimed, text: 'x', version: 'v' }],
      ['work.files.purge', { workspaceId: 'w', refs: [claimed] }],
      ['work.office.filesCopyX', { sessionId: 's', source: claimed }],
      ['app.workCall', { sessionId: 's', token: 't', call: 1, tool: 'teams_open', args: { source: claimed } }]
    ] as [string, Record<string, unknown>][])
      expect(() => fenceRequest(ask(method, params), ['/srv/work'], [], [], BOX), method).toThrow(FenceError)
    expect(() => fenceRequest(ask('session.create', { provider: 'claude', model: 'm', about: { kind: 'selection', label: 'A', ref: claimed } }), ['/srv/work'], [], [], BOX)).toThrow(FenceError)
  })

  it("judges each path alone: another host's beside this host's outside the roots is refused whole", () => {
    const both = ask('work.office.filesCopy', { sessionId: 's', source: at(mac, MAC), extra: [at('/etc/passwd', BOX)] })
    expect(() => fenceRequest(both, ['/srv/work'], [], [], BOX)).toThrow(FenceError)
    // a host that is not a string names no host
    expect(() => fenceRequest(ask('work.office.filesCopy', { sessionId: 's', source: { at: 'file', host: [MAC], path: '/etc/passwd' } }), ['/srv/work'], [], [], BOX)).toThrow(FenceError)
  })
})

describe('a Microsoft form made in a folder another computer holds', () => {
  const MAC = 'env_MacMacMacMacMacMacMacM'
  const BOX = 'env_BoxBoxBoxBoxBoxBoxBoxB'
  const vm = 'C:\\Users\\tcuser\\Purdue University\\RecWell - Documents\\Forms'
  const mac = '/Users/l/Library/CloudStorage/OneDrive-purdue.edu-RecWell/Forms'
  const make = (folder: object, method = 'work.msforms.make') =>
    ({ id: '1', method, params: { workspaceId: 'w', folder, title: 'Sign-up' } }) as unknown as ClientRequest

  it("passes work.msforms.make with a folder in the Windows VM or of another host: the handler matches it to a library by its words, never opening it", () => {
    expect(() => fenceRequest(make({ at: 'file', host: BOX, path: vm }), ['/srv/work'], [], [], BOX)).not.toThrow()
    expect(() => fenceRequest(make({ at: 'file', host: MAC, path: mac }), ['/srv/work'], [], [], BOX)).not.toThrow()
  })

  it("keeps this host's own path outside the roots fenced, and every msforms verb not listed", () => {
    expect(() => fenceRequest(make({ at: 'file', host: BOX, path: '/etc' }), ['/srv/work'], [], [], BOX)).toThrow(FenceError)
    expect(() => fenceRequest(make({ at: 'file', path: '/etc' }), ['/srv/work'], [], [], BOX)).toThrow(FenceError)
    for (const folder of [{ at: 'file', host: BOX, path: vm }, { at: 'file', host: MAC, path: mac }])
      expect(() => fenceRequest(make(folder, 'work.msforms.survey'), ['/srv/work'], [], [], BOX)).toThrow(FenceError)
  })
})

describe('the fence on a Windows host', () => {
  it('takes a drive path, a relative one and ~', () => {
    for (const p of ['C:\\Users\\u\\work\\a.ts', 'c:/Users/u/work', 'work\\a.ts', '~\\work', '~']) expect(plainWindowsPath(p)).toBe(true)
  })

  it('refuses UNC shares, device paths, stream names, drive-relative paths and POSIX roots', () => {
    for (const p of ['\\\\host\\share\\x', '//host/share/x', '\\\\?\\C:\\x', '\\\\.\\PhysicalDrive0', 'C:\\work\\a.txt:hidden', 'C:\\work\\a.txt::$DATA', 'C:work', '\\work', '/srv/agents/work']) {
      expect(plainWindowsPath(p)).toBe(false)
      expect(insideRoots(p, ['/'], 'win32')).toBe(false)
    }
  })

  it('compares case-blind on win32 only', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-fence-case-')))
    mkdirSync(join(root, 'Work'))
    try {
      expect(insideRoots(join(root, 'Work', 'a'), [join(root, 'work')], 'linux')).toBe(false)
      // A POSIX path cannot pass the win32 rules here, so the folding is checked through a relative path under the cwd.
      expect(insideRoots('a', [process.cwd().toUpperCase()], 'win32')).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
