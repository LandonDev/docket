import { describe, expect, it } from 'vitest'
import { deletesLine, deletesOf, deletesWord } from './deletes'

const file = (host: string, path: string) => ({ at: 'file', host, path })
const act = (over: Record<string, unknown>) => ({ verb: 'move', things: [{ key: 'k', name: 'a.docx', version: '' }], request: { refs: [file('env_box', '/a')], to: file('env_box', '/b') }, ...over })

describe('what a held act deletes, from its facts', () => {
  it('a trash deletes each thing: to its bin, or for good where its place has none', () => {
    expect(deletesOf('file.act', act({ verb: 'trash', things: [{ folder: false }, { folder: false }] }))).toEqual({ count: 2, forGood: 0, how: 'delete', noun: 'file' })
    expect(deletesOf('file.act', act({ verb: 'trash', noBin: 'R:', things: [{ folder: true }] }))).toEqual({ count: 1, forGood: 1, how: 'delete', noun: 'folder' })
  })

  it('a move off a drive with no bin, or to another computer, deletes the originals; a move within one computer does not', () => {
    expect(deletesOf('file.act', act({ noBin: 'R:', things: [{ folder: true }, { folder: true }, { folder: true }] }))).toEqual({ count: 3, forGood: 3, how: 'move', noun: 'folder', off: 'R:' })
    expect(deletesOf('file.act', act({ request: { refs: [file('env_pc', '/a')], to: file('env_box', '/b') } }))).toEqual({ count: 1, forGood: 0, how: 'move', noun: 'file', across: true })
    expect(deletesOf('file.act', act({}))).toBeNull()
  })

  it('a rename, a copy and a make delete nothing; a cancelled event goes for everyone; other kinds say nothing of it', () => {
    for (const verb of ['rename', 'copy', 'make']) expect(deletesOf('file.act', act({ verb, noBin: 'R:' })), verb).toBeNull()
    expect(deletesOf('calendar.op', { kind: 'cancel' })).toEqual({ count: 1, forGood: 1, how: 'cancel', noun: 'event' })
    expect(deletesOf('calendar.op', { kind: 'accept' })).toBeNull()
    for (const kind of ['mail.send', 'share.guestLink', 'msform.move', 'addon.call', 'computer.act', 'office.edit']) expect(deletesOf(kind, { verb: 'trash', things: [{}] }), kind).toBeNull()
  })
})

describe('the line that leads a press with deletes', () => {
  it('counts each way, in his words', () => {
    const trash = deletesOf('file.act', act({ verb: 'trash', things: Array.from({ length: 5 }, () => ({})) }))
    const gone = deletesOf('file.act', act({ verb: 'trash', noBin: 'R:', things: [{}, {}] }))
    expect(deletesLine([trash, gone, null])).toBe('Deletes 7 files. 2 cannot be put back.')
    expect(deletesLine([gone])).toBe('Deletes 2 files for good.')
    const off = deletesOf('file.act', act({ noBin: 'R:', things: [{ folder: true }, { folder: true }, { folder: true }] }))
    expect(deletesLine([off])).toBe('Moves 3 folders off R:. The originals are deleted for good once each copy is checked.')
    expect(deletesLine([deletesOf('calendar.op', { kind: 'cancel' })])).toBe('Cancels 1 event for everyone invited.')
    expect(deletesLine([null, undefined])).toBe('')
  })

  it("a row's own word", () => {
    expect(deletesWord(deletesOf('file.act', act({ verb: 'trash' }))!)).toBe('Deletes')
    expect(deletesWord(deletesOf('file.act', act({ noBin: 'R:' }))!)).toBe('Deletes for good')
  })
})
