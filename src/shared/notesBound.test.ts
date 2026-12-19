import { describe, expect, it } from 'vitest'
import { boundNotes, compactNotes, NOTES_AFTER_COMPACTION_MAX, NOTES_FILE } from './notes'

const bytes = (s: string): number => new TextEncoder().encode(s).length
const lines = (word: string, n: number): string => Array.from({ length: n }, (_, i) => `- ${word} ${i + 1}: a line of what was decided and why it was`).join('\n')

describe('the notes sent back after a compaction', () => {
  it('goes whole when it fits: nine files in ten do', () => {
    const notes = `## Goal\n\nShip it.\n\n## State\n\nHalf done.\n\n## Pointers\n\n- src/a.ts`
    expect(boundNotes(notes)).toBe(notes)
    expect(boundNotes(notes, bytes(notes))).toBe(notes)
  })

  it('cuts a long file to the bound, keeps every heading, and names the file that holds the rest', () => {
    const notes = compactNotes(
      `## Goal\n\nA master's goal, two lines.\n\n## Decisions\n\n${lines('decision', 3000)}\n\n## State\n\nThe status line he reads.\n${lines('state', 2500)}\n\n## Pointers\n\n- docs/agents/master-threads.md\n\n## Skills\n\n- impeccable: Operate surface, precision and restraint.`
    )
    expect(bytes(notes)).toBeGreaterThan(300_000)
    const out = boundNotes(notes, NOTES_AFTER_COMPACTION_MAX, '/data/attachments/m1/notes.md')
    expect(bytes(out)).toBeLessThanOrEqual(NOTES_AFTER_COMPACTION_MAX)
    // Most of the room is used: the bound is no reason to send little.
    expect(bytes(out)).toBeGreaterThan(NOTES_AFTER_COMPACTION_MAX * 0.9)
    for (const heading of ['## Goal', '## Decisions', '## State', '## Pointers', '## Skills']) expect(out).toContain(heading)
    // A short section goes whole, the rules of a skill among them.
    expect(out).toContain("A master's goal, two lines.")
    expect(out).toContain('- docs/agents/master-threads.md')
    expect(out).toContain('- impeccable: Operate surface, precision and restraint.')
    // A long one keeps its first lines (State's first is the status) and its newest.
    expect(out).toContain('The status line he reads.')
    expect(out).toContain('- state 2500:')
    expect(out).toContain('- decision 1:')
    expect(out).toContain('- decision 3000:')
    expect(out).not.toContain('- decision 1500:')
    expect(out).toMatch(/\[… [\d,]+ bytes of this section are left out here …\]/)
    expect(out.endsWith('[These notes are cut to fit. The whole file: /data/attachments/m1/notes.md. Read it for what is left out.]')).toBe(true)
  })

  it('says how much each cut leaves out, to the byte', () => {
    const body = lines('decision', 400)
    const out = boundNotes(`## Decisions\n\n${body}`, 4096)
    const left = Number(/\[… ([\d,]+) bytes/.exec(out)![1].replace(/,/g, ''))
    const kept = out.split('\n').filter((l) => l.startsWith('- decision'))
    expect(left).toBe(bytes(body) - bytes(kept.join('\n')) - 1)
    expect(out).toContain(`The whole file: ${NOTES_FILE}.`)
  })

  it('cuts inside one line longer than the room, at whole characters', () => {
    const out = boundNotes(`## State\n\n${'é'.repeat(20_000)}`, 2048)
    expect(bytes(out)).toBeLessThanOrEqual(2048)
    expect(out).not.toContain('\uFFFD')
    expect(out).toContain('é'.repeat(200))
  })

  it('never passes the bound, whatever the shape', () => {
    for (const max of [1024, 2048, 4096, NOTES_AFTER_COMPACTION_MAX])
      for (const n of [1, 3, 9]) {
        const notes = Array.from({ length: n }, (_, i) => `## Part ${i}\n\n${lines(`part${i}`, 50 * (i + 1) * (i + 1))}`).join('\n\n')
        const out = boundNotes(notes, max, null)
        if (bytes(notes) > max) expect(bytes(out), `${n} sections in ${max}`).toBeLessThanOrEqual(max)
        else expect(out).toBe(notes)
      }
  })
})
