import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { FileDocStore, fileDocName, TCDOC_STATE } from 'work-kit/collab-server'
import { ensureDocUid } from '../guests/fileIdent'
import { readEntry, readZip, writeZip } from '../sheets/patch/zip'
import { boundToFile, judge } from './fileBound'

/** A live `.tcdoc` stores only over the file it was loaded from: a moved file is never made again at its old name. */

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-filebound-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const text = { markdown: 'TempCode proof words', html: '' } as never
const state = new Uint8Array([0, 0])

async function opened(path: string): Promise<ReturnType<typeof boundToFile>> {
  await new FileDocStore().store(fileDocName(path), state, text, { path })
  ensureDocUid(path)
  const store = boundToFile(new FileDocStore())
  await store.load(fileDocName(path), { path })
  return store
}

describe('a document whose file moved', () => {
  it('stores where it was loaded while the file is there', async () => {
    const path = join(dir, 'TempCode proof.tcdoc')
    const store = await opened(path)
    await expect(store.store(fileDocName(path), state, text, { path })).resolves.toBeUndefined()
    await expect(store.store(fileDocName(path), state, text, { path })).resolves.toBeUndefined()
  })

  it('never makes the old file again: a late store after a rename is refused as not found', async () => {
    const path = join(dir, 'TempCode proof.tcdoc')
    const store = await opened(path)
    renameSync(path, join(dir, 'TempCode proof renamed.tcdoc'))
    await expect(store.store(fileDocName(path), state, text, { path })).rejects.toThrow(/not found/)
    expect(existsSync(path)).toBe(false)
  })

  it('never stores over another file put at its old name, even one of the same bytes', async () => {
    const path = join(dir, 'TempCode proof.tcdoc')
    const store = await opened(path)
    renameSync(path, join(dir, 'moved.tcdoc'))
    await new FileDocStore().store(fileDocName(path), state, text, { path })
    ensureDocUid(path)
    await expect(store.store(fileDocName(path), state, text, { path })).rejects.toThrow(/not found/)
  })

  it('makes a document loaded from no file, as before', async () => {
    const path = join(dir, 'new.tcdoc')
    const store = boundToFile(new FileDocStore())
    await store.load(fileDocName(path), { path })
    await store.store(fileDocName(path), state, text, { path })
    expect(existsSync(path)).toBe(true)
  })
})

/** A live document of words: what each host holds open, its state what a store writes. */
const words = (from?: Uint8Array): Y.Doc => {
  const doc = new Y.Doc()
  if (from) Y.applyUpdate(doc, from)
  return doc
}
const write = (doc: Y.Doc, said: string): Uint8Array => {
  doc.getText('body').insert(doc.getText('body').length, said)
  return Y.encodeStateAsUpdate(doc)
}
const onDisk = (path: string): string => words(readEntry(readZip(new Uint8Array(readFileSync(path))), TCDOC_STATE)).getText('body').toString()
/** OneDrive bringing another computer's file in: a new file renamed over the path, as it does. */
const syncIn = (from: string, to: string): void => {
  copyFileSync(from, `${to}.sync`)
  renameSync(`${to}.sync`, to)
}

describe('a document another writer changed where it is kept', () => {
  async function shared(stopDir?: string): Promise<{ path: string; base: Uint8Array; store: ReturnType<typeof boundToFile> }> {
    const path = join(dir, 'Run of show.tcdoc')
    const base = write(words(), 'Doors at six.')
    await new FileDocStore().store(fileDocName(path), base, text, { path })
    ensureDocUid(path)
    const store = boundToFile(new FileDocStore(), stopDir)
    await store.load(fileDocName(path), { path })
    return { path, base, store }
  }

  it('takes in more edits to the same document, then stores both', async () => {
    const { path, base, store } = await shared()
    // A co-author's save of the same document, synced in.
    copyFileSync(path, join(dir, 'theirs.tcdoc'))
    await new FileDocStore().store('theirs', write(words(base), ' Bar at seven.'), text, { path: join(dir, 'theirs.tcdoc') })
    syncIn(join(dir, 'theirs.tcdoc'), path)
    const mine = words(base)
    const got = await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    // Nothing was written yet: the change is taken in, and the store that follows holds both.
    expect(onDisk(path)).toBe('Doors at six. Bar at seven.')
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await expect(store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })).resolves.toBeUndefined()
    expect(onDisk(path)).toContain('Bar at seven.')
    expect(onDisk(path)).toContain('Tables by eight.')
  })

  it('merges two saves at once: OneDrive kept the other computer\'s, and ours is still live here', async () => {
    const { path, base, store } = await shared()
    copyFileSync(path, join(dir, 'theirs.tcdoc'))
    const mine = words(base)
    await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    // The other computer saved over the same first file; OneDrive kept its file at the path.
    await new FileDocStore().store('theirs', write(words(base), ' Bar at seven.'), text, { path: join(dir, 'theirs.tcdoc') })
    syncIn(join(dir, 'theirs.tcdoc'), path)
    const got = await store.store(fileDocName(path), write(mine, ' Coats at the door.'), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    for (const said of ['Bar at seven.', 'Tables by eight.', 'Coats at the door.']) expect(onDisk(path)).toContain(said)
  })

  it('stops at an older version put back, writes nothing, and stores over it only on his Replace', async () => {
    const { path, base, store } = await shared()
    writeFileSync(join(dir, 'old.tcdoc'), readFileSync(path))
    const mine = words(base)
    await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    // A version from before our save, put back.
    syncIn(join(dir, 'old.tcdoc'), path)
    const old = readFileSync(path)
    await expect(store.store(fileDocName(path), write(mine, ' Coats at the door.'), text, { path })).rejects.toThrow(/^not found: this file changed elsewhere$/)
    expect(readFileSync(path).equals(old)).toBe(true)
    // Retry stops again; his Replace goes over it once, and stores go on from there.
    await expect(store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })).rejects.toThrow(/changed elsewhere/)
    store.overrule(fileDocName(path))
    await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    expect(onDisk(path)).toBe('Doors at six. Tables by eight. Coats at the door.')
    await expect(store.store(fileDocName(path), write(mine, ' Done.'), text, { path })).resolves.toBeUndefined()
  })

  it('stops at another document under the same id, and a press taken back leaves the stop standing', async () => {
    const { path, base, store } = await shared()
    // A document made again from nothing in a copy of the file, so under its id: none of this one's history.
    copyFileSync(path, join(dir, 'other.tcdoc'))
    await new FileDocStore().store('other', write(words(), 'Another plan.'), text, { path: join(dir, 'other.tcdoc') })
    syncIn(join(dir, 'other.tcdoc'), path)
    const mine = words(base)
    store.overrule(fileDocName(path))
    store.overrule(fileDocName(path), false)
    await expect(store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })).rejects.toThrow(/changed elsewhere/)
    expect(onDisk(path)).toBe('Another plan.')
  })
  /** Their save of the same document, made from `from`, synced in over the path. */
  async function theirs(path: string, from: Uint8Array, change: (doc: Y.Doc) => void): Promise<void> {
    const at = join(dir, 'theirs.tcdoc')
    copyFileSync(path, at)
    const doc = words(from)
    change(doc)
    await new FileDocStore().store('theirs', Y.encodeStateAsUpdate(doc), text, { path: at })
    syncIn(at, path)
  }
  const said = (words: string) => (doc: Y.Doc): void => void doc.getText('body').insert(doc.getText('body').length, words)

  it('merges a sync that runs behind our saves: two stores here, then their save from the first file', async () => {
    const { path, base, store } = await shared()
    const mine = words(base)
    await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    await store.store(fileDocName(path), write(mine, ' Coats at the door.'), text, { path })
    await theirs(path, base, said(' Bar at seven.'))
    const got = await store.store(fileDocName(path), write(mine, ' Done.'), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    for (const w of ['Bar at seven.', 'Tables by eight.', 'Coats at the door.', 'Done.']) expect(onDisk(path)).toContain(w)
  })

  it('merges words a co-author took out', async () => {
    const { path, base, store } = await shared()
    await theirs(path, base, (doc) => doc.getText('body').delete(0, 'Doors '.length))
    const mine = words(base)
    const got = await store.store(fileDocName(path), write(mine, ' Bar at seven.'), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    expect(onDisk(path)).toBe('at six. Bar at seven.')
  })

  it('his Replace still merges what can be merged: a file that grew between the stop and his press is not written over', async () => {
    const { path, base, store } = await shared()
    writeFileSync(join(dir, 'old.tcdoc'), readFileSync(path))
    const mine = words(base)
    const first = write(mine, ' Tables by eight.')
    await store.store(fileDocName(path), first, text, { path })
    syncIn(join(dir, 'old.tcdoc'), path)
    await expect(store.store(fileDocName(path), write(mine, ' Coats at the door.'), text, { path })).rejects.toThrow(/changed elsewhere/)
    // Before his press, the file comes back as our first save with a co-author's line added.
    await theirs(path, first, said(' Bar at seven.'))
    store.overrule(fileDocName(path))
    const got = await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    for (const w of ['Bar at seven.', 'Tables by eight.', 'Coats at the door.']) expect(onDisk(path)).toContain(w)
  })

  it('keeps a stop through a reopen and a restart: the journal\'s edits are judged as they were', async () => {
    const stops = join(dir, 'stops')
    const { path, base, store } = await shared(stops)
    writeFileSync(join(dir, 'old.tcdoc'), readFileSync(path))
    const mine = words(base)
    await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    syncIn(join(dir, 'old.tcdoc'), path)
    await expect(store.store(fileDocName(path), write(mine, ' Coats at the door.'), text, { path })).rejects.toThrow(/changed elsewhere/)
    // The tab closed and opened again: the load reads the older file, and the edits the journal replays still stop.
    await store.load(fileDocName(path), { path })
    await expect(store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })).rejects.toThrow(/changed elsewhere/)
    // The service started again.
    const again = boundToFile(new FileDocStore(), stops)
    await again.load(fileDocName(path), { path })
    await expect(again.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })).rejects.toThrow(/changed elsewhere/)
    expect(onDisk(path)).toBe('Doors at six.')
    // His press clears it for good.
    again.overrule(fileDocName(path))
    await again.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    await boundToFile(new FileDocStore(), stops).load(fileDocName(path), { path })
    expect(readdirSync(stops)).toEqual([])
  })

  it('drops a kept stop once its file went', async () => {
    const stops = join(dir, 'stops')
    const { path, base, store } = await shared(stops)
    writeFileSync(join(dir, 'old.tcdoc'), readFileSync(path))
    const mine = words(base)
    await store.store(fileDocName(path), write(mine, ' Tables by eight.'), text, { path })
    syncIn(join(dir, 'old.tcdoc'), path)
    await expect(store.store(fileDocName(path), write(mine, ' Coats.'), text, { path })).rejects.toThrow(/changed elsewhere/)
    expect(readdirSync(stops)).toHaveLength(1)
    rmSync(path)
    await expect(store.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })).rejects.toThrow(/moved or went/)
    expect(readdirSync(stops)).toEqual([])
  })

  it('tries a file it cannot read again later, with no stop and no press', async () => {
    const { path, base, store } = await shared()
    // Partway through a sync: the file is there with its id, and its state not yet.
    const zip = readZip(new Uint8Array(readFileSync(path)))
    writeFileSync(path, writeZip(zip, new Map(), new Set([TCDOC_STATE]), new Map()))
    const err = await store.store(fileDocName(path), write(words(base), ' Bar.'), text, { path }).catch((e: Error) => e)
    expect((err as Error).message).not.toMatch(/not found|changed elsewhere/)
  })
})

describe('judge', () => {
  const base = write(words(), 'Doors at six.')
  const mine = words(base)
  const last = write(mine, ' Tables.')
  const seen = { last, read: base }

  it('stores over the file as last read or written, and over one with nothing new to ours', () => {
    expect(judge(last, seen, last)).toBe('store')
    expect(judge(write(words(last), ' More.'), seen, last)).toBe('store')
  })
  it('merges the same document with more edits, and a save that raced ours from what we read', () => {
    expect(judge(last, seen, write(words(last), ' Bar.'))).toBe('merge')
    expect(judge(last, seen, write(words(base), ' Bar.'))).toBe('merge')
  })
  it('stops at a file that holds what we read and adds nothing: our own earlier save put back', () => {
    expect(judge(write(words(last), ' More.'), { last: write(words(last), ' More.'), read: base }, last)).toBe('stop')
  })
  it('stops at an older version, another document, and bytes that are no state', () => {
    expect(judge(last, seen, base)).toBe('stop')
    expect(judge(last, seen, write(words(), 'Another plan.'))).toBe('stop')
    expect(judge(last, seen, new Uint8Array([9, 9, 9]))).toBe('stop')
  })
})
