import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { KIT_PAGE_POLICY } from './render'
import { KIT_SCRIPT, KIT_SCRIPT_HASH } from './runtime'

describe('the kit page script', () => {
  it("is named in the page's rule by its own hash", () => {
    const hash = `sha256-${createHash('sha256').update(KIT_SCRIPT).digest('base64')}`
    expect(KIT_SCRIPT_HASH, `set KIT_SCRIPT_HASH in runtime.ts to '${hash}'`).toBe(hash)
    expect(KIT_PAGE_POLICY).toContain(`script-src '${hash}'`)
  })

  it('stays under 4 KB, and nothing in it closes its own script element', () => {
    expect(Buffer.byteLength(KIT_SCRIPT)).toBeLessThan(4096)
    expect(KIT_SCRIPT).not.toMatch(/<\/script|<!--/i)
  })
})
