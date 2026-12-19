import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { hisOwnData, holdOwnerKey, ownerKeyFor } from './ownerKey'

const root = mkdtempSync(join(tmpdir(), 'owner-key-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const support = join(root, 'Application Support')
const installed = join(support, 'Docket')
const KEY = 'a-copy-owner-key-0123456789'

it("is his data by every name the installed app's folder has had, by a link to it, and on the box's service folder", () => {
  for (const name of ['Docket', 'TempCode', 'temp-code']) expect(hisOwnData(join(support, name), installed, undefined)).toBe(true)
  mkdirSync(installed, { recursive: true })
  symlinkSync(installed, join(root, 'linked'))
  expect(hisOwnData(join(root, 'linked'), installed, undefined)).toBe(true)
  expect(hisOwnData('/srv/agents/temp-code-data', installed, undefined)).toBe(true)
  // The box's folder by its new name too, link or not (scripts/box/docket-move.sh).
  expect(hisOwnData('/srv/agents/docket-data', installed, undefined)).toBe(true)
  // Windows keeps it under LOCALAPPDATA as well.
  expect(hisOwnData(join(root, 'Local', 'Docket'), installed, join(root, 'Local'))).toBe(true)
  expect(hisOwnData(join(support, 'temp-code-dev'), installed, undefined)).toBe(false)
  expect(hisOwnData(join(root, 'proof', 'data'), installed, undefined)).toBe(false)
})

it('takes a key only on a named folder that is not his data, and only a long one', () => {
  expect(ownerKeyFor({ TEMP_CODE_USER_DATA: '/tmp/copy', TEMP_CODE_OWNER_KEY: KEY }, false)).toBe(KEY)
  // The installed app names no folder: a key planted in his session gives nothing.
  expect(ownerKeyFor({ TEMP_CODE_OWNER_KEY: KEY }, false)).toBeUndefined()
  // A launch on his data (`dev:prod`) takes none.
  expect(ownerKeyFor({ TEMP_CODE_USER_DATA: installed, TEMP_CODE_OWNER_KEY: KEY }, true)).toBeUndefined()
  expect(ownerKeyFor({ TEMP_CODE_USER_DATA: '/tmp/copy', TEMP_CODE_OWNER_KEY: 'short' }, false)).toBeUndefined()
  expect(ownerKeyFor({ TEMP_CODE_USER_DATA: '/tmp/copy' }, false)).toBeUndefined()
})

it("takes the key out of a copy's environment once read, and puts it back as the app quits for a relaunch", () => {
  const env: NodeJS.ProcessEnv = { TEMP_CODE_USER_DATA: '/tmp/copy', TEMP_CODE_OWNER_KEY: KEY }
  let put: (() => void) | undefined
  holdOwnerKey(env, (p) => (put = p))
  expect(env.TEMP_CODE_OWNER_KEY).toBeUndefined()
  put!()
  expect(env.TEMP_CODE_OWNER_KEY).toBe(KEY)
})
