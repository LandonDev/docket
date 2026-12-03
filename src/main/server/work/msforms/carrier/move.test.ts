import { describe, expect, it } from 'vitest'
import { screenOfObservation } from '@shared/computer/outward'
import { AUDIENCE_CHANGED, audienceOf, CANNOT_TELL, MOVE_REFUSED, MOVE_TRIES, moveWorkbook, OTHER_LIBRARY, permissionScope } from './move'
import { opsCarrier, type RowFacts } from './ops'
import { pullWorkbook } from './pull'
import { Page, type FormsComputer } from './steps'
import { authorize, CarrierRefused, CarrierStop, movePayload, type MoveAsk } from './types'

/**
 * Moving a form's results workbook (move.ts, the move trial of 2026-12-02): from the site page, the file by its id,
 * then SharePoint's MoveFileByPath, then the file by its id again; a carrier operation of his press or a claimed act
 * alone, bound to the form, both folders and the workbook's id; and a first workbook Forms made in the folder a form
 * moved from, moved by the pull that finds it there.
 */

const SITE = 'https://purdue0.sharepoint.com/sites/RecWell'
const LIB = '/sites/RecWell/Shared Documents'
const ID = '409be6fe-e9b1-46bc-b8b1-c2d7b153524b'
const FORM = 'FakeFormId00000000000001'
const A = `${LIB}/TempCode proof A`
const B = `${LIB}/TempCode proof B`
const ask: MoveAsk = { siteUrl: SITE, uniqueId: ID, from: A, to: B, audience: 'same' }

/** SharePoint as the site page answers it: one file by id, the folders that exist, and the move. */
function sharepoint(o: { at?: string; folders?: string[]; taken?: boolean; moves?: boolean; lockedFor?: number; unique?: string[]; unreadable?: string[] } = {}) {
  const unique = new Set((o.unique ?? []).map((f) => f.toLowerCase()))
  const unreadable = new Set((o.unreadable ?? []).map((f) => f.toLowerCase()))
  let locked = o.lockedFor ?? 0
  let at = o.at ?? `${A}/Survey.xlsx`
  const folders = new Set((o.folders ?? [A, B]).map((f) => f.toLowerCase()))
  const asked: { url: string; o?: Parameters<FormsComputer['fetch']>[2] }[] = []
  const computer: FormsComputer = {
    open: async () => '#site',
    read: async () => screenOfObservation('app "Chromium" · window "x" · 1280×800\n[1] text "x"', { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!,
    act: async () => ({ ok: true }),
    windows: async () => [],
    close: async () => {},
    wait: async () => {},
    fetch: async (_w, url, f) => {
      asked.push({ url, o: f })
      if (url.includes('MoveFileByPath')) {
        const body = JSON.parse(f!.body!) as { destPath: { DecodedUrl: string } }
        // a file open in Excel for the web is locked: the move is refused while the lock lasts
        if (locked > 0) return (locked--, { status: 423, json: {} })
        if (o.moves !== false) at = decodeURIComponent(new URL(body.destPath.DecodedUrl).pathname)
        return { status: o.moves === false ? 500 : 200, json: {} }
      }
      // who opens a folder: its own permissions or not; a member reads the flag, never who holds them
      if (url.includes('ListItemAllFields') || url.includes('GetList(')) {
        const path = /'(.*)'/.exec(url)![1]!.replace(/''/g, "'").toLowerCase()
        if (unreadable.has(path)) return { status: 403 }
        return { status: 200, json: { HasUniqueRoleAssignments: url.includes('GetList(') ? true : unique.has(path) } }
      }
      if (url.includes('GetFileById')) return { status: 200, json: { UniqueId: ID, Name: 'Survey.xlsx', ServerRelativeUrl: at } }
      if (url.includes('GetFolderByServerRelativeUrl')) {
        const path = /'(.*)'/.exec(url)![1]!.replace(/''/g, "'")
        return folders.has(path.toLowerCase()) ? { status: 200, json: { Exists: true, UniqueId: `id:${path.split('/').pop()}` } } : { status: 404 }
      }
      if (url.includes('GetFileByServerRelativeUrl')) return o.taken ? { status: 200, json: { Exists: true } } : { status: 404 }
      return { status: 404 }
    }
  }
  return { computer, asked, where: () => at }
}

describe('moving the workbook', () => {
  it('moves it by SharePoint’s own move, one POST with the page’s digest, and reads it back by its id', async () => {
    const sp = sharepoint()
    const stages: string[] = []
    const got = await moveWorkbook(sp.computer, '#site', FORM, ask, (s) => stages.push(s))
    expect(got).toEqual({ uniqueId: ID, parentId: 'id:TempCode proof B', serverPath: `${B}/Survey.xlsx`, name: 'Survey.xlsx' })
    const posts = sp.asked.filter((a) => a.o?.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0]!.url).toBe(`${SITE}/_api/SP.MoveCopyUtil.MoveFileByPath()`)
    expect(posts[0]!.o).toMatchObject({ digest: true })
    expect(JSON.parse(posts[0]!.o!.body!)).toMatchObject({ srcPath: { DecodedUrl: `https://purdue0.sharepoint.com${A}/Survey.xlsx` }, destPath: { DecodedUrl: `https://purdue0.sharepoint.com${B}/Survey.xlsx` }, options: { KeepBoth: false } })
    // the read back is by the file's id, after the POST
    expect(sp.asked.at(-1)!.url).toContain(`GetFileById('${ID}')`)
    expect(stages).toEqual(['moving', 'checking'])
  })

  it('refuses another library before anything is asked', async () => {
    const sp = sharepoint()
    await expect(moveWorkbook(sp.computer, '#site', FORM, { ...ask, to: '/sites/RecWell/FormServerTemplates' })).rejects.toThrow(OTHER_LIBRARY)
    await expect(moveWorkbook(sp.computer, '#site', FORM, { ...ask, to: '/sites/Other/Shared Documents/B' })).rejects.toBeInstanceOf(CarrierRefused)
    expect(sp.asked).toEqual([])
  })

  it('stops, with nothing moved, when the file is elsewhere, the folder is gone or its name is taken', async () => {
    for (const [o, words] of [
      [{ at: `${LIB}/Other/Survey.xlsx` }, 'moved elsewhere'],
      [{ folders: [A] }, 'not in SharePoint any more'],
      [{ taken: true }, 'already in that folder']
    ] as [Parameters<typeof sharepoint>[0], string][]) {
      const sp = sharepoint(o)
      await expect(moveWorkbook(sp.computer, '#site', FORM, ask)).rejects.toThrow(words)
      expect(sp.asked.some((a) => a.o?.method === 'POST')).toBe(false)
    }
  })

  it('tries a refused move again while the file is locked, and says so in plain words when it stays refused', async () => {
    const freed = sharepoint({ lockedFor: 2 })
    await expect(moveWorkbook(freed.computer, '#site', FORM, ask)).resolves.toMatchObject({ serverPath: `${B}/Survey.xlsx` })
    expect(freed.asked.filter((a) => a.o?.method === 'POST')).toHaveLength(3)
    const held = sharepoint({ lockedFor: 99 })
    const err = await moveWorkbook(held.computer, '#site', FORM, ask).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CarrierStop)
    expect((err as Error).message).toBe(MOVE_REFUSED)
    expect(held.asked.filter((a) => a.o?.method === 'POST')).toHaveLength(MOVE_TRIES)
    expect(held.where()).toBe(`${A}/Survey.xlsx`)
  })
})

describe('who opens each folder', () => {
  it('is the nearest folder with its own permissions, else the library: two folders under one scope are opened by the same people', async () => {
    const sp = sharepoint({ unique: [`${LIB}/Team`] })
    expect(await permissionScope(sp.computer, '#site', SITE, `${LIB}/Team/Spring/Night`)).toBe(`${LIB}/Team`.toLowerCase())
    expect(await permissionScope(sp.computer, '#site', SITE, A)).toBe(LIB.toLowerCase())
    expect(await audienceOf(sp.computer, '#site', SITE, A, B)).toBe('same')
    expect(await audienceOf(sp.computer, '#site', SITE, A, `${LIB}/Team/Spring`)).toBe('differs')
    expect(await audienceOf(sp.computer, '#site', SITE, `${LIB}/Team/Spring`, `${LIB}/Team`)).toBe('same')
    // a flag his session cannot read: no one can tell
    expect(await audienceOf(sharepoint({ unreadable: [B] }).computer, '#site', SITE, A, B)).toBeNull()
  })

  it('is read again in the move’s own visit: a move whose folders now say otherwise, or cannot be told apart, does not run', async () => {
    const changed = sharepoint({ unique: [B] })
    await expect(moveWorkbook(changed.computer, '#site', FORM, ask)).rejects.toThrow(AUDIENCE_CHANGED)
    await expect(moveWorkbook(changed.computer, '#site', FORM, { ...ask, audience: 'differs' })).resolves.toMatchObject({ serverPath: `${B}/Survey.xlsx` })
    const unknown = sharepoint({ unreadable: [A] })
    await expect(moveWorkbook(unknown.computer, '#site', FORM, ask)).rejects.toThrow(CANNOT_TELL)
    expect([...changed.asked, ...unknown.asked].filter((a) => a.o?.method === 'POST')).toHaveLength(1)
  })
})

describe('the carrier’s move', () => {
  const facts: RowFacts = { workspaceId: 'w1', rev: 3, mode: 'suggests', pull: { siteUrl: SITE, folderServerPath: A, uniqueId: ID, name: 'Survey.xlsx', movingFrom: null, workbookFolder: A } }
  const carrierOn = (computer: FormsComputer, row: RowFacts = facts) => opsCarrier({ computer, host: 'env_test', exclusive: (fn) => fn(), rowOf: () => row, folderOf: () => null })
  const grant = (by: 'owner' | 'act' | 'pillar' | 'poller', a: MoveAsk = ask) => authorize({ host: 'env_test', workspaceId: 'w1', target: { formId: FORM }, op: 'move', rev: 3, by, payload: movePayload(FORM, a) })

  it('runs on his press or a claimed act, never the pillar’s or the poller’s', async () => {
    expect(() => grant('pillar')).toThrow('does not run move for pillar')
    expect(() => grant('poller')).toThrow('does not run move for poller')
    for (const by of ['owner', 'act'] as const) {
      const sp = sharepoint()
      await expect(carrierOn(sp.computer).move(grant(by), FORM, ask)).resolves.toMatchObject({ workbook: { serverPath: `${B}/Survey.xlsx` } })
    }
  })

  it('binds the form, both folders and the workbook’s id, against the row as it stands', async () => {
    const sp = sharepoint()
    const c = carrierOn(sp.computer)
    // a grant for another target folder does not run this one
    await expect(c.move(grant('owner', { ...ask, to: `${LIB}/Else` }), FORM, ask)).rejects.toThrow('not what was authorized')
    // the workbook or folder asked must be the row's own
    await expect(c.move(grant('owner', { ...ask, uniqueId: 'other' }), FORM, { ...ask, uniqueId: 'other' })).rejects.toThrow("not the one the form's row names")
    await expect(c.move(grant('owner', { ...ask, from: B }), FORM, { ...ask, from: B })).rejects.toThrow("not the one the form's row names")
    await expect(carrierOn(sp.computer, { ...facts, pull: { ...facts.pull!, uniqueId: null, workbookFolder: null } }).move(grant('owner'), FORM, ask)).rejects.toThrow("not the one the form's row names")
    // a move that was never told who opens the folders does not run
    const { audience: _a, ...untold } = ask
    await expect(c.move(grant('owner', untold), FORM, untold)).rejects.toThrow('once who can open each folder was said')
    const far = { ...ask, to: '/sites/RecWell/FormServerTemplates' }
    await expect(c.move(grant('owner', far), FORM, far)).rejects.toThrow(OTHER_LIBRARY)
    expect(sp.asked).toEqual([])
  })
})

describe('a first workbook made in the folder the form moved from', () => {
  const RESULTS = screenOfObservation(`app "Chromium" · window "Forms" · 1280×800\n[1] input "Address and search bar" = "https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=${FORM}&analysis=true"\n[2] group "1 responses"\n[3] button "Open results in Excel"`, { bundleId: 'org.chromium.Chromium', name: 'Chromium' })!
  const rig = (movingFrom: string | null) => {
    const sp = sharepoint({ at: `${A}/Survey.xlsx` })
    const windows = [{ id: '#1', url: 'https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?analysis=true' }]
    const closed: string[] = []
    const computer: FormsComputer = {
      ...sp.computer,
      close: async (w) => void closed.push(w),
      read: async () => RESULTS,
      act: async () => (windows.push({ id: '#9', url: `${SITE}/_layouts/15/Doc.aspx?sourcedoc=%7B${ID.toUpperCase()}%7D&file=Survey.xlsx` }), { ok: true }),
      windows: async () => windows,
      open: async () => '#site',
      fetch: async (w, url, f) => (f?.method === 'POST' && closed.push('POST'), url.includes('$value') ? { status: 200, bytes: new Uint8Array([1]) } : url.includes('TimeLastModified') ? { status: 200, json: { UniqueId: ID, Name: 'Survey.xlsx', ServerRelativeUrl: sp.where(), TimeLastModified: 't' } } : sp.computer.fetch(w, url, f))
    }
    const run = () => pullWorkbook({ computer, mount: 0, openResponses: async () => new Page(computer, '#1', 'pull', FORM), timing: { still: 0, noMove: 0, every: 0 } }, FORM, { siteUrl: SITE, folderServerPath: B, uniqueId: null, name: 'Survey.xlsx', lastModified: null, movingFrom })
    return { run, sp, closed }
  }

  it('is moved to the form’s folder by the pull that finds it, with Excel for the web closed first, before a byte is read', async () => {
    const { run, sp, closed } = rig(A)
    const got = await run()
    // the Excel window (#9) was closed before the move's POST, which it would lock
    expect(closed.indexOf('#9')).toBeGreaterThanOrEqual(0)
    expect(closed.indexOf('#9')).toBeLessThan(closed.indexOf('POST'))
    expect(got).toMatchObject({ workbook: { serverPath: `${B}/Survey.xlsx`, parentId: 'id:TempCode proof B' } })
    expect(sp.asked.filter((a) => a.o?.method === 'POST')).toHaveLength(1)
  })

  it('is refused as moved when the row records no move', async () => {
    const { run, sp } = rig(null)
    await expect(run()).rejects.toThrow('it was moved or is another file')
    expect(sp.asked.some((a) => a.o?.method === 'POST')).toBe(false)
  })
})
