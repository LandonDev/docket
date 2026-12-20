import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CAPTURE_FACTS_INLINE_MAX, CAPTURE_FACTS_MARKER } from '@shared/aim'
import type { Attachment } from '@shared/events'
import { expandAppshots, readSmallFile, withCaptureFacts } from './captureFacts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'capture-facts-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const FACTS = `${CAPTURE_FACTS_MARKER}\nCapture: 1 mark on the attached picture.\n\n| Mark | What | Where | Note |\n|---|---|---|---|\n| 1 | button "Book a mooring" | TextEdit › Untitled | Make it filled |\n`
const file = (name: string, text: string): string => {
  const path = join(dir, name)
  writeFileSync(path, text)
  return path
}
const appshot = (textPath?: string): Attachment => ({ kind: 'appshot', path: '/a/shot.jpg', name: 'TextEdit — Untitled', mime: 'image/jpeg', ...(textPath ? { textPath } : {}) })

describe('appshots at the harness boundary', () => {
  it("puts a capture's small facts file into the prompt and attaches the picture alone", () => {
    const { attachments, facts } = expandAppshots([appshot(file('capture.md', FACTS))])
    expect(attachments).toEqual([{ path: '/a/shot.jpg', name: 'TextEdit — Untitled', mime: 'image/jpeg', kind: 'image' }])
    const prompt = withCaptureFacts('Make it filled', facts)
    expect(prompt.startsWith('Make it filled\n\n<capture-facts>\n')).toBe(true)
    expect(prompt).toContain('| 1 | button "Book a mooring" | TextEdit › Untitled | Make it filled |')
    expect(prompt).not.toContain(CAPTURE_FACTS_MARKER)
  })

  it("leaves a whole window's text a file, as an appshot's is", () => {
    const textPath = file('window.md', '# TextEdit — Untitled\n\nthe body')
    const { attachments, facts } = expandAppshots([appshot(textPath)])
    expect(facts).toEqual([])
    expect(attachments).toEqual([
      { path: '/a/shot.jpg', name: 'TextEdit — Untitled', mime: 'image/jpeg', kind: 'image' },
      { path: textPath, name: 'TextEdit — Untitled (window text)', kind: 'file' }
    ])
    expect(withCaptureFacts('look', facts)).toBe('look')
  })

  it('leaves a facts file at or over 8 KB a file', () => {
    const textPath = file('capture.md', `${FACTS}${'x'.repeat(CAPTURE_FACTS_INLINE_MAX)}`)
    const { attachments, facts } = expandAppshots([appshot(textPath)])
    expect(facts).toEqual([])
    expect(attachments).toHaveLength(2)
  })

  it('reads no link and no missing file into a prompt', () => {
    const real = file('real.md', FACTS)
    const link = join(dir, 'link.md')
    symlinkSync(real, link)
    expect(readSmallFile(link)).toBeNull()
    expect(readSmallFile(join(dir, 'none.md'))).toBeNull()
    expect(expandAppshots([appshot(link)]).facts).toEqual([])
  })

  it('passes other attachments through and drops thread references, as before', () => {
    const image: Attachment = { path: '/a/pic.png', name: 'pic.png', kind: 'image' }
    const thread: Attachment = { path: '', name: 'A thread', kind: 'thread', sessionId: 's1' }
    expect(expandAppshots([image, thread, appshot()]).attachments).toEqual([image, { path: '/a/shot.jpg', name: 'TextEdit — Untitled', mime: 'image/jpeg', kind: 'image' }])
  })
})
