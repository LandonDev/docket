import { describe, expect, it } from 'vitest'
import { AGENT_APPS, agentApp, compareVersions, outsideRange, updatersOffEnv, versionIn } from './agentApps'
import { CATALOG, type ProviderId } from './catalog'

/** The ported harnesses Docket runs from a hand install and never updates. A new provider must land in one list or the other. */
const HAND_INSTALLED: ProviderId[] = ['grok', 'opencode', 'pi', 'omp', 'fx']

describe('the agent apps table', () => {
  it('has a row for every provider in the catalog but the hand-installed ports', () => {
    for (const id of Object.keys(CATALOG) as ProviderId[]) {
      expect(agentApp(id) !== null || HAND_INSTALLED.includes(id), id).toBe(true)
    }
    for (const id of HAND_INSTALLED) expect(agentApp(id)).toBeNull()
  })

  it('names a newest-version source for every platform it runs on', () => {
    expect(AGENT_APPS.antigravity.newestUrl('linux', 'x64')).toMatch(/manifests\/linux_amd64\.json$/)
    expect(AGENT_APPS.antigravity.newestUrl('darwin', 'arm64')).toMatch(/manifests\/darwin_arm64\.json$/)
    expect(AGENT_APPS.antigravity.newestUrl('win32', 'x64')).toMatch(/manifests\/windows_amd64\.json$/)
    for (const app of Object.values(AGENT_APPS)) expect(app.newestUrl('linux', 'x64')).toMatch(/^https:\/\//)
  })

  it('reads the newest version from each source as it answers', () => {
    expect(AGENT_APPS.claude.newestOf('2.1.341\n')).toBe('2.1.341')
    expect(AGENT_APPS.codex.newestOf('{"name":"@openai/codex","version":"0.171.0"}')).toBe('0.171.0')
    expect(AGENT_APPS.muse.newestOf('{"channel":"muse-stable","version":"1.4.28-R10562.1"}')).toBe('1.4.28-R10562.1')
    expect(AGENT_APPS.antigravity.newestOf('{"version":"1.5.28","url":"https://x"}')).toBe('1.5.28')
    expect(AGENT_APPS.cursor.newestOf('DOWNLOAD_URL="https://downloads.cursor.com/lab/2026.12.10-878bda3/${OS}/${ARCH}/agent-cli-package.tar.gz"')).toBe(
      '2026.12.10-878bda3'
    )
    expect(AGENT_APPS.codex.newestOf('<html>')).toBeNull()
    expect(AGENT_APPS.cursor.newestOf('nothing here')).toBeNull()
  })

  it('turns off every updater that has a switch', () => {
    expect(updatersOffEnv()).toEqual({ DISABLE_AUTOUPDATER: '1', MUSE_NO_AUTO_UPDATE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })
    expect(AGENT_APPS.cursor.updaterOff.args).toEqual(['--disable-auto-update'])
  })
})

describe('versions', () => {
  it('finds the version in what each CLI prints', () => {
    expect(versionIn('2.1.311 (Claude Code)')).toBe('2.1.311')
    expect(versionIn('codex-cli 0.170.0')).toBe('0.170.0')
    expect(versionIn('muse 1.4.28-R10562.1')).toBe('1.4.28-R10562.1')
    expect(versionIn('no version')).toBeNull()
  })

  it('orders by the numbers alone', () => {
    expect(compareVersions('1.4.28-R10562.1', '1.4.14')).toBe(1)
    expect(compareVersions('1.5', '1.5.0')).toBe(0)
    expect(compareVersions('2026.10.16-e3cb207', '2026.12.10-878bda3')).toBe(-1)
  })

  it('refuses a version past the range, and one too old', () => {
    expect(outsideRange(AGENT_APPS.antigravity, '2.0.1')).toBe('Docket does not support Antigravity 2 yet')
    expect(outsideRange(AGENT_APPS.muse, '1.5.0-R1')).toBe('Docket does not support Muse Code 1.5 yet')
    expect(outsideRange(AGENT_APPS.muse, '1.4.28-R10562.1')).toBeNull()
    expect(outsideRange(AGENT_APPS.antigravity, '1.5.1')).toMatch(/too old: Docket needs 1\.5\.22/)
    expect(outsideRange(AGENT_APPS.claude, '9.0.0')).toBeNull()
  })
})
