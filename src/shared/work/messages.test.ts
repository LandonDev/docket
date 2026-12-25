import { describe, expect, it } from 'vitest'
import { fileMarkers, serviceState, staleOf, type ChatSourceState } from './messages'

/** The messages pillar's pure rules: what is chat, when a source is stale, the sync line's words, and the folded file names. */

const now = new Date(2026, 10, 23, 15, 0).getTime()
const MIN = 60_000
const HOUR = 60 * MIN
const src = (kind: ChatSourceState['kind'], over: Partial<ChatSourceState> = {}): ChatSourceState => ({ kind, label: kind, status: 'ok', lastSyncAt: now - MIN, ...over })
const nov3 = new Date(2026, 10, 3, 9).getTime()
const nov16 = new Date(2026, 10, 16, 20).getTime()

describe('stale', () => {
  it('is an error, a silence past the source’s limit, or a source never heard from', () => {
    expect(staleOf(src('slack'), now)).toBe(false)
    expect(staleOf(src('slack', { status: 'error' }), now)).toBe(true)
    // The box's readers check in each minute: fifteen minutes of silence is stale.
    expect(staleOf(src('slack', { lastSyncAt: now - 14 * MIN }), now)).toBe(false)
    expect(staleOf(src('discord', { lastSyncAt: now - 16 * MIN }), now)).toBe(true)
    // A desktop sleeps at night: a day and a half.
    expect(staleOf(src('imessage', { lastSyncAt: now - 35 * HOUR }), now)).toBe(false)
    expect(staleOf(src('teams', { lastSyncAt: now - 37 * HOUR }), now)).toBe(true)
    expect(staleOf(src('slack', { lastSyncAt: undefined }), now)).toBe(true)
    // A check-in counts as being heard from, whether or not the watermark moved.
    expect(staleOf(src('slack', { lastSyncAt: now - HOUR, reportedAt: now - MIN }), now)).toBe(false)
  })

  it('judges a service by its freshest row, so a channel that never synced does not make a reading workspace stale', () => {
    const rows = [src('discord', { status: 'idle', lastSyncAt: undefined }), src('discord', { lastSyncAt: now - MIN })]
    expect(serviceState(rows, 'discord', now)).toEqual({ stale: false, heard: now - MIN })
    expect(serviceState([src('discord', { status: 'idle', lastSyncAt: undefined }), src('discord', { lastSyncAt: nov3 })], 'discord', now)).toEqual({ stale: true, heard: nov3 })
    expect(serviceState([src('discord'), src('discord', { status: 'error' })], 'discord', now)?.stale).toBe(true)
    expect(serviceState(rows, 'slack', now)).toBeNull()
  })
})

describe('folded file names', () => {
  it('leaves the words alone until the files are listed', () => {
    expect(fileMarkers('See this [file: venue.png]', [])).toBe('See this [file: venue.png]')
  })

  it('takes out what each reader folded in, and nothing anyone wrote', () => {
    expect(fileMarkers('See this [file: venue.png]', [{ name: 'venue.png' }])).toBe('See this')
    expect(fileMarkers('[file: a.png]\n[file: b (1).pdf]', [{ name: 'a.png' }, { name: 'b (1).pdf' }])).toBe('')
    // A name he typed himself, with no marker, stays.
    expect(fileMarkers('venue.png is the one\n[file: venue.png]', [{ name: 'venue.png' }])).toBe('venue.png is the one')
    // Discord folds the name and its address on a line of its own.
    expect(fileMarkers('New map\nmap.png https://cdn.example/1/map.png', [{ name: 'map.png' }])).toBe('New map')
    expect(fileMarkers('map.png https://cdn.example/1/map.png', [{ name: 'map.png' }])).toBe('')
    // A text that is only its attachment.
    expect(fileMarkers('Sent an attachment: IMG_2041.heic', [{ name: 'IMG_2041.heic' }])).toBe('')
    expect(fileMarkers('Sent an attachment: IMG_2041.heic, notes.pdf', [{ name: 'IMG_2041.heic' }])).toBe('Sent an attachment: IMG_2041.heic, notes.pdf')
  })

  it("cuts only the tail a reader added, never the same text typed in the words", () => {
    expect(fileMarkers('Use the literal [file: spec.pdf] in the parser test [file: spec.pdf]', [{ name: 'spec.pdf' }])).toBe('Use the literal [file: spec.pdf] in the parser test')
    expect(fileMarkers('Post map.png https://cdn.example/x here\nmap.png https://cdn.example/1/map.png', [{ name: 'map.png' }])).toBe('Post map.png https://cdn.example/x here')
    // Two files, each cut once, whatever order the reader added them in.
    expect(fileMarkers('Both [file: b.png] [file: a.png]', [{ name: 'a.png' }, { name: 'b.png' }])).toBe('Both')
    expect(fileMarkers('Hi\nSent an attachment: a.png', [{ name: 'a.png' }])).toBe('Hi\nSent an attachment: a.png')
  })
})
