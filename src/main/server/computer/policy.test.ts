import { describe, expect, it } from 'vitest'
import type { AppInfo, ComputerAction, ComputerError } from '@shared/computer/protocol'
import { ElementBook } from './elements'
import {
  LAUNCH_REGISTER_MS,
  REFUSED_LAUNCH_BUNDLES,
  TEMPCODE_BUNDLE_ID,
  TargetResolver,
  passwordTarget,
  refusedLaunch,
  refusedLaunchList,
  refusedOpenItem,
  refusedTarget,
  refusedVmKey,
  vmLaunchFile,
  VM_REFUSED_LAUNCH_EXES,
  type AppsSource
} from './policy'
import { checkComputerCall } from './run'

const app = (name: string, pid: number, bundleId: string | null = `com.example.${name.toLowerCase().replace(/ /g, '')}`): AppInfo => ({
  name,
  pid,
  bundleId,
  active: false,
  hidden: false
})

class NotFound extends Error {
  constructor(readonly data: ComputerError) {
    super(data.message)
  }
}

/** A Mac with these apps running and these installed; launch adds one, showing in the list after `registerAfter` lists. */
function mac(running: AppInfo[], installed: AppInfo[] = [], registerAfter = 0) {
  const live = [...running]
  const log: string[] = []
  let pending: { app: AppInfo; lists: number } | null = null
  const src: AppsSource = {
    list: async () => {
      log.push('list')
      if (pending && pending.lists-- <= 0) {
        live.push(pending.app)
        pending = null
      }
      return [...live]
    },
    launch: async (q) => {
      log.push(`launch ${q}`)
      const hit = [...live, ...installed].find((a) => a.name.toLowerCase() === q.toLowerCase() || a.bundleId?.toLowerCase() === q.toLowerCase())
      if (!hit) throw new NotFound({ kind: 'app_not_found', message: 'no such app', candidates: installed.map((a) => a.name) })
      if (!live.includes(hit)) pending = { app: hit, lists: registerAfter }
      return { pid: hit.pid, launched: !live.includes(hit) }
    },
    sleep: async () => undefined
  }
  return { src, log, live }
}
const dataOf = (e: unknown): ComputerError | null => (e instanceof NotFound ? e.data : null)

describe('resolveTarget', () => {
  it('takes a running app by bundle id, then by name, from one cached list', async () => {
    const r = new TargetResolver()
    const m = mac([app('Mail', 10, 'com.apple.mail'), app('TextEdit', 11, 'com.apple.TextEdit')])
    expect(await r.resolve('com.apple.TextEdit', m.src, dataOf)).toEqual({ app: { pid: 11, bundleId: 'com.apple.TextEdit', name: 'TextEdit' } })
    expect(await r.resolve('mail', m.src, dataOf)).toEqual({ app: { pid: 10, bundleId: 'com.apple.mail', name: 'Mail' } })
    expect(m.log).toEqual(['list'])
    r.invalidate()
    await r.resolve('Mail', m.src, dataOf)
    expect(m.log).toEqual(['list', 'list'])
  })

  it('launches an installed app and pins the pid it answered from a fresh list', async () => {
    const r = new TargetResolver()
    const m = mac([], [app('Preview', 30, 'com.apple.Preview')], 2)
    expect(await r.resolve('Preview', m.src, dataOf)).toEqual({ app: { pid: 30, bundleId: 'com.apple.Preview', name: 'Preview' } })
    expect(m.log).toEqual(['list', 'launch Preview', 'list', 'list', 'list'])
  })

  it('launches Preview, not the running Preview Beta a prefix would have taken', async () => {
    const r = new TargetResolver()
    const m = mac([app('Preview Beta', 40)], [app('Preview', 30, 'com.apple.Preview')])
    expect(await r.resolve('Preview', m.src, dataOf)).toEqual({ app: { pid: 30, bundleId: 'com.apple.Preview', name: 'Preview' } })
  })

  it('takes a unique prefix only after launch found nothing', async () => {
    const r = new TargetResolver()
    const m = mac([app('Xcode', 50), app('Mail', 10)])
    expect(await r.resolve('Xco', m.src, dataOf)).toEqual({ app: { pid: 50, bundleId: 'com.example.xcode', name: 'Xcode' } })
    expect(m.log).toEqual(['list', 'launch Xco'])
  })

  it('an ambiguous prefix answers app_not_found with its candidates, and nothing more is sent', async () => {
    const r = new TargetResolver()
    const m = mac([app('Xcode', 50), app('Xcode-beta', 51)])
    expect(await r.resolve('Xcod', m.src, dataOf)).toEqual({ line: 'no app matches "Xcod"; close names: Xcode, Xcode-beta (computer_apps lists them all)' })
  })

  it('refuses a launched pid that never shows in the list', async () => {
    const r = new TargetResolver()
    const m = mac([], [app('Ghost', 60)], 1_000)
    const out = await r.resolve('Ghost', m.src, dataOf)
    expect(out).toEqual({ line: "couldn't check which app this is, so nothing was sent; try the call again" })
    expect(m.log.filter((l) => l === 'list').length).toBe(LAUNCH_REGISTER_MS / 100 + 2)
  })

  it('passes on an error that is not app_not_found', async () => {
    const r = new TargetResolver()
    const src: AppsSource = { list: async () => [], launch: async () => Promise.reject(new Error('down')), sleep: async () => undefined }
    await expect(r.resolve('X', src, dataOf)).rejects.toThrow('down')
  })
})

describe('refusedTarget', () => {
  it('refuses every key and click post while Capture aims or its sheet shows, whatever app is in front', async () => {
    const { setAimLive } = await import('./aimLive')
    const textEdit = { pid: 8, bundleId: 'com.apple.TextEdit' }
    expect(refusedTarget(textEdit, 'act', 7)).toBeNull()
    setAimLive(true)
    try {
      expect(refusedTarget(textEdit, 'act', 7)).toBe("Docket's own window is off limits to computer use")
      // a read sends nothing: it stays allowed
      expect(refusedTarget(textEdit, 'read', 7)).toBeNull()
    } finally {
      setAimLive(false)
    }
    expect(refusedTarget(textEdit, 'act', 7)).toBeNull()
    expect(refusedTarget(textEdit, 'act', 7, false, true)).toBe("Docket's own window is off limits to computer use")
  })

  it('refuses reads and acts on TempCode itself, by pid and by the installed bundle id', () => {
    expect(refusedTarget({ pid: 7, bundleId: 'com.github.Electron' }, 'read', 7)).toBe("Docket's own window is off limits to computer use")
    expect(refusedTarget({ pid: 8, bundleId: TEMPCODE_BUNDLE_ID }, 'read', 7)).toBe("Docket's own window is off limits to computer use")
    expect(refusedTarget({ pid: 8, bundleId: 'com.github.Electron' }, 'act', 7)).toBeNull()
  })

  it("refuses acts, not reads, on the system's password and Touch ID prompts", () => {
    for (const bundleId of ['com.apple.SecurityAgent', 'com.apple.LocalAuthentication.UIAgent']) {
      expect(refusedTarget({ pid: 9, bundleId }, 'act', 7)).toBe("macOS's password and Touch ID prompts are the person's to answer")
      expect(refusedTarget({ pid: 9, bundleId }, 'read', 7)).toBeNull()
    }
  })

  it("refuses acts, not reads, on Windows' password and consent prompts, and TempCode's exe (§29.2)", () => {
    for (const bundleId of ['consent.exe', 'CredentialUIBroker.exe', 'logonui.exe']) {
      expect(refusedTarget({ pid: 9, bundleId }, 'act', 7)).toBe("Windows' password and consent prompts are the person's to answer")
      expect(refusedTarget({ pid: 9, bundleId }, 'read', 7)).toBeNull()
      expect(refusedLaunch(bundleId)).toBe("Windows' password and consent prompts are the person's to answer")
    }
    // the exe by either name: an install from before the rename keeps TempCode.exe
    for (const exe of ['docket.exe', 'tempcode.exe']) expect(refusedTarget({ pid: 8, bundleId: exe }, 'read', 7)).toBe("Docket's own window is off limits to computer use")
    for (const exe of ['Docket.exe', 'TempCode.exe']) expect(refusedLaunch(exe)).toBe("Docket's own window is off limits to computer use")
    // named by a path or without .exe, the file's own name decides
    expect(refusedLaunch('C:\\Windows\\System32\\consent.exe')).toBe("Windows' password and consent prompts are the person's to answer")
    expect(refusedLaunch('C:/Users/me/AppData/Local/Programs/TempCode/TempCode.exe')).toBe("Docket's own window is off limits to computer use")
    expect(refusedLaunch('C:/Users/me/AppData/Local/Programs/TempCode/Docket.exe')).toBe("Docket's own window is off limits to computer use")
    expect(refusedLaunch('C:\\Users\\me\\AppData\\Local\\Programs\\Docket\\Docket.exe')).toBe("Docket's own window is off limits to computer use")
    expect(refusedLaunch('consent')).toBe("Windows' password and consent prompts are the person's to answer")
    expect(refusedLaunch('C:\\Windows\\notepad.exe')).toBeNull()
    expect(refusedOpenItem('C:\\Users\\me\\Total.txt')).toBeNull()
    expect(refusedOpenItem('C:/Users/me/Total.txt')).toBeNull()
  })

  it("sends the Mac's refused bundles to the Mac's service and a PC's exes to the Windows service", () => {
    expect(refusedLaunchList('darwin')).toEqual([...REFUSED_LAUNCH_BUNDLES])
    expect(refusedLaunchList('win32')).toEqual(['docket.exe', 'tempcode.exe', 'consent.exe', 'credentialuibroker.exe', 'logonui.exe'])
  })

  it("refuses a Work thread a screen of another computer or a phone, which may show TempCode with his approve key (the hold's ninth review)", () => {
    const mirror = /^a Work thread may not use a screen of another computer or a phone/
    for (const bundleId of ['com.apple.ScreenContinuity', 'com.apple.iphonesimulator', 'com.apple.ScreenSharing', 'mstsc.exe', 'Windows365.exe']) {
      expect(refusedTarget({ pid: 9, bundleId }, 'read', 7, true), bundleId).toMatch(mirror)
      expect(refusedTarget({ pid: 9, bundleId }, 'act', 7, true), bundleId).toMatch(mirror)
      expect(refusedTarget({ pid: 9, bundleId }, 'act', 7), bundleId).toBeNull()
      expect(refusedLaunch(bundleId, false, true), bundleId).toMatch(mirror)
    }
    for (const name of ['iPhone Mirroring', 'Simulator', 'Screen Sharing', 'C:\\Windows\\System32\\mstsc.exe', 'mstsc'])
      expect(refusedLaunch(name, false, true), name).toMatch(mirror)
    // other makers' viewers, by a word of their id, exe or name (the hold's tenth review)
    for (const bundleId of ['com.teamviewer.TeamViewer', 'com.philandro.anydesk', 'com.p5sys.jump.mac.viewer', 'com.apple.RemoteDesktop', 'tv.parsec.www', 'teamviewer.exe', 'anydesk.exe', 'rustdesk.exe'])
      expect(refusedTarget({ pid: 9, bundleId }, 'act', 7, true), bundleId).toMatch(mirror)
    expect(refusedTarget({ pid: 9, bundleId: 'com.google.Chrome.app.inomeogfingihgjfjlpeplalcfajhgai', name: 'Chrome Remote Desktop' }, 'act', 7, true)).toMatch(mirror)
    expect(refusedLaunch('TeamViewer', false, true)).toMatch(mirror)
    expect(refusedTarget({ pid: 9, bundleId: 'com.apple.TextEdit', name: 'TextEdit' }, 'act', 7, true)).toBeNull()
    expect(refusedLaunch('Simulator')).toBeNull()
    expect(refusedLaunchList('darwin', false, true)).toContain('com.apple.ScreenContinuity')
    expect(refusedLaunchList('win32', false, true)).toContain('mstsc.exe')
    expect(refusedLaunchList('darwin')).not.toContain('com.apple.ScreenContinuity')
  })

  it('refuses computer_apps { launch } of a refused app', () => {
    expect(refusedLaunch('TempCode')).toMatch(/^Docket's own window/)
    expect(refusedLaunch('Docket')).toMatch(/^Docket's own window/)
    expect(refusedLaunch(TEMPCODE_BUNDLE_ID)).toMatch(/^Docket's own window/)
    expect(refusedLaunch('com.apple.securityagent')).toMatch(/^macOS's password/)
    expect(refusedLaunch('TextEdit')).toBeNull()
  })
})

const read = (text: string): ElementBook => {
  const book = new ElementBook()
  book.apply(text, 'full')
  return book
}
const LOGIN = 'app "Safari" · window "Sign in" · 800×600 · focused [3]\n[1] window "Sign in"\n  [2] input "Email"\n  [3] password "Password" focused\n  [4] button "Sign in"'
const NO_FOCUS = LOGIN.replace(' · focused [3]', '').replace(' focused', '')
const PLAIN = 'app "Safari" · window "Search" · 800×600\n[1] window "Search"\n  [2] input "Search"'

describe('passwordTarget', () => {
  const type = (element?: number): ComputerAction => ({ action: 'type', text: 'x', ...(element ? { element } : {}) }) as ComputerAction

  it('asks for a step into a password element, named or focused', () => {
    expect(passwordTarget([type(3)], read(LOGIN))).toEqual({ kind: 'password', what: '' })
    expect(passwordTarget([type()], read(LOGIN))).toEqual({ kind: 'password', what: '' })
    expect(passwordTarget([{ action: 'set_value', element: 3, value: 'x' } as ComputerAction], read(LOGIN))).not.toBeNull()
    expect(passwordTarget([type(2)], read(LOGIN))).toBeNull()
  })

  it('with no focused element, asks when the window shows a password field and not otherwise', () => {
    expect(passwordTarget([type()], read(NO_FOCUS))).not.toBeNull()
    expect(passwordTarget([type()], read(PLAIN))).toBeNull()
    expect(passwordTarget([{ action: 'left_click', element: 3 } as ComputerAction], read(LOGIN))).toBeNull()
    expect(passwordTarget([type()], undefined)).toBeNull()
  })
})

describe('text with no target (§27.7)', () => {
  it('is the service’s to judge: a batch of a click or a shortcut, then text, is no longer refused', () => {
    for (const first of [{ action: 'left_click', element: 2 }, { action: 'key', text: 'super+n' }]) {
      const checked = checkComputerCall('computer_batch', { app: 'TextEdit', actions: [first, { action: 'type', text: 'x' }] })
      expect(checked.ok).toBe(true)
    }
    expect(checkComputerCall('computer_batch', { app: 'TextEdit', actions: [{ action: 'left_click', element: 2 }, { action: 'paste', text: 'x' }] }).ok).toBe(true)
  })

  it('a step that names its target by named never asks: the service refuses a password field by name (§27.7a)', () => {
    expect(passwordTarget([{ action: 'type', text: 'x', named: 'Password' } as ComputerAction], read(LOGIN))).toBeNull()
  })

  it('blind text after another input step of the call goes to the live focus, which the service judges: no card off the read', () => {
    const click = { action: 'left_click', element: 2 } as ComputerAction
    const type = { action: 'type', text: 'bob' } as ComputerAction
    expect(passwordTarget([click, type], read(LOGIN))).toBeNull()
    expect(passwordTarget([click, { action: 'paste', text: 'bob' } as ComputerAction], read(NO_FOCUS))).toBeNull()
    // first in the call, or after steps that send no input, it still goes to the read's focus
    expect(passwordTarget([type], read(LOGIN))).not.toBeNull()
    expect(passwordTarget([{ action: 'screenshot' } as ComputerAction, type], read(LOGIN))).not.toBeNull()
    // text that names its element is checked wherever it comes
    expect(passwordTarget([click, { ...type, element: 3 }], read(LOGIN))).not.toBeNull()
  })

  it('a key or hold_key with no super or ctrl writes, and asks for a password field; a shortcut does not', () => {
    const key = (text: string, element?: number): ComputerAction => ({ action: 'key', text, ...(element ? { element } : {}) }) as ComputerAction
    expect(passwordTarget([key('a')], read(LOGIN))).toEqual({ kind: 'password', what: '' })
    expect(passwordTarget([key('shift+a', 2)], read(PLAIN.replace('input "Search"', 'password "Password"')))).not.toBeNull()
    expect(passwordTarget([{ action: 'hold_key', text: 'a', duration: 1, element: 3 } as ComputerAction], read(LOGIN))).not.toBeNull()
    expect(passwordTarget([key('super+a')], read(LOGIN))).toBeNull()
    expect(passwordTarget([key('ctrl+v', 3)], read(LOGIN))).toBeNull()
    expect(passwordTarget([key('a', 2)], read(LOGIN))).toBeNull()
  })

  it('a password field a secure refusal named, which no read listed, asks when the step comes back with its element', () => {
    const book = read(PLAIN)
    expect(passwordTarget([{ action: 'type', text: 'x', element: 12 } as ComputerAction], book)).toBeNull()
    book.learn({ index: 12, line: 'password "Password"' })
    expect(passwordTarget([{ action: 'type', text: 'x', element: 12 } as ComputerAction], book)).toEqual({ kind: 'password', what: '' })
    // a later full read that leaves it out drops it again, as it drops every element it does not list
    book.apply(PLAIN, 'full')
    expect(book.has(12)).toBe(false)
  })
})

describe('the front guard at the resolver (§23)', () => {
  it("keeps a launch's front report beside the app when it came forward, and drops one that did not", async () => {
    const front = { raised: true, restored: 'restored' as const, ms: 140 }
    const withFront = (raised: boolean): AppsSource => ({
      list: async () => [app('Preview', 30, 'com.apple.Preview')],
      launch: async () => ({ pid: 30, launched: true, front: raised ? front : { raised: false } }),
      sleep: async () => undefined
    })
    const pinned = { pid: 30, bundleId: 'com.apple.Preview', name: 'Preview' }
    expect(await new TargetResolver().resolve('Prev', withFront(true), dataOf)).toEqual({ app: pinned, front })
    expect(await new TargetResolver().resolve('Prev', withFront(false), dataOf)).toEqual({ app: pinned })
  })

  it('names the app in front from the cached list, or nothing when none is cached', async () => {
    const r = new TargetResolver()
    expect(r.activeName()).toBeNull()
    await r.resolve('Mail', { list: async () => [app('Mail', 10), { ...app('Safari', 12), active: true }], launch: async () => ({ pid: 0, launched: false }), sleep: async () => undefined }, dataOf)
    expect(r.activeName()).toBe('Safari')
    r.invalidate()
    expect(r.activeName()).toBeNull()
  })

  it('sends TempCode and the prompts as the bundles no launch may touch', () => {
    expect(REFUSED_LAUNCH_BUNDLES).toEqual([TEMPCODE_BUNDLE_ID, 'com.apple.SecurityAgent', 'com.apple.LocalAuthentication.UIAgent'])
  })

  it('opens web pages, file URLs and absolute paths, and refuses every other scheme before the card', () => {
    for (const ok of ['https://example.com', 'http://localhost:5173/a', 'file:///tmp/a.txt', '/Users/me/report.pdf', '/tmp/folder/'])
      expect(refusedOpenItem(ok), ok).toBeNull()
    for (const bad of ['ftp://x.test/a', 'javascript:alert(1)', 'mailto:a@b.c', 'ssh://box', 'report.pdf', '~/a.txt'])
      expect(refusedOpenItem(bad), bad).toBe('only http, https and file items open; give a web page, a file or a folder')
  })
})

describe('the Windows VM: no command line', () => {
  it('refuses a console, a shell or a script host by its file, its path or the name a person gives it, in the VM alone', () => {
    for (const q of ['cmd.exe', 'cmd', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'pwsh', 'wt.exe', 'mshta', 'wscript.exe', 'regedit', 'rundll32.exe', 'msiexec', 'taskschd.msc', 'Command Prompt', 'Windows Terminal', 'PowerShell']) {
      expect(refusedLaunch(q, true), q).toMatch(/no command line/)
    }
    // his own PC and the Mac keep their own lists: a code thread may open a terminal there
    expect(refusedLaunch('cmd.exe')).toBeNull()
    expect(refusedLaunch('Terminal')).toBeNull()
    // the prompts and TempCode stay refused in the VM too
    expect(refusedLaunch('consent.exe', true)).toMatch(/consent prompts|launched by its name alone/)
    expect(refusedLaunch('Notepad', true)).toBeNull()
  })

  it('launches only the apps Work needs, by a bare name: never a path, a link, a file or a name off the list', () => {
    for (const q of ['Notepad', 'Microsoft Edge', 'msedge.exe', 'Excel', 'File Explorer', 'Adobe Acrobat']) expect(refusedLaunch(q, true), q).toBeNull()
    for (const q of [
      'C:\\Users\\tcuser\\Documents\\x.bat',
      'x.vbs',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\POWERS~1.EXE',
      'search-ms:query=x',
      'ms-settings:',
      'MSBuild.exe',
      'installutil',
      'ftp',
      'hh.exe',
      'msconfig',
      'Notepad.',
      'Notepad ',
      '"notepad"'
    ]) {
      expect(refusedLaunch(q, true), q).toMatch(/launched by its name alone|no command line/)
    }
    // outside the VM a launch is as it was
    expect(refusedLaunch('MSBuild.exe')).toBeNull()
  })

  it("keeps the Windows key his in the VM: Win+R, Win+X and any chord with it are refused", () => {
    const k = (text: string) => [{ action: 'key', text } as unknown as ComputerAction]
    expect(refusedVmKey(k('super+r'))).toMatch(/Windows key/)
    expect(refusedVmKey(k('super+x'))).toMatch(/Windows key/)
    expect(refusedVmKey(k('super'))).toMatch(/Windows key/)
    expect(refusedVmKey([{ action: 'hold_key', text: 'super', duration: 1 } as unknown as ComputerAction])).toMatch(/Windows key/)
    expect(refusedVmKey(k('ctrl+escape'))).toMatch(/Windows key/)
    expect(refusedVmKey(k('ctrl+s'))).toBeNull()
    expect(refusedVmKey([{ action: 'type', text: 'super' } as unknown as ComputerAction])).toBeNull()
  })

  it("names the VM's list to the service, Windows' own with it, whatever the box's platform", () => {
    const list = refusedLaunchList('linux', true)
    expect(list).toEqual(expect.arrayContaining(['consent.exe', 'tempcode.exe', ...VM_REFUSED_LAUNCH_EXES]))
    expect(list).not.toContain(TEMPCODE_BUNDLE_ID)
    expect(refusedLaunchList('linux')).toContain(TEMPCODE_BUNDLE_ID)
  })

  it('refuses to open a file Windows runs, by a path or a web address, and opens a document', () => {
    for (const item of ['C:\\Users\\tcuser\\Downloads\\x.bat', 'https://example.test/x.hta', 'file:///C:/Users/tcuser/a.ps1', 'C:\\Users\\tcuser\\Desktop\\App.lnk', 'https://example.test/setup.msi?v=1']) {
      expect(refusedOpenItem(item, true), item).toMatch(/is a program/)
    }
    // however it is written: a trailing dot or space Windows drops, a stream, an 8.3 name, an escaped extension
    for (const item of ['C:\\Users\\tcuser\\Documents\\x.bat.', 'C:\\Users\\tcuser\\Documents\\x.bat ', 'C:\\Users\\tcuser\\x.bat::$DATA', 'C:\\Users\\tcuser\\LONGNA~1.BAT', 'file:///C:/Users/tcuser/x.b%61t']) {
      expect(refusedOpenItem(item, true), item).toMatch(/is a program/)
    }
    expect(refusedOpenItem('C:\\Users\\tcuser\\Documents\\report.pdf', true)).toBeNull()
    expect(refusedOpenItem('https://example.test/form', true)).toBeNull()
    // outside the VM the rule is as it was
    expect(refusedOpenItem('C:\\Users\\tcuser\\Downloads\\x.bat')).toBeNull()
  })
})

describe("the VM's app names", () => {
  it('reach the service as their files, which ShellExecute knows', () => {
    expect(vmLaunchFile('Microsoft Edge')).toBe('msedge.exe')
    expect(vmLaunchFile('edge')).toBe('msedge.exe')
    expect(vmLaunchFile(' File Explorer ')).toBe('explorer.exe')
    expect(vmLaunchFile('msedge.exe')).toBe('msedge.exe')
  })
})
