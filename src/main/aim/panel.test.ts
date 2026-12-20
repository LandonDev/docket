import { describe, expect, it, vi } from 'vitest'

const calls: string[] = []
vi.mock('electron', () => {
  class BrowserWindow {
    visible = false
    bounds = { x: 0, y: 0, width: 344, height: 112 }
    webContents = {
      send: (channel: string, value?: unknown) => void calls.push(channel === 'aim:room' ? `room:${value}` : `send:${channel}`),
      once: (event: string, fn: () => void) => event === 'did-finish-load' && fn(),
      setWindowOpenHandler: (fn: () => { action: string }) => void calls.push(`open:${fn().action}`),
      on: (event: string, fn: (e: { preventDefault(): void }) => void) => {
        if (event === 'will-navigate') fn({ preventDefault: () => void calls.push('navigate:refused') })
      }
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces(on: boolean, options: object) {
      calls.push(`spaces:${on}:${JSON.stringify(options)}`)
    }
    on() {}
    loadURL() {
      return Promise.resolve()
    }
    isDestroyed() {
      return false
    }
    isVisible() {
      return this.visible
    }
    getBounds() {
      return this.bounds
    }
    setBounds(b: typeof this.bounds) {
      this.bounds = b
    }
    show() {
      calls.push('show')
      this.visible = true
    }
    showInactive() {
      calls.push('showInactive')
      this.visible = true
    }
    focus() {
      calls.push('focus')
    }
    hide() {
      this.visible = false
    }
  }
  const display = { workArea: { x: 0, y: 25, width: 1440, height: 875 } }
  return { BrowserWindow, screen: { getDisplayMatching: () => display, getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ x: 0, y: 0 }) } }
})
vi.mock('../capture', () => ({ CAPTURE_BACKING: { dark: '#1e1f21', light: '#ffffff' } }))

import { SHEET_WIDTH } from '@shared/aim'
import { AIM_BACKING, AimPanel, SHEET_MAX_HEIGHT, SHEET_MIN_HEIGHT, aimWindowOptions, clampSheetHeight } from './panel'

describe("the marks sheet's window", () => {
  it('is a hidden panel that takes the keyboard without bringing the app forward', () => {
    const options = aimWindowOptions(true, '/preload/aim.js', 'darwin')
    expect(options).toMatchObject({ show: false, frame: false, type: 'panel', alwaysOnTop: true, skipTaskbar: true, resizable: false, fullscreenable: false, width: SHEET_WIDTH })
    expect(options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, preload: '/preload/aim.js' })
  })

  it('is a plain floating window where there are no panels', () => {
    expect(aimWindowOptions(true, '/p', 'linux').type).toBeUndefined()
  })

  it("wears the popover's fill of each theme, so nothing flashes before the page paints", () => {
    expect(AIM_BACKING).toEqual({ dark: '#1e1f21', light: '#ffffff' })
    expect(aimWindowOptions(true, '/p').backgroundColor).toBe(AIM_BACKING.dark)
    expect(aimWindowOptions(false, '/p').backgroundColor).toBe(AIM_BACKING.light)
  })

  it('keeps its height between one row and what fits a display', () => {
    expect(clampSheetHeight(10)).toBe(SHEET_MIN_HEIGHT)
    expect(clampSheetHeight(9_000)).toBe(SHEET_MAX_HEIGHT)
    expect(clampSheetHeight(Number.NaN)).toBe(SHEET_MIN_HEIGHT)
    expect(clampSheetHeight(201.4)).toBe(201)
  })

  it('shows without activating the app, then takes the keyboard, and tells the engine its frame', async () => {
    const frames: unknown[] = []
    const panel = new AimPanel({ url: () => 'about:blank', preload: '/p', dark: () => true, frame: (f) => void frames.push(f) })
    calls.length = 0
    panel.show([{ x: 200, y: 300, w: 120, h: 32 }])
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).not.toContain('show')
    expect(calls.filter((c) => /^(send|show|focus)/.test(c))).toEqual(['send:aim:shown', 'showInactive', 'focus'])
    // its page opens no window and goes nowhere
    expect(calls).toContain('open:deny')
    expect(calls).toContain('navigate:refused')
    // the room under its top: the work area ends at 900
    expect(calls.at(-1)).toBe('room:600')
    // joining every Space never changes Docket's process type, which would bring it forward mid-aim
    expect(calls).toContain('spaces:true:{"visibleOnFullScreen":true,"skipTransformProcessType":true}')
    expect(frames.at(-1)).toEqual({ x: 332, y: 300, w: 344, h: 112 })
    panel.hide()
    expect(frames.at(-1)).toBeUndefined()
  })

  it('grows down from where it is when a row or the list opens, rising only as far as the display needs', async () => {
    const frames: { x: number; y: number; w: number; h: number }[] = []
    const panel = new AimPanel({ url: () => 'about:blank', preload: '/p', dark: () => true, frame: (f) => void (f && frames.push(f)) })
    panel.show([{ x: 200, y: 500, w: 120, h: 32 }])
    await Promise.resolve()
    await Promise.resolve()
    expect(frames.at(-1)).toEqual({ x: 332, y: 500, w: 344, h: 112 })
    panel.size(300)
    expect(frames.at(-1)).toEqual({ x: 332, y: 500, w: 344, h: 300 })
    // near the work area's bottom (25 + 875 = 900) it rises only as far as it must
    panel.size(520)
    expect(frames.at(-1)).toEqual({ x: 332, y: 380, w: 344, h: 520 })
  })
})
