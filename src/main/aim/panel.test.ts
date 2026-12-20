import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, screen: {} }))

import { SHEET_WIDTH } from '@shared/aim'
import { AIM_BACKING, SHEET_MAX_HEIGHT, SHEET_MIN_HEIGHT, aimWindowOptions, clampSheetHeight } from './panel'

vi.mock('../capture', () => ({ CAPTURE_BACKING: { dark: '#1e1f21', light: '#ffffff' } }))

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
})
