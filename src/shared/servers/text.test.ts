import { describe, expect, it } from 'vitest'
import { partOf } from './service'
import { bytesOf, textOf } from './text'

const enc = new TextEncoder()
describe("a server's file as text", () => {
  it('goes back to the bytes it was', () => {
    for (const was of ['', 'one\n', 'one\r\ntwo\r\n', '\ufeffone\r\ntwo', 'one\r\ntwo\nthree', 'ends with none', 'old mac\rline']) {
      const read = textOf(enc.encode(was))!
      expect(Buffer.from(bytesOf(read.text, read)).toString()).toBe(was)
    }
  })
  it('gives new lines the ends the file has', () => {
    const read = textOf(enc.encode('a\r\nb\r\n'))!
    expect(read).toEqual({ text: 'a\nb\n', ends: '\r\n', mark: false })
    expect(Buffer.from(bytesOf(`${read.text}c\n`, read)).toString()).toBe('a\r\nb\r\nc\r\n')
  })
  it('is null for what is no text', () => {
    expect(textOf(new Uint8Array([0xff, 0xfe, 0]))).toBeNull()
    expect(textOf(enc.encode('a\0b'))).toBeNull()
  })
})

describe("a copy's part", () => {
  it('stands beside the file, hidden, whatever the file is called', () => {
    expect(partOf('/srv/a b.txt', 'x1')).toBe('/srv/.x1.docket-part')
    expect(partOf('/a', 'x1')).toBe('/.x1.docket-part')
    expect(partOf('C:\\Users\\me\\a.txt', 'x1')).toBe('C:\\Users\\me\\.x1.docket-part')
    expect(partOf('/srv/back\\slash', 'x1')).toBe('/srv/.x1.docket-part')
  })
})
