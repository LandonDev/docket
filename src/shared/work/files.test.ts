import { describe, expect, it } from 'vitest'
import { CANVAS_KINDS, ContextChipSchema } from './canvas'
import { LIBRARY_CAN, placesIn, vmCanOf } from './filePlaces'
import {
  deleteAsk,
  makeRows,
  audienceOf,
  canDo,
  chipsOf,
  FILE_CHIPS_MOST,
  fileChipOf,
  NO_FOLDER_CHIPS,
  TOO_MANY_FILES,
  compareEntries,
  compareNames,
  COPY_ACROSS_MAX,
  dateGroupOf,
  ENTRY_KINDS,
  extOf,
  extsOfCanvas,
  extsOfKind,
  FILE_VERBS,
  freeName,
  groupEntries,
  isHome,
  kindOfEntry,
  nameProblem,
  placeKey,
  questionFor,
  refKey,
  refusal,
  seatOf,
  SEATS_FULL,
  threadCanvasOf,
  sortEntries,
  splitName,
  type FileEntry,
  type FilePlace,
  type FileVerb,
  copiesOut,
  treeRefusal,
  treeWords
} from './files'

/** The Files place's grammar (files.ts): the kind table, keys, names, order, and the verbs table with each refusal's sentence. */

const ALL: FileVerb[] = [...FILE_VERBS]
const place = (over: Partial<FilePlace> & Pick<FilePlace, 'id' | 'kind'>): FilePlace => ({ name: over.id, host: 'The box', env: 'env_box', shared: false, can: ALL, state: { state: 'ok' }, root: { at: 'place', id: over.id }, ...over })
const FOLDER = place({ id: 'folder', kind: 'folder', name: 'Purdue Esports' })
const LIFEOS = place({ id: 'lifeos', kind: 'lifeos', name: 'LifeOS', host: '', can: ['make', 'rename', 'move'] })
const TEAMS = place({ id: 'mac~1', kind: 'teams', name: 'Esports Staff', host: 'MacBook', env: 'env_mac', shared: true, can: ['make', 'upload', 'rename', 'move', 'copy'], group: 'Esports Staff' })
const ONEDRIVE = place({ id: 'mac~2', kind: 'onedrive', name: 'My OneDrive', host: 'MacBook', env: 'env_mac', shared: true, can: ['make', 'upload', 'rename', 'move', 'copy'] })
const DRIVE = place({ id: 'drive:a@b.c', kind: 'drive', name: 'a@b.c', host: '', can: ['make', 'rename', 'move', 'trash', 'restore'] })
const R_DRIVE = place({ id: 'pc~r', kind: 'teams', name: 'Esports', host: 'Purdue PC', env: 'env_pc', shared: true, can: [...LIBRARY_CAN], bin: false, root: { at: 'file', host: 'env_pc', path: 'R:\\Esports' } })
const VM = place({ id: 'box~vm', kind: 'teams', name: 'RecWell', host: 'Windows VM', shared: true, can: [], vm: true })
const MAIL = place({ id: 'mail', kind: 'mail', name: 'From mail', can: [] })
const TRASH = place({ id: 'trash', kind: 'trash', name: 'Trash', can: ['restore', 'purge'] })
const FILE: Pick<FileEntry, 'name' | 'kind' | 'size' | 'state' | 'shared'> = { name: 'Spring budget.xlsx', kind: 'sheet', size: 1200 }

describe('the one kind table', () => {
  it('reads the name first, and the type only for a name with no extension', () => {
    expect(kindOfEntry('Q3 Budget.XLSX', 'application/octet-stream')).toEqual({ kind: 'sheet', canvas: 'sheet' })
    expect(kindOfEntry('export.csv', 'application/vnd.ms-excel')).toEqual({ kind: 'sheet', canvas: 'sheet' })
    expect(kindOfEntry('main.ts', 'video/mp2t')).toEqual({ kind: 'text', canvas: 'file' })
    expect(kindOfEntry('scan', 'application/pdf')).toEqual({ kind: 'pdf', canvas: 'pdf' })
    expect(kindOfEntry('IMG_0042', 'image/heic')).toEqual({ kind: 'picture', canvas: 'media' })
    expect(kindOfEntry('clip', 'video/quicktime')).toEqual({ kind: 'video', canvas: 'media' })
    expect(kindOfEntry('call.m4a')).toEqual({ kind: 'audio', canvas: 'meeting' })
    expect(kindOfEntry('archive.zip', 'application/zip')).toEqual({ kind: 'archive', canvas: 'file' })
    expect(kindOfEntry('notes', 'text/plain')).toEqual({ kind: 'text', canvas: 'file' })
    expect(kindOfEntry('Makefile')).toEqual({ kind: 'other', canvas: null })
    expect(kindOfEntry('thing.xyz')).toEqual({ kind: 'other', canvas: null })
    expect(kindOfEntry('', 'application/vnd.google-apps.spreadsheet')).toEqual({ kind: 'sheet', canvas: 'sheet' })
    expect(kindOfEntry('', 'application/vnd.google-apps.folder')).toEqual({ kind: 'folder', canvas: null })
  })

  it('gives text and archives to the file kind, and seats in a tab what has no viewer of its own', () => {
    for (const name of ['README.md', 'notes.txt', 'plan.markdown', 'main.ts', 'data.json']) expect(kindOfEntry(name)).toEqual({ kind: 'text', canvas: 'file' })
    // Every file opens in a Files tab: its kind's viewer, else the file kind.
    expect(['Budget.xlsx', 'scan.pdf', 'README.md', 'bundle.zip', 'macro.xlsb', 'logo.svg', 'Makefile', 'thing.xyz'].map((n) => seatOf(n))).toEqual(['sheet', 'pdf', 'file', 'file', 'file', 'file', 'file', 'file'])
    // Beside a thread only what it always opened: text he writes as a document, and nothing else the file kind shows.
    expect(['README.md', 'notes.txt', 'plan.markdown', 'main.ts', 'bundle.zip', 'Makefile', 'Budget.xlsx', 'macro.xlsb'].map((n) => threadCanvasOf(n))).toEqual(['document', 'document', 'document', null, null, null, 'sheet', null])
    expect(threadCanvasOf('notes', 'text/plain')).toBeNull()
    for (const name of ['macro.xlsb', 'form.docm']) expect(kindOfEntry(name).canvas).toBeNull()
    expect(kindOfEntry('macro.xlsb').kind).toBe('sheet')
    // An .xls, an .ods and a .tsv are the sheet kind's: it opens each as an Excel copy (sheets/formatsIn.ts).
    for (const name of ['old.xls', 'plan.ODS', 'scores.tsv']) expect(kindOfEntry(name)).toEqual({ kind: 'sheet', canvas: 'sheet' })
    expect(['old.xls', 'scores.tsv'].map((n) => [seatOf(n), threadCanvasOf(n)])).toEqual([['sheet', 'sheet'], ['sheet', 'sheet']])
    for (const ext of ['ppt', 'pps', 'ppsx', 'odp', 'key']) expect(kindOfEntry(`Talk.${ext.toUpperCase()}`)).toEqual({ kind: 'deck', canvas: 'slides' })
  })

  it('reads a hidden file as a name with no extension', () => {
    expect(extOf('.gitignore')).toBe('')
    expect(extOf('C:\\Users\\tcuser\\OneDrive\\Budget.final.XLSX')).toBe('xlsx')
    expect(extOf('/a.b/c')).toBe('')
  })

  it('answers only kinds that exist, and lists a kind\'s extensions', () => {
    for (const kind of ENTRY_KINDS) for (const ext of extsOfKind(kind)) expect(kindOfEntry(`f.${ext}`).kind).toBe(kind)
    for (const canvas of CANVAS_KINDS) for (const ext of extsOfCanvas(canvas)) expect(kindOfEntry(`f.${ext}`).canvas).toBe(canvas)
    expect(extsOfKind('pdf')).toEqual(['pdf'])
    expect(extsOfCanvas('slides')).toEqual(['pptx', 'ppt', 'pps', 'ppsx', 'odp', 'key'])
  })
})

describe('refKey', () => {
  it('keys a library file by its place and inner path, so two computers answer one key', () => {
    const key = placeKey('Purdue Esports', 'General')
    const mac = refKey({ at: 'file', host: 'env_mac', path: '/Users/l/Library/CloudStorage/OneDrive-SharedLibraries-P/Purdue Esports - Documents/General/Budgets/2026.xlsx' }, { key, path: '/Users/l/Library/CloudStorage/OneDrive-SharedLibraries-P/Purdue Esports - Documents/General' })
    const vm = refKey({ at: 'microsoft', host: 'env_box', app: 'excel', name: '2026.xlsx', ref: { kind: 'path', path: 'C:\\Users\\tcuser\\Purdue\\Purdue Esports - Documents\\General\\Budgets\\2026.xlsx' } }, { key, path: 'C:\\Users\\tcuser\\Purdue\\Purdue Esports - Documents\\General' })
    expect(mac).toBe('lib:purdueesportsgeneral:Budgets/2026.xlsx')
    expect(vm).toBe(mac)
  })

  it('reads the two OneDrive layouts as one place', () => {
    expect(placeKey('RecWell-TeamRecWell')).toBe(placeKey('RecWell', 'Team RecWell'))
    expect(placeKey('Purdue Esports', 'Documents')).toBe(placeKey('Purdue Esports'))
    expect(placeKey('Purdue Esports', 'Shared Documents')).toBe('purdueesports')
  })

  it('keys every other source by what names it', () => {
    expect(refKey({ at: 'file', host: 'env_box', path: '/w/a.pdf' })).toBe('file:env_box:/w/a.pdf')
    expect(refKey({ at: 'lifeos', table: 'docs', id: 'd1' })).toBe('lifeos:docs:d1')
    expect(refKey({ at: 'google', account: 'a@b.c', fileId: 'F1', mime: 'x' })).toBe('google:F1')
    expect(refKey({ at: 'drive', account: 'a@b.c', folderId: 'F2' })).toBe('google:F2')
    // Drive's `root` is every account's word for its top: the top is keyed by its account.
    expect(refKey({ at: 'drive', account: 'A@b.c', folderId: 'root' })).toBe('google:root:a@b.c')
    expect(refKey({ at: 'drive', account: 'x@y.z', folderId: 'root' })).not.toBe(refKey({ at: 'drive', account: 'a@b.c', folderId: 'root' }))
    expect(refKey({ at: 'mail', threadId: 't', messageId: 'm', partId: 'p', name: 'a.pdf' })).toBe('mail:m:p')
    expect(refKey({ at: 'microsoft', host: 'h', app: 'word', name: 'a', ref: { kind: 'url', url: 'https://x/y' } })).toBe('web:https://x/y')
    expect(refKey({ at: 'project', id: 'p1' })).toBe('project:p1')
    expect(refKey({ at: 'place', id: 'trash' })).toBe('place:trash')
    expect(refKey({ at: 'thread' })).toBe('thread')
  })
})

describe('names', () => {
  it('takes one path component and nothing a computer of his refuses', () => {
    for (const ok of ['Budget 2026.xlsx', 'Résumé (final).docx', '.env', 'a']) expect(nameProblem(ok), ok).toBeNull()
    for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a:b', 'what?', 'x*', '"q"', '<a>', 'a|b', 'line\nbreak', 'nul\u0000', 'trailing.', 'trailing ', ' leading', 'CON', 'con.txt', 'LPT1', 'aux.tar.gz', 'x'.repeat(201)])
      expect(nameProblem(bad), JSON.stringify(bad)).not.toBeNull()
    expect(nameProblem('a/b')).toBe('A name cannot hold /')
  })

  it('splits a name at its last dot, never at a leading one', () => {
    expect(splitName('Budget.final.xlsx')).toEqual({ stem: 'Budget.final', ext: '.xlsx' })
    expect(splitName('Events')).toEqual({ stem: 'Events', ext: '' })
    expect(splitName('.env')).toEqual({ stem: '.env', ext: '' })
  })

  it('finds a free name: the name, then 2, 3 before the extension', () => {
    const taken = new Set(['Untitled document.docx', 'Untitled document 2.docx'])
    expect(freeName('Untitled sheet.xlsx', (n) => taken.has(n))).toBe('Untitled sheet.xlsx')
    expect(freeName('Untitled document.docx', (n) => taken.has(n))).toBe('Untitled document 3.docx')
    expect(freeName('Events', (n) => n === 'Events')).toBe('Events 2')
  })

  it('names a file put back beside one of its name "(restored)"', () => {
    const taken = new Set(['Plan.docx'])
    expect(freeName('Plan.docx', (n) => taken.has(n), ' (restored)')).toBe('Plan (restored).docx')
    taken.add('Plan (restored).docx')
    expect(freeName('Plan.docx', (n) => taken.has(n), ' (restored)')).toBe('Plan (restored) 2.docx')
    expect(freeName('Free.docx', (n) => taken.has(n), ' (restored)')).toBe('Free.docx')
  })
})

describe('order', () => {
  const e = (name: string, over: Partial<FileEntry> = {}) => ({ name, kind: 'document' as const, changed: 0, size: 0, ...over })
  it('orders names as a finder does: case-blind, numbers by value, and never calls two different names equal', () => {
    expect(['Budget 10', 'budget 2', 'Agenda', 'Budget 1'].sort(compareNames)).toEqual(['Agenda', 'Budget 1', 'budget 2', 'Budget 10'])
    expect(compareNames('a', 'A')).not.toBe(0)
    expect(compareNames('a', 'a')).toBe(0)
  })

  it('puts folders first whichever way the sort runs, then sorts, then breaks a tie by name', () => {
    const rows = [e('b.docx', { changed: 5, size: 10 }), e('Zeta', { kind: 'folder' }), e('a.docx', { changed: 9, size: 10 }), e('Alpha', { kind: 'folder' })]
    expect(sortEntries(rows).map((r) => r.name)).toEqual(['Alpha', 'Zeta', 'a.docx', 'b.docx'])
    expect(sortEntries(rows, { by: 'name', dir: 'desc' }).map((r) => r.name)).toEqual(['Zeta', 'Alpha', 'b.docx', 'a.docx'])
    expect(sortEntries(rows, { by: 'changed', dir: 'desc' }).map((r) => r.name)).toEqual(['Alpha', 'Zeta', 'a.docx', 'b.docx'])
    expect(sortEntries(rows, { by: 'size', dir: 'desc' }).map((r) => r.name)).toEqual(['Alpha', 'Zeta', 'a.docx', 'b.docx'])
    expect(sortEntries([e('b.pdf', { kind: 'pdf' }), e('a.xlsx', { kind: 'sheet' }), e('c.docx')], { by: 'kind', dir: 'asc' }).map((r) => r.name)).toEqual(['c.docx', 'b.pdf', 'a.xlsx'])
  })

  it('is a total order: two rows compare equal only when they are the same name', () => {
    expect(compareEntries(e('a', { changed: 1 }), e('b', { changed: 1 }), { by: 'changed', dir: 'desc' })).toBeLessThan(0)
    expect(compareEntries(e('a'), e('a'))).toBe(0)
  })

  it('groups by kind in the kinds\' order, by date newest first, by project with none last', () => {
    const now = new Date(2026, 10, 23, 15, 0).getTime()
    const day = 24 * 60 * 60 * 1000
    const rows = [e('old.pdf', { kind: 'pdf', changed: now - 90 * day }), e('today.docx', { changed: now - 60_000, project: { id: 'p', name: 'Spring LAN' } }), e('week.xlsx', { kind: 'sheet', changed: now - 3 * day }), e('none.txt', { kind: 'text' })]
    expect(groupEntries(rows, 'none')).toEqual([{ label: '', entries: rows }])
    expect(groupEntries(rows, 'kind').map((g) => [g.label, g.entries.map((r) => r.name)])).toEqual([['Document', ['today.docx']], ['Sheet', ['week.xlsx']], ['PDF', ['old.pdf']], ['Text', ['none.txt']]])
    expect(groupEntries(rows, 'date', now).map((g) => g.label)).toEqual(['Today', 'Previous 7 days', 'Earlier'])
    expect(groupEntries(rows, 'project').map((g) => g.label)).toEqual(['Spring LAN', 'No project'])
    expect(dateGroupOf(now - day, now)).toBe('Yesterday')
    expect(dateGroupOf(now - 20 * day, now)).toBe('Previous 30 days')
    expect(dateGroupOf(undefined, now)).toBe('Earlier')
  })
})

describe('the verbs table', () => {
  it('does every verb at once in the workspace\'s own folder', () => {
    for (const verb of ALL) expect(refusal(FOLDER, verb, FILE), verb).toBeNull()
    expect(questionFor(FOLDER, 'trash', FILE)).toBeNull()
    expect(questionFor(FOLDER, 'copy', FILE, FOLDER)).toBeNull()
  })

  it('renames and moves within a shared place at once: it is his own hand', () => {
    for (const verb of ['rename', 'move', 'make', 'upload'] as const) expect(refusal(TEAMS, verb, FILE), verb).toBeNull()
    expect(refusal(TEAMS, 'move', FILE, TEAMS)).toBeNull()
    expect(questionFor(TEAMS, 'rename', FILE)).toBeNull()
    expect(questionFor(TEAMS, 'move', FILE, TEAMS)).toBeNull()
  })

  it('asks once before a copy or a move lands where others can open it', () => {
    expect(refusal(FOLDER, 'copy', FILE, TEAMS)).toBeNull()
    expect(questionFor(FOLDER, 'copy', FILE, TEAMS)).toBe('Copy to Esports Staff? Everyone in that team can open it.')
    expect(questionFor(FOLDER, 'move', FILE, TEAMS)).toBe('Move to Esports Staff? Everyone in that team can open it.')
    expect(questionFor(FOLDER, 'copy', FILE, ONEDRIVE)).toBe('Copy to My OneDrive? Whoever you shared that folder with can open it.')
    expect(audienceOf(DRIVE)).toBe('Whoever that folder is shared with can open it.')
  })

  it('copies out of a shared place into the workspace\'s folder by his switch on that place, a copy only, never a move', () => {
    // Off: the copy names the switch and where it is; a move says what it always said.
    expect(refusal(TEAMS, 'copy', FILE, FOLDER)).toEqual({ text: 'Copying out of Esports Staff is off. The owner can turn it on in Settings → Work → Files → Esports Staff.' })
    expect(refusal(R_DRIVE, 'copy', FILE, FOLDER)).toEqual({ text: 'Copying out of R: Esports is off. The owner can turn it on in Settings → Work → Files → R: Esports.' })
    expect(refusal(ONEDRIVE, 'move', FILE, FOLDER)).toEqual({ text: 'Files of My OneDrive are copied out, never moved, and copying out of it is off. The owner can turn it on in Settings → Work → Files → My OneDrive.', press: 'open-here' })
    expect(refusal(R_DRIVE, 'move', FILE, FOLDER)).toEqual({ text: 'Files of R: Esports are copied out, never moved, and copying out of it is off. The owner can turn it on in Settings → Work → Files → R: Esports.', press: 'open-here' })
    // On (every place's default): a copy goes, on this computer or from another one up to the copy's own bound; a move never.
    const on = <T extends FilePlace>(p: T): T => ({ ...p, copyOut: true })
    expect(refusal(on(TEAMS), 'copy', FILE, FOLDER)).toBeNull()
    expect(refusal(on(R_DRIVE), 'copy', FILE, FOLDER)).toBeNull()
    expect(refusal(on(R_DRIVE), 'copy', { ...FILE, size: 90 * 1024 * 1024 }, FOLDER)).toEqual({ text: 'This file is over 48 MB, too big to copy from Purdue PC.' })
    expect(refusal(on(R_DRIVE), 'move', FILE, FOLDER)).toEqual({ text: 'Files of R: Esports are copied out, never moved: copy it instead.' })
    // Only into the workspace's own folder: LifeOS, Drive and the Windows VM each say why not.
    expect(refusal(on(TEAMS), 'copy', FILE, LIFEOS)).toEqual({ text: 'Only a LifeOS document lives in LifeOS. Make one there instead.', press: 'open-here' })
    expect(refusal(on(TEAMS), 'copy', FILE, DRIVE)).toEqual({ text: 'Files cannot go into Google Drive from here yet. Add it in Google Drive.', press: 'open-here' })
    expect(refusal(on(VM), 'copy', FILE, FOLDER)).toEqual({ text: 'Files in the Windows VM cannot go to another place yet. Open it there.', press: 'open-here' })
    // His window asks first, and says the copy is his.
    expect(questionFor(on(TEAMS), 'copy', FILE, FOLDER)).toBe('Keep a copy in Purdue Esports? It will not follow changes in Esports Staff.')
    expect(questionFor(TEAMS, 'copy', FILE, FOLDER)).toBeNull()
    expect(copiesOut(on(TEAMS), 'move', FOLDER)).toBe(false)
  })

  it("says why an R: drive's file stays, and leaves a copy into the job's folder to his switch (Docket's rule, not the drive's)", () => {
    // R:\Division Docs as he adds it on his Purdue PC: a folder place on a mapped drive, as filePlaces.ts makes it.
    const lib = { id: 'pc~dd', kind: 'folder', host: 'env_pc', path: 'R:\\Division Docs', team: 'Division Docs', library: null, tenant: null, channels: [], web: null, found: false } as const
    const off = placesIn({ ...lib, channels: [] }, { state: 'ok' })[0]!.place
    const docs = placesIn({ ...lib, channels: [], copyOut: true }, { state: 'ok' })[0]!.place
    expect(docs).toMatchObject({ kind: 'teams', shared: true, bin: false, copyOut: true })
    const TEAMS_PC = place({ id: 'pc~1', kind: 'teams', name: 'RecWell', host: 'Purdue PC', env: 'env_pc', shared: true, can: [...LIBRARY_CAN], group: 'RecWell' })
    const SHARED_FOLDER = { ...FOLDER, shared: true }
    // Into the workspace's own folder: a copy runs with his switch on, and names the switch with it off.
    expect(refusal(docs, 'copy', FILE, FOLDER)).toBeNull()
    expect(refusal(off, 'copy', FILE, FOLDER)).toEqual({ text: 'Copying out of R: Division Docs is off. The owner can turn it on in Settings → Work → Files → R: Division Docs.' })
    expect(refusal(docs, 'move', FILE, FOLDER)).toEqual({ text: 'Files of R: Division Docs are copied out, never moved: copy it instead.' })
    // Into a Teams library: not refused here; a thread's copy waits on the hold, his window asks.
    expect(refusal(docs, 'copy', FILE, TEAMS_PC)).toBeNull()
    // What still stays says why, never "R: Division Docs files stay in R: Division Docs."
    const why = (from: FilePlace, to: FilePlace): string | undefined => refusal(from, 'copy', FILE, to)?.text
    expect(why(docs, VM)).toBe('Files cannot go into the Windows VM yet. Open it here instead.')
    expect(why(docs, DRIVE)).toBe('Files cannot go into Google Drive from here yet. Add it in Google Drive.')
    expect(why(docs, LIFEOS)).toBe('Only a LifeOS document lives in LifeOS. Make one there instead.')
    expect(why(docs, SHARED_FOLDER)).toBe('Purdue Esports is not a Teams or OneDrive library or a network drive, so files of R: Division Docs cannot go there.')
    expect(why(SHARED_FOLDER, docs)).toBe('Purdue Esports is not a Teams or OneDrive library or a network drive, so its files cannot go to Division Docs.')
    for (const to of [VM, DRIVE, LIFEOS, SHARED_FOLDER]) expect(refusal(off, 'move', FILE, to)?.text).not.toMatch(/files stay in/)
  })

  it('lets a file go from one shared place into another of the same computer, and nothing else loosens (every pair of place kinds)', () => {
    // The owner's ruling of 2026-12-02: shared to shared on one computer is allowed (a thread's is held, his window
    // asks); out of a shared place into one only he holds stays refused; across computers is a later build.
    const PC_TEAMS = place({ id: 'pc~1', kind: 'teams', name: 'RecWell', host: 'Purdue PC', env: 'env_pc', shared: true, can: [...LIBRARY_CAN], group: 'RecWell' })
    const PC_MINE = place({ id: 'pc~2', kind: 'onedrive', name: 'My OneDrive', host: 'Purdue PC', env: 'env_pc', shared: true, can: [...LIBRARY_CAN] })
    const kinds = { FOLDER, LIFEOS, DRIVE, VM, MAIL, TRASH, R_DRIVE, PC_TEAMS, PC_MINE, TEAMS }
    const shared = new Set(['R_DRIVE', 'PC_TEAMS', 'PC_MINE', 'TEAMS'])
    const allowed: string[] = []
    for (const verb of ['copy', 'move'] as const) {
      for (const [a, from] of Object.entries(kinds)) {
        for (const [b, to] of Object.entries(kinds)) {
          if (a === b) continue
          const no = refusal(from, verb, FILE, to)
          if (!no) allowed.push(`${verb} ${a}>${b}`)
          // Never allowed out of a shared place but into another shared place (of another computer: a copy alone).
          if (from.shared && from.kind !== 'drive' && !no) expect(shared.has(a) && shared.has(b)).toBe(true)
        }
      }
    }
    expect(allowed.sort()).toEqual(
      [
        'copy FOLDER>PC_MINE', 'copy FOLDER>PC_TEAMS', 'copy FOLDER>R_DRIVE', 'copy FOLDER>TEAMS', 'copy MAIL>FOLDER',
        'copy PC_MINE>PC_TEAMS', 'copy PC_MINE>R_DRIVE', 'copy PC_TEAMS>PC_MINE', 'copy PC_TEAMS>R_DRIVE', 'copy R_DRIVE>PC_MINE', 'copy R_DRIVE>PC_TEAMS',
        // Between two computers' shared places: a copy (files/carry.ts), and a move out of a place that takes a delete.
        'copy PC_MINE>TEAMS', 'copy PC_TEAMS>TEAMS', 'copy R_DRIVE>TEAMS', 'copy TEAMS>PC_MINE', 'copy TEAMS>PC_TEAMS', 'copy TEAMS>R_DRIVE',
        'move PC_MINE>TEAMS', 'move PC_TEAMS>TEAMS', 'move R_DRIVE>TEAMS',
        'move FOLDER>PC_MINE', 'move FOLDER>PC_TEAMS', 'move FOLDER>R_DRIVE', 'move FOLDER>TEAMS',
        'move PC_MINE>PC_TEAMS', 'move PC_MINE>R_DRIVE', 'move PC_TEAMS>PC_MINE', 'move PC_TEAMS>R_DRIVE', 'move R_DRIVE>PC_MINE', 'move R_DRIVE>PC_TEAMS'
      ].sort()
    )
    // Between two computers' shared places: a file up to 1 GB and a folder go (a folder's bounds are its tree's, `treeRefusal`); a bigger file is said so.
    expect(refusal(R_DRIVE, 'copy', FILE, TEAMS)).toBeNull()
    expect(refusal(R_DRIVE, 'copy', { ...FILE, size: 90 * 1024 ** 3 }, TEAMS)).toEqual({ text: 'Spring budget.xlsx is over 1 GB, too big to copy between computers. Copy it on Purdue PC into a folder OneDrive syncs there.' })
    expect(refusal(R_DRIVE, 'copy', { name: 'Rosters', kind: 'folder' }, TEAMS)).toBeNull()
    expect(refusal(R_DRIVE, 'move', FILE, TEAMS)).toBeNull()
    expect(refusal(R_DRIVE, 'move', { name: 'Rosters', kind: 'folder' }, TEAMS)).toBeNull()
    // A place that takes no delete moves nothing out, to another computer either.
    expect(refusal(TEAMS, 'move', FILE, R_DRIVE)).toEqual({ text: 'Nothing can be moved in Esports Staff from here.' })
    expect(refusal(R_DRIVE, 'move', FILE, VM)).toEqual({ text: 'Files cannot go into the Windows VM yet. Open it here instead.', press: 'open-here' })
    expect(refusal(VM, 'copy', FILE, R_DRIVE)).toEqual({ text: 'Files in the Windows VM cannot go to another place yet. Open it there.', press: 'open-here' })
    // With his switch on for every place, the one thing more allowed is a copy out into the workspace's folder.
    const loose: string[] = []
    for (const verb of ['copy', 'move'] as const) {
      for (const [a, from] of Object.entries(kinds)) {
        for (const [b, to] of Object.entries(kinds)) {
          if (a !== b && !refusal({ ...from, copyOut: true }, verb, FILE, to) && refusal(from, verb, FILE, to)) loose.push(`${verb} ${a}>${b}`)
        }
      }
    }
    expect(loose.sort()).toEqual(['copy PC_MINE>FOLDER', 'copy PC_TEAMS>FOLDER', 'copy R_DRIVE>FOLDER', 'copy TEAMS>FOLDER'])
  })

  it('calls a mapped drive by its own name, says who can open it, and says before a move that its delete there is for good', () => {
    expect(audienceOf(R_DRIVE, true)).toBe('Everyone with access to R: Esports can open it.')
    expect(audienceOf(R_DRIVE)).toBe('Everyone with access to that drive can open it.')
    expect(audienceOf({ ...R_DRIVE, name: 'Esports', root: { at: 'file', host: 'env_pc', path: '\\\\fs1\\Esports' } }, true)).toBe('Everyone with access to Esports can open it.')
    const PC_TEAMS = place({ id: 'pc~1', kind: 'teams', name: 'RecWell', host: 'Purdue PC', env: 'env_pc', shared: true, can: [...LIBRARY_CAN], group: 'RecWell' })
    expect(questionFor(R_DRIVE, 'move', FILE, PC_TEAMS)).toBe('Move to RecWell? Everyone in that team can open it. R: has no bin: once the copy is checked, Spring budget.xlsx is deleted from R: for good.')
    expect(questionFor(R_DRIVE, 'copy', FILE, PC_TEAMS)).toBe('Copy to RecWell? Everyone in that team can open it.')
  })

  it('deletes where others see it once the place carries out its bin, asking first; a place with no bin to reach says where to delete', () => {
    // A place that cannot reach its bin (a VM helper without the verb) still says where to delete it.
    expect(refusal(TEAMS, 'trash', FILE)).toEqual({ text: 'Delete it in Teams.', press: 'open-web' })
    expect(refusal(ONEDRIVE, 'trash', FILE)).toEqual({ text: 'Delete it in OneDrive.', press: 'open-web' })
    const binned = { ...TEAMS, can: [...TEAMS.can, 'trash' as const] }
    expect(refusal(binned, 'trash', FILE)).toBeNull()
    expect(questionFor(binned, 'trash', FILE)).toBe('Delete for everyone?')
    // A Drive file others can open is a shared file in a place that is otherwise his own.
    expect(questionFor(DRIVE, 'trash', { ...FILE, shared: true })).toBe('Delete for everyone?')
    expect(questionFor(DRIVE, 'trash', FILE)).toBeNull()
  })

  it('gives a library on a disk the delete (its computer\'s own bin), and a VM place the delete where its helper recycles', () => {
    expect(LIBRARY_CAN).toContain('trash')
    // A library on a disk takes an upload on his press; the VM's helper writes none yet.
    expect(LIBRARY_CAN).toContain('upload')
    expect(vmCanOf(['files.outcome', 'files.mkdir', 'files.write', 'files.rename', 'files.move', 'files.recycle'])).not.toContain('upload')
    expect(vmCanOf(['files.outcome', 'files.recycle'])).toEqual(['trash'])
    expect(vmCanOf(['files.recycle'])).toEqual([])
  })

  it('names what a delete takes and who can open it, by the team, in its one question', () => {
    expect(deleteAsk({ ...TEAMS, group: 'Sport Programs', name: 'Esports' }, ['Testing.pptx'])).toEqual({ title: 'Delete Testing.pptx for everyone?', body: 'Everyone in Sport Programs can open it.' })
    expect(deleteAsk(TEAMS, ['a.txt', 'b.txt', 'c.txt'])).toEqual({ title: 'Delete 3 items for everyone?', body: 'Everyone in Esports Staff can open them.' })
    expect(deleteAsk(ONEDRIVE, ['Plan.docx'])).toEqual({ title: 'Delete Plan.docx for everyone?', body: 'Whoever you shared My OneDrive with can open it.' })
  })

  it('moves across his own places as a copy, and only where the source can go to Trash', () => {
    const other = place({ id: 'mac~folder', kind: 'folder', name: 'Old workspace', env: 'env_mac', host: 'MacBook' })
    expect(refusal(FOLDER, 'move', FILE, other)).toBeNull()
    expect(refusal({ ...FOLDER, can: ['make', 'copy'] }, 'move', FILE, other)).toEqual({ text: 'Nothing can be moved in Purdue Esports from here.' })
    expect(refusal(FOLDER, 'copy', FILE, { ...other, can: [] })).toEqual({ text: 'Nothing can be copied in Old workspace from here.' })
  })

  it('keeps a LifeOS document in LifeOS, and lets nothing else in', () => {
    expect(refusal(LIFEOS, 'move', FILE, FOLDER)).toEqual({ text: 'A LifeOS document lives in LifeOS. Export a copy instead.', press: 'export' })
    expect(refusal(LIFEOS, 'copy', FILE, FOLDER)).toEqual({ text: 'A LifeOS document lives in LifeOS. Export a copy instead.', press: 'export' })
    expect(refusal(FOLDER, 'copy', FILE, LIFEOS)).toEqual({ text: 'Only a LifeOS document lives in LifeOS. Make one there instead.' })
    expect(refusal(LIFEOS, 'move', FILE, LIFEOS)).toBeNull()
    expect(refusal(LIFEOS, 'rename', FILE)).toBeNull()
  })

  it('refuses a LifeOS delete until LifeOS can put a document back', () => {
    expect(refusal(LIFEOS, 'trash', FILE)).toEqual({ text: 'LifeOS cannot put a document back yet. Delete it in LifeOS.' })
    expect(refusal({ ...LIFEOS, can: [...LIFEOS.can, 'trash', 'restore'] }, 'trash', FILE)).toBeNull()
  })

  it('keeps a Google file in Google Drive', () => {
    expect(refusal(DRIVE, 'copy', FILE, FOLDER)).toEqual({ text: 'A Google file lives in Google Drive. Export a copy instead.', press: 'export' })
    expect(refusal(FOLDER, 'move', FILE, DRIVE)).toEqual({ text: 'A Google file lives in Google Drive. Export a copy instead.', press: 'export' })
    expect(refusal(DRIVE, 'trash', FILE)).toBeNull()
    expect(refusal(DRIVE, 'rename', FILE)).toBeNull()
  })

  it('refuses a file over 48 MB from another computer, and copies one of any size on the same computer', () => {
    const big = { ...FILE, size: COPY_ACROSS_MAX + 1 }
    const mac = place({ id: 'mac~f', kind: 'folder', name: 'Scratch', host: 'MacBook', env: 'env_mac' })
    expect(refusal(mac, 'copy', big, FOLDER)).toEqual({ text: 'This file is over 48 MB, too big to copy from MacBook.' })
    expect(refusal(mac, 'copy', { ...FILE, size: COPY_ACROSS_MAX }, FOLDER)).toBeNull()
    expect(refusal(FOLDER, 'copy', big, place({ id: 'other', kind: 'folder', name: 'Other' }))).toBeNull()
  })

  it('takes no change in a place whose computer is out of reach, at either end', () => {
    const gone = { ...TEAMS, state: { state: 'unreachable' as const } }
    for (const verb of ALL) expect(refusal(gone, verb, FILE), verb).toEqual({ text: 'MacBook is out of reach.', press: 'retry' })
    expect(refusal(FOLDER, 'copy', FILE, gone)).toEqual({ text: 'MacBook is out of reach.', press: 'retry' })
    expect(refusal({ ...LIFEOS, state: { state: 'unreachable' } }, 'rename', FILE)).toEqual({ text: 'LifeOS is out of reach.', press: 'retry' })
  })

  it('never renames, moves or deletes a file a thread is writing in', () => {
    const busy = { ...FILE, state: { is: 'writing' as const } }
    for (const verb of ['rename', 'move', 'trash'] as const) expect(refusal(FOLDER, verb, busy), verb).toEqual({ text: 'A thread is writing in this file. Try when it is done.' })
    expect(refusal(FOLDER, 'copy', busy, FOLDER)).toBeNull()
  })

  it('reads a mail\'s file only: Keep copies it to the workspace\'s folder, and every other verb says so', () => {
    expect(refusal(MAIL, 'copy', FILE, FOLDER)).toBeNull()
    for (const verb of ['rename', 'move', 'trash', 'make', 'upload'] as const) expect(refusal(MAIL, verb, FILE), verb).toEqual({ text: "A mail's file is read only. Keep it first.", press: 'keep' })
    expect(refusal(MAIL, 'copy', FILE, TEAMS)).toEqual({ text: "A mail's file is read only. Keep it first.", press: 'keep' })
  })

  it('changes nothing through a lens: a file is changed where it lives', () => {
    expect(refusal(TRASH, 'rename', FILE)).toEqual({ text: 'Trash only shows files. Change one where it lives.' })
    expect(refusal(FOLDER, 'move', FILE, TRASH)).toEqual({ text: 'Trash only shows files. Pick a folder to put it in.' })
    expect(isHome('trash')).toBe(false)
    expect(isHome('teams')).toBe(true)
  })

  it('says a place in the Windows VM cannot be changed from here yet while its helper changes nothing', () => {
    expect(refusal(VM, 'rename', FILE)).toEqual({ text: 'Files in the Windows VM cannot be changed from here yet. Open it there.', press: 'open-here' })
    expect(refusal(FOLDER, 'copy', FILE, VM)).toEqual({ text: 'Files in the Windows VM cannot be changed from here yet. Open it there.', press: 'open-here' })
  })

  it('lets a VM place do what its helper has, and says plainly what it does not', () => {
    const vm = { ...VM, can: ['make', 'rename', 'move', 'edit'] as FilePlace['can'] }
    expect(refusal(vm, 'rename', FILE)).toBeNull()
    expect(refusal(vm, 'move', FILE, vm)).toBeNull()
    expect(refusal(vm, 'edit', FILE)).toBeNull()
    expect(refusal(vm, 'copy', FILE, vm)).toEqual({ text: 'Nothing can be copied in RecWell from here.' })
    // A delete there needs the helper's bin, as in any place others can open; a move out of it is a team's file leaving.
    expect(refusal(vm, 'trash', FILE)).toEqual({ text: 'Delete it in Teams.', press: 'open-web' })
    expect(refusal({ ...vm, can: [...vm.can, 'trash'] }, 'trash', FILE)).toBeNull()
    expect(refusal(vm, 'move', FILE, FOLDER)).toEqual({ text: 'Files in the Windows VM cannot go to another place yet. Open it there.', press: 'open-here' })
    expect(questionFor({ ...vm, can: [...vm.can, 'trash'] }, 'trash', FILE)).toBe('Delete for everyone?')
  })

  it('agrees with itself: canDo is a refusal that is null', () => {
    expect(canDo(FOLDER, 'trash', FILE)).toBe(true)
    expect(canDo(TEAMS, 'trash', FILE)).toBe(false)
  })

  it('says the 33rd open in one sentence', () => {
    expect(SEATS_FULL).toBe('32 files are open. Close one to open another.')
  })
})

describe('a file in a message', () => {
  const team = place({ id: 'box~t/general', kind: 'teams', name: 'General', shared: true, root: { at: 'file', host: 'env_box', path: '/cloud/Esports Staff/General' } })
  const own = place({ id: 'folder', kind: 'folder', name: 'Purdue Esports', root: { at: 'file', host: 'env_box', path: '/w/Purdue Esports/' } })
  const row = (path: string, over: Partial<FileEntry> = {}): FileEntry => ({ key: `file:env_box:${path}`, ref: { at: 'file', host: 'env_box', path }, folder: null, name: path.split('/').pop()!, kind: 'sheet', ...over })

  it('is a file chip with its source and its path inside its page\'s place in words, and nothing from inside it', () => {
    const chip = fileChipOf(row('/cloud/Esports Staff/General/Budgets/2026.xlsx'), team)!
    expect(chip).toEqual({
      kind: 'file',
      label: '2026.xlsx',
      ref: { at: 'file', host: 'env_box', path: '/cloud/Esports Staff/General/Budgets/2026.xlsx' },
      where: { place: 'box~t/general', name: 'General', path: 'Budgets/2026.xlsx', shared: true }
    })
    expect(ContextChipSchema.parse(chip)).toEqual(chip)
    expect(fileChipOf(row('/w/Purdue Esports/Events/Poster.png'), own)!.where).toEqual({ place: 'folder', name: 'Purdue Esports', path: 'Events/Poster.png' })
  })

  it("takes a lens row's own place, and its name alone where the path is not under the place", () => {
    expect(fileChipOf(row('/x/notes.txt', { where: { place: 'folder', name: 'Purdue Esports', trail: ['Events'] } }), team)!.where).toEqual({ place: 'folder', name: 'Purdue Esports', path: 'Events/notes.txt', shared: true })
    expect(fileChipOf(row('/w/Purdue Esports2/a.xlsx'), own)!.where!.path).toBe('a.xlsx')
    expect(fileChipOf(row('/w/a.xlsx'))!.where).toBeUndefined()
  })

  it('is no chip for a folder or a thread\'s own item', () => {
    expect(fileChipOf({ key: 'f', ref: null, folder: { at: 'file', host: 'env_box', path: '/w/Events' }, name: 'Events', kind: 'folder' }, own)).toBeNull()
    expect(fileChipOf({ key: 't', ref: { at: 'thread' }, folder: null, name: 'Draft', kind: 'document' })).toBeNull()
  })

  it('takes eight rows at most, leaves folders among them out, and refuses a ninth or folders alone in one sentence', () => {
    const rows = Array.from({ length: FILE_CHIPS_MOST }, (_, i) => row(`/w/Purdue Esports/f${i}.xlsx`))
    const folder: FileEntry = { key: 'f', ref: null, folder: { at: 'file', host: 'env_box', path: '/w/Purdue Esports/Events' }, name: 'Events', kind: 'folder' }
    const got = chipsOf([...rows, folder], own)
    expect('chips' in got && got.chips.map((c) => c.label)).toEqual(rows.map((r) => r.name))
    expect(chipsOf([...rows, row('/w/Purdue Esports/ninth.xlsx')], own)).toEqual({ refused: TOO_MANY_FILES })
    expect(TOO_MANY_FILES).toBe('A message can hold 8 files at most.')
    expect(chipsOf([folder], own)).toEqual({ refused: NO_FOLDER_CHIPS })
  })
})

describe('a drive with no bin', () => {
  it('is a Windows drive other than C: or a network share; a Mac, Linux or C: path has its bin', async () => {
    const { noBinDrive, deleteAsk } = await import('./files')
    expect(noBinDrive('R:\\Shared\\Roster.xlsx')).toBe('R:')
    expect(noBinDrive('r:/Shared')).toBe('R:')
    expect(noBinDrive('\\\\nas\\team\\Roster.xlsx')).toBe('\\\\nas\\team')
    expect(noBinDrive('C:\\Users\\l\\OneDrive\\Plan.docx')).toBeNull()
    expect(noBinDrive('/Users/l/Library/CloudStorage/OneDrive-Dummy/Plan.docx')).toBeNull()
    expect(noBinDrive('\\\\?\\C:\\Users')).toBeNull()
    const r = { kind: 'teams' as const, name: 'Shared', bin: false as const, root: { at: 'file' as const, host: 'env_pc', path: 'R:\\Shared' } }
    expect(deleteAsk(r, ['Roster.xlsx'])).toEqual({ title: 'Delete Roster.xlsx for good?', body: 'Deleted from R: at once; it cannot be put back.' })
    expect(deleteAsk(r, ['a', 'b'])).toEqual({ title: 'Delete 2 items for good?', body: 'Deleted from R: at once; they cannot be put back.' })
  })

  it('marks a library place on such a drive, and none in the Windows VM', async () => {
    const { placesIn } = await import('./filePlaces')
    const lib = (path: string, vm = false) => ({ id: 'l', kind: 'folder', host: 'env_pc', path, team: 'Shared', library: null, channels: [], web: null, ...(vm ? { vm: true } : {}) }) as never
    expect(placesIn(lib('R:\\Shared'), { state: 'ok' })[0]!.place.bin).toBe(false)
    expect(placesIn(lib('C:\\Users\\l\\OneDrive - Purdue'), { state: 'ok' })[0]!.place.bin).toBeUndefined()
    expect(placesIn(lib('D:\\Teams', true), { state: 'ok' }, ['files.outcome', 'files.recycle'])[0]!.place.bin).toBeUndefined()
  })
})

describe('a folder between two computers', () => {
  const MB = 1024 * 1024
  const f = (rel: string, size: number) => ({ rel, size, version: `${size}:1` })
  it("says on its card how many files, how much in all and the largest", () => {
    expect(treeWords({ files: [f('Spring/Captains.docx', 40_000), f('Fall/Fall roster.xlsx', 3 * MB)], dirs: ['Spring', 'Fall', 'Empty'] })).toBe('2 files, 3 MB in all; the largest, Fall roster.xlsx, 3 MB')
    expect(treeWords({ files: [], dirs: ['Empty'] })).toBe('1 empty folder')
  })
  it('refuses whole, in words, a file over the limit by name, too much in all or too many', () => {
    expect(treeRefusal('Rosters', { files: [f('Day 1.mp4', 2 * 1024 * MB), f('a.txt', 1)], dirs: [] }, 'move')).toBe('Rosters/Day 1.mp4 is 2.0 GB; between two computers a file of 1.0 GB at most is moved, so nothing of Rosters was held. Move that file on its own computer first.')
    expect(treeRefusal('Rosters', { files: [f('a.mp4', 900 * MB), f('b.mp4', 900 * MB), f('c.mp4', 900 * MB)], dirs: [] }, 'copy')).toMatch(/^Rosters holds 2\.6 GB; between two computers a folder of 2\.0 GB at most is copied at once\./)
    expect(treeRefusal('Rosters', { files: [], dirs: [], more: true }, 'copy')).toMatch(/^Rosters holds more than 2,000 files and folders/)
    expect(treeRefusal('Rosters', { files: [f('a.mp4', 900 * MB)], dirs: ['x'] }, 'copy')).toBeNull()
  })
})

describe("New's rows", () => {
  it("names Word's and Docket's apart where a library offers both, each ours after its Office twin", () => {
    expect(makeRows({ makes: ['document', 'sheet', 'deck', 'folder'], own: ['tcdoc', 'tcsheet'] }).map((r) => [r.label, r.form ?? null])).toEqual([
      ['Word Document', null],
      ['Docket Document', 'tcdoc'],
      ['Excel Sheet', null],
      ['Docket Sheet', 'tcsheet'],
      ['Deck', null],
      ['Folder', null]
    ])
  })
  it("keeps the plain words where only one form is made", () => {
    expect(makeRows({ makes: ['document', 'sheet'] }).map((r) => r.label)).toEqual(['Document', 'Sheet'])
  })
})
