import { EventEmitter } from 'node:events'
import { availableParallelism } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WINDOW_PULSE, WINDOW_PULSE_ACK } from '../shared/windowWatch'
import { ASK_MS, PULSE_MS, RECORD_MS, RELOAD_TAKE_MS } from './windowWatch'

/** Electron as the rescue reads it: the handlers it registers are kept so a test can call them. */
const electron = vi.hoisted(() => ({
  focusedWindow: null as object | null,
  ipc: new Map<string, (...args: unknown[]) => void>(),
  power: new Map<string, () => void>(),
  appOn: new Map<string, (...args: unknown[]) => void>(),
  showMessageBox: vi.fn(),
  metrics: [] as unknown[]
}))
vi.mock('electron', () => ({
  app: { getAppMetrics: () => electron.metrics, on: (name: string, fn: (...args: unknown[]) => void) => void electron.appOn.set(name, fn) },
  BrowserWindow: { getFocusedWindow: () => electron.focusedWindow },
  dialog: { showMessageBox: electron.showMessageBox },
  ipcMain: { on: (name: string, fn: (...args: unknown[]) => void) => void electron.ipc.set(name, fn) },
  powerMonitor: { on: (name: string, fn: () => void) => void electron.power.set(name, fn) },
  webContents: { getAllWebContents: () => [] },
  WebContentsView: class {}
}))

type Rescue = typeof import('./windowRescue')

function view(bounds: { x: number; y: number; width: number; height: number }, visible = true) {
  const v = { shown: visible, getBounds: () => bounds, getVisible: () => v.shown, setVisible: (on: boolean) => void (v.shown = on) }
  return v
}

let nextId = 1
function fakeWindow(opts: { stack?: string | null; focused?: boolean } = {}) {
  const wc = Object.assign(new EventEmitter(), {
    id: nextId++,
    crashed: false,
    loading: false,
    send: vi.fn(),
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    forcefullyCrashRenderer: vi.fn(),
    executeJavaScript: vi.fn(async () => 'size=1000x800 modal=1 inert=2 pointer=none/auto top=div.role:dialog@0,0,1000x800'),
    isCrashed: () => wc.crashed,
    isDestroyed: () => false,
    isLoadingMainFrame: () => wc.loading,
    isDevToolsOpened: () => false,
    debugger: { isAttached: () => false },
    getOSProcessId: () => 4242,
    mainFrame: { collectJavaScriptCallStack: vi.fn(async () => opts.stack ?? undefined) }
  })
  const views: ReturnType<typeof view>[] = []
  const win = Object.assign(new EventEmitter(), {
    webContents: wc,
    views,
    focused: opts.focused ?? true,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => win.focused,
    isFullScreen: () => false,
    getContentBounds: () => ({ x: 40, y: 60, width: 1000, height: 800 }),
    contentView: { children: views }
  })
  return win
}
type FakeWindow = ReturnType<typeof fakeWindow>

let rescue: Rescue
let lines: { line: string; now: boolean }[]
const said = (): string[] => lines.map((l) => l.line)
const answer = (win: FakeWindow, words = 'front=tab-switch:m1@2s pending=batch.board running=63 visibility=visible'): void =>
  electron.ipc.get(WINDOW_PULSE_ACK)!({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, 1, words)
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  vi.resetModules()
  electron.ipc.clear()
  electron.power.clear()
  electron.appOn.clear()
  electron.showMessageBox.mockReset()
  electron.focusedWindow = null
  delete process.env.TEMP_CODE_RESCUE_ANSWER
  rescue = await import('./windowRescue')
  lines = []
  rescue.setWindowLog((line, opts) => lines.push({ line, now: opts?.now === true }))
})
afterEach(() => vi.useRealTimers())

describe('Reload Window', () => {
  it('writes what lay in and over the window, takes every native view off it and reloads the page', async () => {
    const win = fakeWindow()
    const over = view({ x: 0, y: 0, width: 1000, height: 800 })
    const parked = view({ x: 999, y: 799, width: 1280, height: 800 })
    win.views.push(over, parked)
    const took = vi.fn()
    rescue.onWindowLeaving(took)
    rescue.watchWindow(win as never, 'main')
    rescue.reloadWindow(win as never, { by: 'menu' })
    await settle()
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    expect(took).toHaveBeenCalledWith(win)
    // the view over the window is out of sight; a page parked with one pixel inside it stays as it was
    expect(over.shown).toBe(false)
    expect(parked.shown).toBe(true)
    expect(said()[0]).toMatch(/^window-reload by=menu slot=main window=front,shown content=1000x800 views=2\[0,0,1000x800:view:shown:100%;999,799,1280x800:view:shown:0%\] guests=0 page=none procs=- said=- page: size=1000x800 modal=1 inert=2 pointer=none\/auto top=div\.role:dialog@0,0,1000x800$/)
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    win.webContents.emit('did-navigate')
    vi.advanceTimersByTime(RELOAD_TAKE_MS * 3)
    win.webContents.emit('did-finish-load')
    expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
    expect(said()[1]).toMatch(/^window-reloaded slot=main by=menu how=reload ms=\d+$/)
  })

  it('skips the cache on Force Reload', async () => {
    const win = fakeWindow()
    rescue.watchWindow(win as never, 'main')
    rescue.reloadWindow(win as never, { by: 'menu', ignoreCache: true })
    await settle()
    expect(win.webContents.reloadIgnoringCache).toHaveBeenCalledTimes(1)
    expect(win.webContents.reload).not.toHaveBeenCalled()
  })

  it('ends the page’s process when the reload does not take, and loads the page in a new one', async () => {
    const win = fakeWindow()
    rescue.watchWindow(win as never, 'main')
    rescue.reloadWindow(win as never, { by: 'dialog' })
    await settle()
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    // the bound is the reload's own 3 s and the 400 ms the old page had to say what lay in it
    vi.advanceTimersByTime(RELOAD_TAKE_MS + 400 - 1)
    expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(win.webContents.forcefullyCrashRenderer).toHaveBeenCalledTimes(1)
    // its going is ours: no line of a page that died, no dialog, one more load
    win.webContents.crashed = true
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 })
    await vi.advanceTimersByTimeAsync(1)
    expect(win.webContents.reload).toHaveBeenCalledTimes(2)
    win.webContents.crashed = false
    win.webContents.emit('did-navigate')
    win.webContents.emit('did-finish-load')
    await settle()
    expect(said().filter((l) => !l.startsWith('window-reload '))).toEqual([expect.stringMatching(/^window-reload-forced slot=main by=dialog after=3400ms$/), expect.stringMatching(/^window-reloaded slot=main by=dialog how=ended ms=\d+$/)])
    expect(electron.showMessageBox).not.toHaveBeenCalled()
  })
})

describe('a page process that dies by itself', () => {
  it('is loaded again once, and the second time within a minute he is asked', async () => {
    electron.showMessageBox.mockResolvedValue({ response: 1 })
    const win = fakeWindow()
    rescue.watchWindow(win as never, 'main')
    win.webContents.crashed = true
    win.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 9 })
    await settle()
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    expect(said()[0]).toMatch(/^window-page-gone reason=oom code=9 slot=main /)
    expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20_000)
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 })
    await settle()
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
    expect(electron.showMessageBox.mock.calls[0]![1]).toMatchObject({ message: 'Docket’s window stopped again.', detail: 'Your threads are still running.', buttons: ['Reload Window', 'Not Now'], defaultId: 0, cancelId: 1 })
  })

  it('is left alone when its process ended cleanly', async () => {
    const win = fakeWindow()
    rescue.watchWindow(win as never, 'main')
    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    await settle()
    expect(win.webContents.reload).not.toHaveBeenCalled()
  })
})

describe('a page that stops answering', () => {
  /** Pulses from now until `ms` has passed, the page answering each when `answers`. */
  const pulses = async (win: FakeWindow, ms: number, answers: boolean): Promise<void> => {
    for (let t = 0; t < ms; t += PULSE_MS) {
      await vi.advanceTimersByTimeAsync(PULSE_MS)
      if (answers) answer(win)
    }
  }

  it('is sent a pulse, recorded with its stack once silent, and offered a reload in a dialog whose default reloads it', async () => {
    let press: (answer: { response: number }) => void = () => {}
    electron.showMessageBox.mockReturnValue(new Promise((resolve) => (press = resolve)))
    const win = fakeWindow({ stack: '    at spin (tempcode-app://renderer/assets/master-Ab.js:3:9)' })
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_PULSE, expect.any(Number))
    expect(lines).toEqual([])
    await pulses(win, RECORD_MS + PULSE_MS, false)
    expect(said()).toEqual([expect.stringMatching(/^window-hang slot=main window=front,shown content=1000x800 views=0\[\] guests=0 page=none procs=- silent=8000ms said=\[front=tab-switch:m1@2s pending=batch\.board running=63 visibility=visible\]@1\ds stack=spin\(master-Ab\.js:3:9\)$/)])
    await pulses(win, ASK_MS, false)
    expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
    expect(electron.showMessageBox.mock.calls[0]![0]).toBe(win)
    expect(electron.showMessageBox.mock.calls[0]![1]).toMatchObject({ message: 'Docket’s window stopped answering.', detail: 'Your threads are still running.', buttons: ['Reload Window', 'Wait'], defaultId: 0, cancelId: 1 })
    press({ response: 0 })
    await settle()
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    // a hung page is not asked what lies in it
    expect(win.webContents.executeJavaScript).not.toHaveBeenCalled()
    expect(said().find((l) => l.startsWith('window-reload '))).toMatch(/^window-reload by=dialog hung .* page: silent$/)
  })

  it('says the page’s CPU over the pulse before the record, as a share of one core, from the one read of that tick', async () => {
    // Electron counts CPU since the last read: the first read of a tick says the 4 s before it, a second says nothing.
    let lastRead = -Infinity
    const real = electron.metrics
    const cpu = (): number => {
      const since = Date.now() - lastRead
      lastRead = Date.now()
      // Electron's figure is a share of every core: a loop on one of them
      return since >= 1_000 ? 98 / availableParallelism() : 0
    }
    Object.defineProperty(electron, 'metrics', { configurable: true, get: () => [{ pid: 4242, type: 'Tab', cpu: { percentCPUUsage: cpu() }, memory: { workingSetSize: 512 * 1024 } }] })
    try {
      const win = fakeWindow({ stack: 'at spin (x.js:1:1)' })
      rescue.registerWindowRescue()
      rescue.watchWindow(win as never, 'main')
      await pulses(win, PULSE_MS * 2, true)
      await pulses(win, RECORD_MS + PULSE_MS, false)
      expect(said()[0]).toMatch(/^window-hang .* page=cpu:98%,mem:512MB /)
    } finally {
      Object.defineProperty(electron, 'metrics', { configurable: true, writable: true, value: real })
    }
  })

  it('takes the dialog down by itself when the page answers again', async () => {
    electron.showMessageBox.mockReturnValue(new Promise(() => {}))
    const win = fakeWindow()
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    await pulses(win, ASK_MS + PULSE_MS * 2, false)
    const signal = electron.showMessageBox.mock.calls[0]![1].signal as AbortSignal
    expect(signal.aborted).toBe(false)
    answer(win)
    expect(signal.aborted).toBe(true)
    expect(said().at(-1)).toBe('window-back slot=main')
    expect(win.webContents.reload).not.toHaveBeenCalled()
  })

  it('waits when he says Wait, and says a page that never ran script has no stack', async () => {
    electron.showMessageBox.mockResolvedValue({ response: 1 })
    const win = fakeWindow()
    win.webContents.mainFrame.collectJavaScriptCallStack.mockReturnValue(new Promise(() => {}))
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    await pulses(win, ASK_MS + PULSE_MS * 2, false)
    expect(said()).toEqual([expect.stringMatching(/^window-hang .* stack=none-in-2s$/), expect.stringMatching(/^window-ask slot=main silent=\d+ms$/), 'window-wait slot=main'])
    expect(win.webContents.reload).not.toHaveBeenCalled()
  })

  it('is not asked about while its window is behind another, only recorded', async () => {
    const win = fakeWindow({ focused: false })
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    await pulses(win, 60_000, false)
    expect(said().filter((l) => l.startsWith('window-hang'))).toHaveLength(1)
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    // it comes to the front: asked at once
    electron.showMessageBox.mockReturnValue(new Promise(() => {}))
    win.focused = true
    win.emit('focus')
    await settle()
    expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('is asked about when a window its page draws is the one in front: a server’s terminal hangs with it', async () => {
    electron.showMessageBox.mockReturnValue(new Promise(() => {}))
    const win = fakeWindow({ focused: false })
    const terminal = {}
    const { drawnBy } = await import('./serverWindow')
    drawnBy(terminal, win as object)
    electron.focusedWindow = terminal
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    await pulses(win, ASK_MS + PULSE_MS * 2, false)
    expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
    expect(electron.showMessageBox.mock.calls[0]![0]).toBe(win)
  })

  it('counts nothing through a sleep and the grace after the wake', async () => {
    const win = fakeWindow()
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    await pulses(win, PULSE_MS * 2, true)
    electron.power.get('suspend')!()
    await pulses(win, 40_000, false)
    electron.power.get('resume')!()
    await pulses(win, 28_000, false)
    expect(lines).toEqual([])
    expect(electron.showMessageBox).not.toHaveBeenCalled()
  })

  it('ignores an answer from a frame inside the page', async () => {
    const win = fakeWindow()
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    electron.ipc.get(WINDOW_PULSE_ACK)!({ sender: win.webContents, senderFrame: {} }, 1, 'x')
    // never armed: silence says nothing
    await pulses(win, 60_000, false)
    expect(lines).toEqual([])
  })
})

describe('a window that answers and takes no press', () => {
  it('is said once when a shown native view covers nearly all of it', async () => {
    const win = fakeWindow()
    rescue.registerWindowRescue()
    rescue.watchWindow(win as never, 'main')
    win.views.push(view({ x: 0, y: 0, width: 1000, height: 780 }))
    await vi.advanceTimersByTimeAsync(PULSE_MS * 3)
    expect(said()).toEqual([expect.stringMatching(/^window-covered slot=main .* views=1\[0,0,1000x780:view:shown:98%\]/)])
  })

  it('asks the old page what lay in it before the reload starts, and waits 400 ms at most for a page that does not say', async () => {
    const win = fakeWindow()
    win.webContents.executeJavaScript.mockReturnValue(new Promise(() => {}) as never)
    rescue.watchWindow(win as never, 'main')
    rescue.reloadWindow(win as never, { by: 'menu' })
    await settle()
    expect(win.webContents.reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
    expect(said()[0]).toMatch(/^window-reload by=menu .* page: silent$/)
  })

  it('has what lay in and over it written, before the call returns, when he quits', async () => {
    const win = fakeWindow()
    win.views.push(view({ x: 0, y: 0, width: 1000, height: 800 }))
    rescue.watchWindow(win as never, 'main')
    rescue.noteOwnerQuit()
    expect(lines).toEqual([{ line: expect.stringMatching(/^window-quit slot=main window=front,shown content=1000x800 views=1\[0,0,1000x800:view:shown:100%\] guests=0 page=none procs=- said=-$/), now: true }])
    await settle()
    expect(lines[1]).toEqual({ line: expect.stringMatching(/^window-quit slot=main page: size=1000x800 modal=1 inert=2 /), now: true })
  })
})

describe('a process that goes', () => {
  it('is written by its kind and reason, and a clean exit is not', () => {
    rescue.registerWindowRescue()
    electron.appOn.get('child-process-gone')!({}, { type: 'GPU', reason: 'crashed', exitCode: 11 })
    electron.appOn.get('child-process-gone')!({}, { type: 'Utility', reason: 'clean-exit', exitCode: 0, name: 'Network Service' })
    expect(said()).toEqual(['process-gone type=GPU reason=crashed code=11'])
  })
})

describe('lines before the log is there', () => {
  it('are held with their time and written first when it is', async () => {
    vi.resetModules()
    const fresh = await import('./windowRescue')
    const win = fakeWindow()
    fresh.watchWindow(win as never, 'main')
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 })
    const got: string[] = []
    fresh.setWindowLog((line) => got.push(line))
    expect(got[0]).toMatch(/^window-page-gone reason=crashed code=5 slot=main .* at=\d{4}-/)
  })
})
