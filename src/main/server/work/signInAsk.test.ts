import { describe, expect, it } from 'vitest'
import type { HealthRow } from '@shared/work'
import { signInAsk } from './health'

const row = (id: string, state: HealthRow['state'], extra: Partial<HealthRow> = {}): HealthRow => ({ id, pillar: 'browser', group: 'Browser', title: id, state, ...extra })

describe("a Work thread's first message names the sign-ins that need him (H6)", () => {
  it('names each Microsoft sign-in that needs him by its service, once, and says to ask at the start', () => {
    const got = signInAsk(
      [
        row('browser.site:outlook', 'needs-you', { line: 'Signed out as him@purdue.edu' }),
        row('office.vm.onedrive', 'needs-you', { pillar: 'office', group: 'Files', title: 'OneDrive on the Windows VM', personal: true }),
        row('lifeos.signin', 'needs-you'),
        row('office.vm.office', 'working')
      ],
      'purdue'
    )
    expect(got).toContain("These need his sign-in now: Outlook on the web in the box's browser; OneDrive in the Windows VM.")
    expect(got).toContain('ask him for it in your first reply')
    // No account, no tenant, and no other kind of row.
    expect(got).not.toMatch(/purdue\.edu|Purdue University|lifeos|Files/)
  })
  it("leaves out what is no carrier sign-in: desktop Outlook, a permission prompt, OneDrive on his desktop, Office for the web's tenant sessions (Opus R1-O9)", () => {
    expect(signInAsk([row('office.app:outlook', 'needs-you'), row('office.files.onedrive', 'needs-you')], 'all')).toBeNull()
    expect(signInAsk([row('office.live:Purdue University', 'needs-you', { personal: true, line: 'Sign in again the next time you open a file live' })], 'all')).toBeNull()
  })
  it('says nothing when every sign-in works, or only another sector lacks one', () => {
    expect(signInAsk([row('browser.site:outlook', 'working')], 'all')).toBeNull()
    expect(signInAsk([row('browser.site:outlook', 'needs-you', { sector: 'purdue' })], 'cosmic')).toBeNull()
    expect(signInAsk([row('browser.site:outlook', 'needs-you', { sector: 'purdue' })], 'purdue')).toContain('Outlook on the web')
  })
})
