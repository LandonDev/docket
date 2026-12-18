import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { managedRouteNote, managedSettingsDir } from './claudeManaged'

let dir: string
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))
const fresh = (): string => (dir = mkdtempSync(join(tmpdir(), 'tc-managed-')))

it('reads the managed settings the CLI reads on each platform', () => {
  expect(managedSettingsDir('darwin')).toBe('/Library/Application Support/ClaudeCode')
  expect(managedSettingsDir('linux')).toBe('/etc/claude-code')
  expect(managedSettingsDir('win32')).toBe('C:\\Program Files\\ClaudeCode')
})

it('says nothing with no managed settings, or ones that leave the route alone', () => {
  expect(managedRouteNote(fresh())).toBeUndefined()
  writeFileSync(join(dir, 'managed-settings.json'), JSON.stringify({ permissions: { deny: ['WebFetch'] }, env: { DISABLE_TELEMETRY: '1', ANTHROPIC_API_KEY: '' } }))
  expect(managedRouteNote(dir)).toBeUndefined()
  writeFileSync(join(dir, 'managed-settings.json'), 'not json')
  expect(managedRouteNote(dir)).toBeUndefined()
})

it('names the file and the keys when managed settings set a base URL or a key helper', () => {
  writeFileSync(join(fresh(), 'managed-settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://proxy.corp' } }))
  mkdirSync(join(dir, 'managed-settings.d'))
  writeFileSync(join(dir, 'managed-settings.d', '10-key.json'), JSON.stringify({ apiKeyHelper: '/usr/local/bin/key' }))
  const note = managedRouteNote(dir)
  expect(note).toContain(join(dir, 'managed-settings.json'))
  expect(note).toContain('ANTHROPIC_BASE_URL, apiKeyHelper')
})
