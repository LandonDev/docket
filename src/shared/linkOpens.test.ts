import { describe, expect, it } from 'vitest'
import { computerSlug, folderOpens, readsAsText, systemOpens, wayOf } from './linkOpens'

describe('what a click may hand to the system', () => {
  it.each([
    'Docket.app', 'setup.command', 'run.sh', 'x.terminal', 'x.tool', 'x.workflow', 'x.action', 'x.scpt', 'x.scptd', 'x.applescript', 'x.pkg', 'x.mpkg', 'x.dmg', 'x.prefPane',
    'x.webloc', 'x.inetloc', 'x.fileloc', 'x.url', 'x.lnk', 'x.desktop', 'x.exe', 'x.msi', 'x.bat', 'x.cmd', 'x.com', 'x.scr', 'x.ps1', 'x.vbs', 'x.js', 'x.jse', 'x.wsf', 'x.hta', 'x.msc',
    'x.reg', 'x.jar', 'x.jnlp', 'x.AppImage', 'x.deb', 'x.rpm', 'x.run', 'x.py', 'x.rb', 'x.pl', 'x.mobileconfig', 'x.vsix', 'x.docm', 'x.xlsm', 'x.pptm', 'tool', 'report.pdf.command', '.command', 'x.unheard-of',
  ])('never %s', (name) => expect(systemOpens(`/Users/me/${name}`)).toBe(false))
  it.each(['Budget.xlsx', 'a b.PDF', 'deck.pptx', 'letter.docx', 'page.html', 'pictures.zip', 'C:\\Users\\me\\Budget.xlsx'])('%s opens', (name) => expect(systemOpens(name)).toBe(true))
  it('points at a folder that may be a package, and opens a plain one', () => {
    expect(folderOpens('/Users/me/Docket model test pages/')).toBe(true)
    expect(folderOpens('/Users/me/.config')).toBe(true)
    for (const name of ['Docket.app', 'Build.workflow', 'Photos.photoslibrary']) expect(folderOpens(`/Users/me/${name}`)).toBe(false)
  })
})

describe('where a file click leads', () => {
  it('shows code, text and media in Docket, and gives a document to its app', () => {
    for (const name of ['a.ts', 'run.sh', 'notes.md', 'data.json', 'shot.png', 'clip.mp4', 'Makefile', '.gitignore', 'LICENSE']) expect(wayOf(name), name).toBe('view')
    for (const name of ['Budget.xlsx', 'letter.docx', 'a.pdf', 'pack.zip', 'x.command', 'x.app', 'x.terminal']) expect(wayOf(name), name).toBe('app')
    for (const name of ['tool', 'x.bin']) expect(wayOf(name), name).toBe('ask')
  })
  it('reads a page as code in a project or at a line, and looks at it anywhere else', () => {
    expect(wayOf('/tmp/index.html')).toBe('app')
    expect(wayOf('/repo/index.html', { inProject: true })).toBe('view')
    expect(wayOf('/tmp/index.html', { line: 4 })).toBe('view')
  })
  it('tells text from bytes', () => {
    expect(readsAsText(new TextEncoder().encode('#!/bin/sh\n'))).toBe(true)
    expect(readsAsText(new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0]))).toBe(false)
  })
})

it('says a computer as an address does', () => {
  expect(computerSlug('Landon’s Mac mini')).toBe('landons-mac-mini')
  expect(computerSlug('MacBook Pro')).toBe('macbook-pro')
})
