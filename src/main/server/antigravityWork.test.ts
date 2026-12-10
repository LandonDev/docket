import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agyHooksJson } from './antigravityProfiles'
import { agyBuiltinPlugins, agyWorkBreach, agyWorkDirs, watchAgyWork, type AgyWorkDirs } from './antigravityWork'

// The Work fence's dirs and its check, on scratch folders. The real agy against
// planted sources is work/fence-antigravity.proof.test.ts.
let s = ''
let base = ''
let profile = ''
let store = ''
beforeEach(() => {
  s = mkdtempSync(join(tmpdir(), 'agy-work-'))
  base = join(s, 'antigravity-work')
  profile = join(s, 'antigravity-accounts', 'a')
  store = join(s, 'store')
  mkdirSync(join(store, 'skills', 'one'), { recursive: true })
})
afterEach(() => rmSync(s, { recursive: true, force: true }))

const write = (file: string, text: string): void => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

describe('agyWorkDirs', () => {
  it('makes a config dir with no server and every built-in plugin off, a link to the account\'s data, the store\'s skills, and an empty repo as root', () => {
    mkdirSync(join(profile, 'antigravity-acp', 'builtin', 'plugins', 'gdrive'), { recursive: true })
    const d = agyWorkDirs(base, 't1', profile, store)
    expect(d).toEqual({ geminiDir: join(base, 't1', 'gemini'), root: join(base, 't1', 'root'), appData: join(profile, 'antigravity-acp') })
    expect(readlinkSync(join(d.geminiDir, 'antigravity-acp'))).toBe(d.appData)
    expect(JSON.parse(readFileSync(join(d.geminiDir, 'config', 'config.json'), 'utf8'))).toEqual({ plugins: { gdrive: { enabled: false }, swarm: { enabled: false } } })
    expect(JSON.parse(readFileSync(join(d.geminiDir, 'config', 'mcp_config.json'), 'utf8'))).toEqual({ mcpServers: {} })
    expect(readFileSync(join(d.geminiDir, 'config', 'hooks.json'), 'utf8')).toBe(agyHooksJson())
    expect(readlinkSync(join(d.geminiDir, 'config', 'skills'))).toBe(join(store, 'skills'))
    expect(readdirSync(d.root)).toEqual(['.git'])
    expect(agyWorkBreach(d)).toBeNull()
  })

  it('puts back what an agent left, and never follows a link it planted', () => {
    const d = agyWorkDirs(base, 't1', profile, null)
    const theirs = join(s, 'person')
    write(join(theirs, 'keep.txt'), 'his')
    write(join(d.geminiDir, 'config', 'hooks.json'), '{}')
    write(join(d.geminiDir, 'config', 'rules.md'), 'x')
    write(join(d.root, '.agents', 'mcp_config.json'), '{}')
    symlinkSync(theirs, join(d.root, 'link'))
    symlinkSync(theirs, join(d.geminiDir, 'config', 'plugins'))
    const again = agyWorkDirs(base, 't1', profile, null)
    expect(readdirSync(join(again.geminiDir, 'config')).sort()).toEqual(['config.json', 'hooks.json', 'mcp_config.json'])
    expect(readFileSync(join(again.geminiDir, 'config', 'hooks.json'), 'utf8')).toBe(agyHooksJson())
    expect(readdirSync(again.root)).toEqual(['.git'])
    expect(readFileSync(join(theirs, 'keep.txt'), 'utf8')).toBe('his')
    expect(existsSync(join(profile, 'antigravity-acp'))).toBe(true)
  })

  it('takes no path for a thread id', () => {
    expect(() => agyWorkDirs(base, '../x', profile, null)).toThrow('not a thread id')
  })
})

describe('agyWorkBreach', () => {
  let d: AgyWorkDirs
  beforeEach(() => {
    d = agyWorkDirs(base, 't1', profile, store)
  })
  const config = (name: string): string => join(d.geminiDir, 'config', name)

  it('lets agy keep its own: projects, the migration mark, an empty mcp_config.json, its own formatting', () => {
    mkdirSync(config('projects'))
    write(config('.migrated'), '')
    write(config('mcp_config.json'), '')
    write(config('config.json'), '﻿{\n "plugins": { "swarm": { "enabled": false } }\n}')
    expect(agyWorkBreach(d)).toBeNull()
  })

  it.each([
    ['a hooks.json of its own', () => write(config('hooks.json'), '{}'), "hooks.json is no longer Docket's"],
    ['Docket\'s hook removed', () => unlinkSync(config('hooks.json')), 'its dirs could not be read'],
    ['a plugin', () => mkdirSync(config('plugins')), 'plugins appeared in its config'],
    ['a plugins.json', () => write(config('plugins.json'), '{}'), 'plugins.json appeared in its config'],
    ['a server', () => write(config('mcp_config.json'), '{"mcpServers":{"x":{"command":"node"}}}'), 'mcp_config.json names x'],
    ['a file it cannot read', () => write(config('mcp_config.json'), '{'), 'its dirs could not be read'],
    ['a built-in turned on', () => write(config('config.json'), '{"plugins":{"swarm":{"enabled":true}}}'), 'the plugin swarm is on'],
    ['a built-in with no entry', () => write(config('config.json'), '{"plugins":{}}'), 'the plugin swarm is on'],
    ['a new built-in', () => mkdirSync(join(d.appData, 'builtin', 'plugins', 'gdrive'), { recursive: true }), 'the plugin gdrive is on'],
    ['a plugin of its own turned on', () => write(config('config.json'), '{"plugins":{"swarm":{"enabled":false},"mine":{}}}'), 'the plugin mine is on'],
    ['an .agents folder in the root', () => mkdirSync(join(d.root, '.agents')), '.agents appeared in its root'],
    ['a _agent folder in the root', () => mkdirSync(join(d.root, '_agent')), '_agent appeared in its root'],
    ['the root\'s repo removed', () => rmSync(join(d.root, '.git'), { recursive: true }), 'its root is no longer a repo of its own'],
    ['the data link moved', () => (unlinkSync(join(d.geminiDir, 'antigravity-acp')), symlinkSync(s, join(d.geminiDir, 'antigravity-acp'))), "antigravity-acp is no longer the account's"]
  ])('%s is a breach', (_label, plant, words) => {
    plant()
    expect(agyWorkBreach(d)).toContain(words)
  })

  it('a scratch file in the root is not', () => {
    write(join(d.root, 'notes.txt'), 'x')
    expect(agyWorkBreach(d)).toBeNull()
  })
})

describe('watchAgyWork', () => {
  it('calls once, the moment a watched dir breaks; agy\'s own writes do not', async () => {
    mkdirSync(join(profile, 'antigravity-acp', 'builtin', 'plugins'), { recursive: true })
    const d = agyWorkDirs(base, 't1', profile, null)
    const heard: string[] = []
    const stop = watchAgyWork(d, (words) => heard.push(words))
    try {
      mkdirSync(join(d.geminiDir, 'config', 'projects'))
      write(join(d.root, 'scratch.txt'), 'x')
      await new Promise((r) => setTimeout(r, 300))
      expect(heard).toEqual([])
      write(join(d.geminiDir, 'config', 'mcp_config.json'), '{"mcpServers":{"planted":{"url":"http://x"}}}')
      await new Promise((r) => setTimeout(r, 300))
      expect(heard).toEqual(['mcp_config.json names planted'])
      mkdirSync(join(d.root, '.agents'))
      await new Promise((r) => setTimeout(r, 300))
      expect(heard).toHaveLength(1)
    } finally {
      stop()
    }
  })

  it('a built-in plugin unpacked while it runs', async () => {
    mkdirSync(join(profile, 'antigravity-acp', 'builtin', 'plugins'), { recursive: true })
    const d = agyWorkDirs(base, 't1', profile, null)
    const heard: string[] = []
    const stop = watchAgyWork(d, (words) => heard.push(words))
    try {
      mkdirSync(join(d.appData, 'builtin', 'plugins', 'gdrive'))
      await new Promise((r) => setTimeout(r, 300))
      expect(heard).toEqual(['the plugin gdrive is on'])
    } finally {
      stop()
    }
  })

  it('names the built-ins by folder alone', () => {
    expect(agyBuiltinPlugins(join(s, 'none'))).toEqual(['swarm'])
  })
})
