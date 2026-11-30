import { describe, expect, it } from 'vitest'
import { guestRefusal } from '../contract-work-guests'
import { defaultDownloads, downloadedWords, downloadName, downloadsFor, downloadsRefusal } from './guestDownloads'

describe('guest downloads', () => {
  it('start with every format of the kind, and with none in the Purdue workspace', () => {
    expect(defaultDownloads('doc', 'life')).toEqual(['docx', 'pdf', 'md'])
    expect(defaultDownloads('sheet', null)).toEqual(['xlsx', 'csv', 'pdf'])
    expect(defaultDownloads('doc', 'purdue')).toEqual([])
    expect(defaultDownloads('sheet', 'purdue')).toEqual([])
  })

  it("keep only the kind's formats, each once, in its order", () => {
    expect(downloadsFor('doc', ['md', 'xlsx', 'docx', 'md'])).toEqual(['docx', 'md'])
    expect(downloadsFor('sheet', null)).toEqual([])
  })

  it("refuse downloads on a project's link and a format another kind offers; none is always fine", () => {
    expect(downloadsRefusal('projects', ['pdf'])).toBe('A project link takes no downloads.')
    expect(downloadsRefusal('projects', [])).toBeNull()
    expect(downloadsRefusal('docs', ['xlsx'])).toBe('A document downloads as Word, PDF or Markdown.')
    expect(downloadsRefusal('sheets', ['md'])).toBe('A sheet downloads as Excel, CSV or PDF.')
    expect(downloadsRefusal('sheets', ['csv', 'pdf'])).toBeNull()
    const at = Date.now() + 2 * 60 * 60_000
    expect(guestRefusal({ source: { at: 'lifeos', table: 'projects', id: 'p1' }, role: 'view', expiresAt: at, downloads: ['pdf'] })).toBe('A project link takes no downloads.')
    expect(guestRefusal({ source: { at: 'file', host: 'h', path: '/w/Plan.tcdoc' }, role: 'view', expiresAt: at, downloads: ['docx', 'md'] })).toBeNull()
  })

  it('name the file for a disk and say the last download in his words', () => {
    expect(downloadName('Run of show', 'docx')).toBe('Run of show.docx')
    expect(downloadName('Q1/Q2: "plan".tcsheet', 'csv', 'Week 1')).toBe('Q1 Q2 plan - Week 1.csv')
    expect(downloadName('  ', 'pdf')).toBe('Document.pdf')
    expect(downloadedWords('pdf', 'Dec 1')).toBe('downloaded as PDF Dec 1')
  })
})
