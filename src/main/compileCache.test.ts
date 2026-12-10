import { describe, expect, it } from 'vitest'
import { compileCacheDir, compileCacheLine, compileCacheWanted } from './compileCache'

const STATUS = { FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 }

describe('compileCacheDir', () => {
  it('defaults to temp-code/compile-cache under the temp dir', () => {
    expect(compileCacheDir({}, '/tmp/x')).toBe('/tmp/x/temp-code/compile-cache')
  })
  it('takes TEMP_CODE_COMPILE_CACHE over the default', () => {
    expect(compileCacheDir({ TEMP_CODE_COMPILE_CACHE: '/private/tmp/h/cc' }, '/tmp/x')).toBe(
      '/private/tmp/h/cc'
    )
  })
  it("keeps a headless host's cache beside its data", () => {
    expect(compileCacheDir({ TEMP_CODE_HEADLESS: '1', TEMP_CODE_USER_DATA: '/srv/d' }, '/tmp/x')).toBe('/srv/d/compile-cache')
    expect(compileCacheDir({ TEMP_CODE_HEADLESS: '0', TEMP_CODE_USER_DATA: '/srv/d' }, '/tmp/x')).toBe('/tmp/x/temp-code/compile-cache')
  })
  it('ignores an empty override', () => {
    expect(compileCacheDir({ TEMP_CODE_COMPILE_CACHE: '' }, '/tmp/x')).toBe(
      '/tmp/x/temp-code/compile-cache'
    )
  })
})

describe('compileCacheWanted', () => {
  const box = { TEMP_CODE_HEADLESS: '1', NODE_ENV: 'production' }
  it('is on for a packaged app and for a named directory', () => {
    expect(compileCacheWanted({}, true)).toBe(true)
    expect(compileCacheWanted({ TEMP_CODE_COMPILE_CACHE: '/tmp/cc' }, false)).toBe(true)
  })
  it("is on for the box's service: headless, production, no dev server", () => {
    expect(compileCacheWanted(box, false)).toBe(true)
  })
  it('is off for a plain dev run, a dev server, or a windowed production build', () => {
    expect(compileCacheWanted({}, false)).toBe(false)
    expect(compileCacheWanted({ TEMP_CODE_COMPILE_CACHE: '' }, false)).toBe(false)
    expect(compileCacheWanted({ ...box, ELECTRON_RENDERER_URL: 'http://localhost:5173' }, false)).toBe(false)
    expect(compileCacheWanted({ ...box, NODE_ENV: 'development' }, false)).toBe(false)
    expect(compileCacheWanted({ NODE_ENV: 'production', TEMP_CODE_HEADLESS: '0' }, false)).toBe(false)
  })
})

describe('compileCacheLine', () => {
  it('names the directory when enabled', () => {
    expect(compileCacheLine({ status: 1, directory: '/tmp/cc' }, STATUS)).toBe(
      'compile-cache ENABLED /tmp/cc'
    )
    expect(compileCacheLine({ status: 2, directory: '/tmp/cc' }, STATUS)).toBe(
      'compile-cache ALREADY_ENABLED /tmp/cc'
    )
  })
  it('carries the message when it failed', () => {
    expect(compileCacheLine({ status: 0, message: 'EACCES: permission denied' }, STATUS)).toBe(
      'compile-cache FAILED EACCES: permission denied'
    )
  })
  it('is bare when disabled', () => {
    expect(compileCacheLine({ status: 3 }, STATUS)).toBe('compile-cache DISABLED')
  })
  it('falls back to the number for an unknown status', () => {
    expect(compileCacheLine({ status: 9 }, STATUS)).toBe('compile-cache 9')
  })
})
