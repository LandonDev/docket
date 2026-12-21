import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractOriginFromGitConfig, parseOriginUrl, resetWorkspaceIconCache, workspaceIcon } from './wsicon'

const dirs: string[] = []
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wsicon-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  resetWorkspaceIconCache()
  vi.restoreAllMocks()
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('wsicon', () => {
  it('parses origin URLs directly from .git/config without spawning git', async () => {
    const config = `[core]\n\trepositoryformatversion = 0\n[remote "upstream"]\n\turl = https://gitlab.com/other/repo.git\n[remote "origin"]\n\turl = git@github.com:acme/docket.git\n`
    expect(extractOriginFromGitConfig(config)).toBe('git@github.com:acme/docket.git')
    expect(parseOriginUrl('git@github.com:acme/docket.git')).toEqual({ host: 'github', owner: 'acme' })
    expect(parseOriginUrl('https://gitlab.com/acme/repo.git')).toEqual({ host: 'gitlab', owner: null })

    const dir = makeRepo()
    mkdirSync(join(dir, '.git'))
    writeFileSync(join(dir, '.git', 'config'), config)
    mkdirSync(join(dir, 'public'))
    writeFileSync(join(dir, 'public', 'logo.svg'), '<svg/>')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const icon = await workspaceIcon(dir)
    expect(icon.host).toBe('github')
    expect(icon.dataUrl).toContain('data:image/svg+xml;base64,')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('prefers higher-priority local candidates when checked concurrently', async () => {
    const dir = makeRepo()
    writeFileSync(join(dir, 'favicon.ico'), 'ico-bytes')
    mkdirSync(join(dir, 'resources'))
    writeFileSync(join(dir, 'resources', 'icon.png'), 'png-bytes')
    const icon = await workspaceIcon(dir)
    expect(icon.dataUrl).toBe(`data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`)
  })

  it('falls back to GitHub avatar when no local icon exists and caches the resolved result', async () => {
    const dir = makeRepo()
    mkdirSync(join(dir, '.git'))
    writeFileSync(join(dir, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/myorg/app.git\n`)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(Buffer.from('avatar'), { status: 200, headers: { 'content-type': 'image/png' } })
    )
    const first = await workspaceIcon(dir)
    const second = await workspaceIcon(dir)
    expect(first).toEqual({
      dataUrl: `data:image/png;base64,${Buffer.from('avatar').toString('base64')}`,
      host: 'github'
    })
    expect(second).toEqual(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
