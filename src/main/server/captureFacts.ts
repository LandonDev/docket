import { lstatSync, readFileSync } from 'node:fs'
import { CAPTURE_FACTS_INLINE_MAX, factsForPrompt } from '@shared/aim'
import type { Attachment } from '@shared/events'

/**
 * Appshots at the harness boundary: each becomes the plain picture and text
 * file every harness understands (the stored row keeps the appshot itself,
 * so the transcript draws the chip). A capture's facts file (docs/agents/
 * capture.md "What the thread receives") is the one exception: a file that
 * starts with the capture marker and is under 8 KB goes into the prompt
 * under his words, so the model reads the table of marks without a tool
 * call, and is not attached a second time. Anything else, a whole window's
 * text or a large facts file, stays a file.
 */

/** A small plain file's text, or null: never a link, never one at or over the inline limit. */
export function readSmallFile(path: string): string | null {
  try {
    const info = lstatSync(path)
    if (!info.isFile() || info.size >= CAPTURE_FACTS_INLINE_MAX) return null
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export function expandAppshots(attachments: readonly Attachment[], read: (path: string) => string | null = readSmallFile): { attachments: Attachment[]; facts: string[] } {
  const facts: string[] = []
  const out = attachments
    .filter((a) => a.kind !== 'thread')
    .flatMap((a): Attachment[] => {
      if (a.kind !== 'appshot') return [a]
      const shot: Attachment = { path: a.path, name: a.name, mime: a.mime ?? 'image/jpeg', kind: 'image' }
      if (!a.textPath) return [shot]
      const text = read(a.textPath)
      const inline = text === null ? null : factsForPrompt(text)
      if (inline) {
        facts.push(inline)
        return [shot]
      }
      return [shot, { path: a.textPath, name: `${a.name} (window text)`, kind: 'file' as const }]
    })
  return { attachments: out, facts }
}

/** The prompt with each capture's facts under his words. */
export const withCaptureFacts = (prompt: string, facts: readonly string[]): string => (facts.length ? `${prompt}\n\n${facts.join('\n\n')}` : prompt)
