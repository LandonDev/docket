import { describe, expect, it } from 'vitest'
import { computerActStays, fileActStays } from './leaves'

const here = { at: 'file', host: 'box', path: '/lib/a.txt' }
const folder = { at: 'file', host: 'box', path: '/lib/Events' }
const act = (over: Record<string, unknown>): Record<string, unknown> => ({ verb: 'move', request: { refs: [here], to: folder }, things: [{ shared: true }], into: { shared: true }, oneAudience: true, ...over })

describe('fileActStays', () => {
  it('a rename, and a move inside a place others can open, stay with him', () => {
    expect(fileActStays(act({ verb: 'rename', request: { refs: [here], name: 'b.txt' }, into: undefined }))).toBe(true)
    expect(fileActStays(act({}))).toBe(true)
  })

  it('a copy never stays: it is a new file that takes the rights of the folder it lands in', () => {
    expect(fileActStays(act({ verb: 'copy' }))).toBe(false)
    expect(fileActStays(act({ verb: 'copy', request: { refs: [here], to: { at: 'file', host: 'mac', path: '/lib/Events' } } }))).toBe(false)
  })

  it('a new folder stays; a new file does not', () => {
    expect(fileActStays(act({ verb: 'make', request: { refs: [folder], kind: 'folder' }, into: undefined }))).toBe(true)
    expect(fileActStays(act({ verb: 'make', request: { refs: [folder], kind: 'document' }, into: undefined }))).toBe(false)
  })

  it('a delete never stays', () => {
    expect(fileActStays(act({ verb: 'trash', request: { refs: [here] }, into: undefined }))).toBe(false)
  })

  it('a move that deletes the original for good, or on another computer, does not stay', () => {
    expect(fileActStays(act({ noBin: 'R:' }))).toBe(false)
    expect(fileActStays(act({ request: { refs: [here], to: { at: 'file', host: 'mac', path: '/lib/Events' } } }))).toBe(false)
  })

  it('a move into another place never stays, a channel of the same team included: it is a copy and a delete of the original', () => {
    const team = 'Everyone in Esports Staff can open it.'
    expect(fileActStays(act({ audience: team, fromAudience: team }))).toBe(false)
    expect(fileActStays(act({ audience: team, fromAudience: 'Everyone with access to R: Esports can open it.' }))).toBe(false)
  })

  it('his own file into a shared place is a share, and a file out of one takes it from the others: neither stays', () => {
    expect(fileActStays(act({ things: [{ shared: false }], into: { shared: true } }))).toBe(false)
    expect(fileActStays(act({ things: [{ shared: true }, { shared: false }] }))).toBe(false)
    expect(fileActStays(act({ into: { shared: false } }))).toBe(false)
  })

  it('a move in a OneDrive or a Google Drive waits: each folder there has its own sharing', () => {
    expect(fileActStays(act({ oneAudience: false }))).toBe(false)
    expect(fileActStays(act({ oneAudience: undefined }))).toBe(false)
    // A rename and a new folder change nobody's reach, wherever they are.
    expect(fileActStays(act({ verb: 'rename', request: { refs: [here], name: 'b.txt' }, into: undefined, oneAudience: false }))).toBe(true)
    expect(fileActStays(act({ verb: 'make', request: { refs: [folder], kind: 'folder' }, into: undefined, oneAudience: false }))).toBe(true)
  })

  it('nothing it cannot read stays: an act held before who can open it was bound waits', () => {
    expect(fileActStays(null)).toBe(false)
    expect(fileActStays({ verb: 'upload' })).toBe(false)
    expect(fileActStays(act({ things: [{}], into: {} }))).toBe(false)
    expect(fileActStays(act({ things: [] }))).toBe(false)
  })
})

describe('computerActStays', () => {
  it('an edit in a co-authoring editor stays', () => {
    expect(computerActStays({ why: 'coauthor' }, null)).toBe(true)
  })

  it('a control that sends, a key that sends, a console step and a page outward control wait', () => {
    for (const why of ['control', 'position', 'menu', 'key', 'chord', 'typed', 'console']) expect(computerActStays({ why }, null)).toBe(false)
    expect(computerActStays({ why: 'coauthor', kind: 'send' }, null)).toBe(false)
    expect(computerActStays({ why: 'control', kind: 'access' }, null)).toBe(false)
  })

  it('a flag his words may approve ahead stays; a send, a delete, an upload and the rest wait', () => {
    for (const kind of ['sign_in', 'site_permission', 'warning', 'files']) expect(computerActStays(null, kind)).toBe(true)
    for (const kind of ['delete', 'send', 'pay', 'subscribe', 'account', 'access', 'install', 'captcha', 'security', 'medical', 'upload', 'personal_data', 'password']) expect(computerActStays(null, kind)).toBe(false)
  })

  it('an edit with an outward step in the same call waits: typing then Send, a page’s Delete button', () => {
    expect(computerActStays({ why: 'coauthor', outward: true }, null)).toBe(false)
    expect(computerActStays({ why: 'coauthor', outward: true }, 'files')).toBe(false)
  })

  it('the screen wins over the flag: a Send the model flagged as a sign-in waits', () => {
    expect(computerActStays({ why: 'control' }, 'sign_in')).toBe(false)
    expect(computerActStays({ why: 'coauthor' }, 'delete')).toBe(false)
    expect(computerActStays({ why: 'coauthor' }, 'files')).toBe(true)
  })

  it('a call that was neither read nor flagged is not the hold’s to judge', () => {
    expect(computerActStays(null, null)).toBe(false)
  })
})
