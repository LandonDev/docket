import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { configureRefusedSignIns, countRefusals, signInRefused, signInTaken, takeRefused } from './refusedSignIns'

type Servers = NonNullable<Options['mcpServers']>
const URL_ = 'https://docs.example/mcp'
const docs = { type: 'http' as const, url: URL_, headers: { 'X-Key': 'a-key-of-his' } }
const tracker = { type: 'http' as const, url: 'https://tracker.example/mcp' }
const HOUR = 3_600_000
let dir: string
let row: string | null
let writes: number
let now: number
const store = { getSetting: () => row, setSetting: (_key: string, value: string | null) => void ((row = value), writes++) }
const file = (): string => join(dir, '.credentials.json')
const signedIn = (expiresAt: number, more: object = {}): void => writeFileSync(file(), JSON.stringify({ mcpOAuth: { 'docs|1': { serverName: 'docs', serverUrl: URL_, accessToken: 'the-token', refreshToken: 'the-refresh', expiresAt, ...more } } }))
/** One start of a thread: what its CLI said of its servers, word after word. */
const start = (...words: string[]): void => {
  const hear = countRefusals({ docs, tracker }, dir, () => now)
  for (const status of words) hear([{ name: 'app', status: 'connected' }, { name: 'docs', status }, { name: 'tracker', status: 'connected' }])
  now += HOUR
}
/** Which of his servers a start is handed late, and which stay in its options. */
const taken = (servers: Servers = { docs, tracker }): [late: string[], first: string[]] => {
  const options: Options = { mcpServers: { app: { type: 'stdio', command: 'app' }, ...servers } }
  const late = takeRefused(options, Object.keys(servers), dir)
  return [Object.keys(late ?? {}), Object.keys(options.mcpServers!)]
}
const WAITED = [[], ['app', 'docs', 'tracker']]
const LATE = [['docs'], ['app', 'tracker']]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-refused-'))
  row = null
  writes = 0
  now = 1_800_000_000_000
  signedIn(1)
  configureRefusedSignIns(store)
})
afterEach(() => {
  configureRefusedSignIns(null)
  rmSync(dir, { recursive: true, force: true })
})

it('is late after the third refusal in a row, not before, and still tried at every start', () => {
  start('pending', 'needs-auth')
  start('needs-auth')
  expect([taken(), signInRefused('docs')]).toEqual([WAITED, false])
  start('pending', 'pending', 'needs-auth')
  expect([taken(), signInRefused('docs')]).toEqual([LATE, true])
  start('needs-auth')
  expect(taken()).toEqual(LATE)
})

it.each(['pending', 'failed', 'disabled'])('never counts one that is slow, down or answers with an error (%s), and such a word breaks no row', (word) => {
  for (let i = 0; i < 6; i++) start('pending', word)
  expect([taken(), row]).toEqual([WAITED, null])
  start('needs-auth')
  start(word)
  start('needs-auth')
  start('needs-auth')
  expect(taken()).toEqual(LATE)
})

it('counts one start once, and starts within ten minutes of each other as one', () => {
  start('needs-auth', 'needs-auth', 'needs-auth', 'needs-auth')
  now -= HOUR
  for (let i = 0; i < 5; i++) {
    start('needs-auth')
    now -= HOUR - 90_000
  }
  expect(taken()).toEqual(WAITED)
  expect(JSON.parse(row!).docs.times).toBe(1)
})

it('is over at one good answer, and takes three more refusals', () => {
  for (let i = 0; i < 3; i++) start('needs-auth')
  signInTaken('docs')
  expect([taken(), row]).toEqual([WAITED, null])
  start('needs-auth')
  start('needs-auth')
  expect(taken()).toEqual(WAITED)
  start('needs-auth')
  expect(taken()).toEqual(LATE)
})

it('is over at a new sign-in, a new address and any other change of its entry; not when the CLI writes its own notes beside the old one', () => {
  const three = (): void => {
    for (let i = 0; i < 3; i++) start('needs-auth')
  }
  three()
  signedIn(1, { discoveryState: { authorizationServerUrl: 'https://sign-in.example' } })
  expect(taken()).toEqual(LATE)
  signedIn(2)
  expect([taken(), signInRefused('docs')]).toEqual([WAITED, false])
  three()
  expect(taken({ docs: { ...docs, url: 'https://docs.example/v2/mcp' }, tracker })).toEqual(WAITED)
  three()
  expect(taken({ docs: { ...docs, headers: { 'X-Key': 'another' } }, tracker })).toEqual(WAITED)
  // the sign-in is taken away altogether
  three()
  rmSync(file())
  expect(taken()).toEqual(WAITED)
})

it('counts anew when a refusal is of another sign-in than the last', () => {
  start('needs-auth')
  start('needs-auth')
  signedIn(2)
  start('needs-auth')
  expect(taken()).toEqual(WAITED)
})

it('stands across a restart of Docket, the count of one or two as well', () => {
  start('needs-auth')
  start('needs-auth')
  configureRefusedSignIns(store)
  start('needs-auth')
  configureRefusedSignIns(store)
  expect([taken(), signInRefused('docs')]).toEqual([LATE, true])
  row = 'not json'
  configureRefusedSignIns(store)
  expect(taken()).toEqual(WAITED)
})

it('keeps no address, key or token, writes nothing to the sign-in file, and writes nothing where nothing changed', () => {
  const before = readFileSync(file(), 'utf8')
  for (let i = 0; i < 3; i++) start('needs-auth')
  taken()
  expect(readFileSync(file(), 'utf8')).toBe(before)
  for (const secret of ['docs.example', 'a-key-of-his', 'the-token', 'the-refresh', 'https']) expect(row).not.toContain(secret)
  expect(writes).toBe(3)
  signInTaken('tracker')
  start('connected')
  expect(writes).toBe(3)
})
