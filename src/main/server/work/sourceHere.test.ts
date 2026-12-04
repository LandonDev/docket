import { describe, expect, it } from 'vitest'
import { IN_THE_VM, ON_ANOTHER_COMPUTER, refuseFar } from './sourceHere'

const BOX = 'env_BoxBoxBoxBoxBoxBoxBoxB'
const MAC = 'env_MacMacMacMacMacMacMacM'
const remote = { kind: 'remote' as const }

describe('a verb that opens its file here, asked by a remote key', () => {
  it("refuses another computer's file and the Windows VM's in plain words, never the fence's", () => {
    expect(() => refuseFar(BOX, remote, { host: MAC, path: '/tmp/Budget.vtt' })).toThrow(ON_ANOTHER_COMPUTER)
    if (process.platform !== 'win32') expect(() => refuseFar(BOX, remote, { host: BOX, path: 'C:\\Users\\tcuser\\Budget.vtt' })).toThrow(IN_THE_VM)
  })
  it("passes this host's file, a source that names no host, and every call that is not a remote key's; a remote key's other host word is refused", () => {
    expect(() => refuseFar(BOX, remote, { host: BOX, path: '/tmp/Budget.vtt' })).not.toThrow()
    expect(() => refuseFar(BOX, remote, { path: '/tmp/Budget.vtt' })).not.toThrow()
    // a remote key's window names a host by its id: any other word is not this host, and a drive path with `/` is no file here
    expect(() => refuseFar(BOX, remote, { host: 'local', path: '/tmp/Budget.vtt' })).toThrow(ON_ANOTHER_COMPUTER)
    if (process.platform !== 'win32') expect(() => refuseFar(BOX, remote, { host: BOX, path: 'C:/Users/tcuser/Budget.vtt' })).toThrow(IN_THE_VM)
    for (const kind of ['local', 'model'] as const) expect(() => refuseFar(BOX, { kind }, { host: MAC, path: 'C:\\x' })).not.toThrow()
  })
})
