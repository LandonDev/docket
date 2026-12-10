import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AGY_APP_DATA,
  AGY_SUBAGENT_REFUSAL,
  AGY_SUBAGENT_TOOLS,
  MAC_FAKE_SSH_CONNECTION,
  agyHooksJson,
  AGY_ASK_REFUSAL,
  AGY_ASK_TOOLS,
  agyAcpArgs,
  agyEnv,
  agyUsageRun,
  configureAntigravityProfiles,
  profileDir,
  profileSlots,
  removeProfile
} from './antigravityProfiles'

let base: string
let root: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'agy-profiles-'))
  root = join(base, 'antigravity-accounts')
  configureAntigravityProfiles({ root })
})

afterEach(() => {
  configureAntigravityProfiles(null)
  rmSync(base, { recursive: true, force: true })
})

const modeOf = (path: string) => statSync(path).mode & 0o777

describe('an Antigravity account has a profile folder of its own', () => {
  it('is <root>/<account>, made 0700 with its root', () => {
    const dir = profileDir('Landon@Example.com')
    expect(dir).toBe(join(root, 'landon@example.com'))
    expect(modeOf(root)).toBe(0o700)
    expect(modeOf(dir)).toBe(0o700)
  })

  it('lists the accounts with a folder here, by name, and none before the root exists', () => {
    expect(profileSlots()).toEqual([])
    profileDir('work')
    profileDir('spare')
    writeFileSync(join(root, 'stray.txt'), 'x')
    expect(profileSlots()).toEqual(['spare', 'work'])
  })

  it('names an unsafe account safely and keeps two accounts apart', () => {
    expect(profileDir('../evil')).toBe(join(root, '__evil'))
    expect(profileDir('a@x.com')).not.toBe(profileDir('b@x.com'))
  })

  it('tightens a folder that exists with a looser mode', () => {
    mkdirSync(join(root, 'a@x.com'), { recursive: true, mode: 0o755 })
    expect(modeOf(profileDir('a@x.com'))).toBe(0o700)
  })

  it('removal deletes the folder and all agy kept in it, and is quiet when none', () => {
    const dir = profileDir('a@x.com')
    mkdirSync(join(dir, AGY_APP_DATA, 'brain'), { recursive: true })
    writeFileSync(join(dir, AGY_APP_DATA, 'brain', 'x'), 'x')
    removeProfile('a@x.com')
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(root)).toBe(true)
    expect(() => removeProfile('never@x.com')).not.toThrow()
  })

  it('refuses before it is configured', () => {
    configureAntigravityProfiles(null)
    expect(() => profileDir('a@x.com')).toThrow('antigravity profiles are not configured')
  })
})

describe("agy's own subagent tools are refused by Docket's hook", () => {
  type Hook = { matcher: string; hooks: { type: string; command: string; timeout: number }[] }
  const hookOf = (platform: NodeJS.Platform): Hook => JSON.parse(agyHooksJson(platform))['docket-subagents'].PreToolUse[0]

  it('matches the four tools by name and nothing else', () => {
    const { matcher } = hookOf('linux')
    expect(matcher.split('|')).toEqual([...AGY_SUBAGENT_TOOLS])
    for (const name of ['run_command', 'call_mcp_tool', 'view_file', 'update_steps']) expect(new RegExp(`^(?:${matcher})$`).test(name)).toBe(false)
  })

  it('prints agy a deny decision whose reason points at spawn_agent', () => {
    const out = execFileSync('sh', ['-c', hookOf('linux').hooks[0].command], { encoding: 'utf8' })
    expect(JSON.parse(out)).toEqual({ decision: 'deny', reason: AGY_SUBAGENT_REFUSAL })
    expect(AGY_SUBAGENT_REFUSAL).toContain('spawn_agent')
  })

  it('keeps the reason free of quotes and shell signs, so the same line works under cmd /c', () => {
    expect(AGY_SUBAGENT_REFUSAL).not.toMatch(/['"`$\\&|<>^%!]/)
    expect(hookOf('win32').hooks[0].command).toBe(`echo ${JSON.stringify({ decision: 'deny', reason: AGY_SUBAGENT_REFUSAL })}`)
  })

  it("refuses agy's own ask_question, pointing at the bridge's ask_user_question", () => {
    const ask: Hook = JSON.parse(agyHooksJson('linux'))['docket-ask'].PreToolUse[0]
    expect(ask.matcher.split('|')).toEqual([...AGY_ASK_TOOLS])
    expect(new RegExp(`^(?:${ask.matcher})$`).test('ask_question')).toBe(true)
    const out = execFileSync('sh', ['-c', ask.hooks[0].command], { encoding: 'utf8' })
    expect(JSON.parse(out)).toEqual({ decision: 'deny', reason: AGY_ASK_REFUSAL })
    expect(AGY_ASK_REFUSAL).toContain('ask_user_question')
    expect(AGY_ASK_REFUSAL).not.toMatch(/['"`$\\&|<>^%!]/)
  })

  it('is written into every profile, and put back when it says anything else', () => {
    const file = join(profileDir('a'), 'config', 'hooks.json')
    expect(readFileSync(file, 'utf8')).toBe(agyHooksJson())
    writeFileSync(file, '{}')
    profileDir('a')
    expect(readFileSync(file, 'utf8')).toBe(agyHooksJson())
  })
})

describe("agy acp's arguments and environment", () => {
  const inherited: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    HOME: '/home/l',
    GEMINI_API_KEY: 'key',
    GEMINI_HOME: '/home/l/.gemini',
    GOOGLE_API_KEY: 'key',
    GOOGLE_APPLICATION_CREDENTIALS: '/adc.json',
    GOOGLE_CLOUD_PROJECT: 'p',
    GOOGLE_GENAI_USE_VERTEXAI: 'true',
    AGY_ACCOUNT: 'other@x.com',
    AGY_LLM_GATEWAY_URL: 'https://gateway',
    AGY_ACP_SOMETHING: '1'
  }

  it('runs acp on the profile with the one app data dir', () => {
    expect(agyAcpArgs('/p')).toEqual(['acp', '--gemini-dir', '/p', '--app-data-dir', 'antigravity-acp'])
  })

  it('drops every inherited Gemini, Google and agy setting, keeps the rest, and sets the profile', () => {
    expect(agyEnv('/p', inherited, 'linux')).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/l',
      GEMINI_HOME: '/p',
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
      AGY_ACP_FORCE_FILE_STORAGE: '1'
    })
  })

  it('fakes an SSH session on macOS only, keeping a real one', () => {
    expect(agyEnv('/p', inherited, 'darwin').SSH_CONNECTION).toBe(MAC_FAKE_SSH_CONNECTION)
    expect(agyEnv('/p', { ...inherited, SSH_CONNECTION: '10.0.0.1 22 10.0.0.2 22' }, 'darwin').SSH_CONNECTION).toBe('10.0.0.1 22 10.0.0.2 22')
    expect(agyEnv('/p', inherited, 'linux')).not.toHaveProperty('SSH_CONNECTION')
    expect(agyEnv('/p', inherited, 'win32')).not.toHaveProperty('SSH_CONNECTION')
  })

  it('leaves the caller’s environment untouched', () => {
    const before = { ...inherited }
    agyEnv('/p', inherited, 'darwin')
    expect(inherited).toEqual(before)
  })
})

describe('agy usage reads the profile through a private HOME of links', () => {
  it('links usage-home/.gemini to the profile and antigravity-cli to antigravity-acp, copying nothing', () => {
    const dir = profileDir('a@x.com')
    const run = agyUsageRun(dir, { PATH: '/usr/bin', HOME: '/home/l', GEMINI_API_KEY: 'k' }, 'linux')
    const home = join(dir, 'usage-home')
    expect(run.args).toEqual(['usage', '--json'])
    expect(run.env).toMatchObject({ HOME: home, USERPROFILE: home, GEMINI_HOME: dir, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })
    expect(run.env).not.toHaveProperty('GEMINI_API_KEY')
    expect(modeOf(home)).toBe(0o700)
    expect(readlinkSync(join(home, '.gemini'))).toBe(dir)
    expect(readlinkSync(join(dir, 'antigravity-cli'))).toBe(join(dir, AGY_APP_DATA))
    mkdirSync(join(dir, AGY_APP_DATA))
    expect(realpathSync(join(home, '.gemini', 'antigravity-cli'))).toBe(realpathSync(join(dir, AGY_APP_DATA)))
  })

  it('is the same on a second run, and replaces a folder agy made in a link’s place', () => {
    const dir = profileDir('a@x.com')
    mkdirSync(join(dir, 'antigravity-cli', 'log'), { recursive: true })
    agyUsageRun(dir, {}, 'linux')
    agyUsageRun(dir, {}, 'linux')
    expect(readlinkSync(join(dir, 'antigravity-cli'))).toBe(join(dir, AGY_APP_DATA))
  })
})
