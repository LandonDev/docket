import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import * as Y from 'yjs'
import { TCDOC_STATE, type DocStore } from 'work-kit/collab-server'
import { fileUid } from '../guests/fileIdent'
import { readEntry, readZip } from '../sheets/patch/zip'

/** The words of a store refused because the file changed there in a way that cannot be taken in: the save line's presses know it by them. */
export const CHANGED_THERE = 'this file changed elsewhere'

/** A document bound to its files: the store, and his press that writes it over a change it stopped at. */
export interface BoundStore extends DocStore {
  /**
   * His Replace: the next store of this document goes over the file as it is now, whatever changed there, while it is
   * still the same document. `false` takes it back when no store came of it.
   */
  overrule(name: string, on?: boolean): void
}

/**
 * A `.tcdoc`'s live document stores only over the file it was loaded from (docs/agents/work-docs.md "The socket",
 * work-files.md "A Docket file that changed there"). A rename or move takes the file from under a document still
 * open at its old name: a window's late frames, or a retry, would store it there again and make a second file of the
 * old one, which a file put at that name since (even one with the same bytes) would take as its own. So a document
 * loaded from a file stores only while a file is at its path and that file is the same document (its own id,
 * guests/fileIdent.ts).
 *
 * The same document can change there too: a co-author's save, or his own on another computer, synced in by OneDrive
 * while it is open here. A store never writes over that. It reads the file's state first and judges it (`judge`)
 * against what this host last wrote and all it ever read there: more edits on what it read are handed back to merge
 * (work-kit stores again once they are in, so both people's edits stand), whether or not the file still holds this
 * host's own writes (two computers saved at once and OneDrive kept the other's; its copy of ours goes beside,
 * "name-Computer.tcdoc"). Anything else (a version put back, a document made again under the same id) stops the store
 * until his press, which still merges what can be merged and writes over only the rest. A stop is kept in `stopDir`,
 * so a reopen or a restart that replays work-kit's journal is judged the same way. Refusals say "not found": work-kit
 * keeps those edits in its journal and does not try again; a file it cannot read for now (mid-sync) is tried again.
 * Loaded by the service's entry: node, work-kit, yjs and relative paths only (service/boundary.test.ts).
 */
export function boundToFile(store: DocStore, stopDir?: string): BoundStore {
  /** By document name: the id of the file it was loaded from (null when it had none yet); absent, it came from no file. */
  const loaded = new Map<string, string | null>()
  /** By document name: the file's state as this host last wrote or read it (`last`), and all it read there (`read`). */
  const seen = new Map<string, Seen>()
  /** Documents his press lets write over the file once, as it is now. */
  const overruled = new Set<string>()
  const stops = stopBook(stopDir)
  return {
    kind: store.kind,
    async load(name, file) {
      const got = await store.load(name, file)
      loaded.delete(name)
      seen.delete(name)
      overruled.delete(name)
      if (file && existsSync(file.path)) {
        loaded.set(name, fileUid(file.path))
        // A store this host stopped at, then the document closed: it is judged as it was when it stopped.
        const state = stops.get(name) ?? (() => {
          const now = stateOf(file.path)
          return now && { last: now, read: now }
        })()
        if (state) seen.set(name, state)
      }
      return got
    },
    async store(name, state, text, file) {
      const held = seen.get(name)
      if (file && loaded.has(name)) {
        const was = loaded.get(name)!
        // Its file went, or another took its place: a stop kept for it has nothing left to judge.
        if (!existsSync(file.path)) {
          stops.delete(name)
          throw new Error(`not found: ${basename(file.path)} moved or went, so its document is not made again there`)
        }
        if (was !== null && fileUid(file.path) !== was) {
          stops.delete(name)
          throw new Error(`not found: another file is at ${basename(file.path)} now, so this document is not stored over it`)
        }
        const there = held ? stateOf(file.path) : null
        if (held && !there) throw new Error(`${basename(file.path)} could not be read as it is now; trying again`)
        if (held && there && !sameBytes(there, held.last)) {
          const judged = judge(state, held, there)
          if (judged === 'merge') {
            // Theirs goes into the live document; the store that follows holds both, over the file as it is now.
            seen.set(name, { last: there, read: Y.mergeUpdates([held.read, there]) })
            return { merge: there }
          }
          if (judged === 'stop' && !overruled.has(name)) {
            stops.set(name, held)
            throw new Error(`not found: ${CHANGED_THERE}`)
          }
        }
      }
      const result = await store.store(name, state, text, file)
      if (file && existsSync(file.path)) {
        loaded.set(name, fileUid(file.path) ?? loaded.get(name) ?? null)
        seen.set(name, { last: state, read: held?.read ?? state })
        overruled.delete(name)
        stops.delete(name)
      }
      return result
    },
    overrule(name, on = true) {
      if (!on) overruled.delete(name)
      else if (loaded.has(name)) overruled.add(name)
    },
    forget(name) {
      loaded.delete(name)
      seen.delete(name)
      overruled.delete(name)
      store.forget?.(name)
    }
  }
}

interface Seen {
  last: Uint8Array
  read: Uint8Array
}

/** The stops a store came to, by document name: in memory, and in `dir` when given, so a restart keeps them. */
function stopBook(dir?: string): { get(name: string): Seen | null; set(name: string, seen: Seen): void; delete(name: string): void } {
  const held = new Map<string, Seen>()
  const at = (name: string): string | null => (dir ? join(dir, `${createHash('sha256').update(name).digest('hex')}.stop`) : null)
  return {
    get(name) {
      const kept = held.get(name)
      if (kept) return kept
      const path = at(name)
      if (!path || !existsSync(path)) return null
      try {
        const bytes = new Uint8Array(readFileSync(path))
        const cut = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
        return { last: bytes.slice(4, 4 + cut), read: bytes.slice(4 + cut) }
      } catch {
        return null
      }
    },
    set(name, seen) {
      held.set(name, seen)
      const path = at(name)
      if (!path) return
      const bytes = new Uint8Array(4 + seen.last.length + seen.read.length)
      new DataView(bytes.buffer).setUint32(0, seen.last.length)
      bytes.set(seen.last, 4)
      bytes.set(seen.read, 4 + seen.last.length)
      try {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(`${path}.tmp`, bytes, { mode: 0o600 })
        renameSync(`${path}.tmp`, path)
      } catch {
        // Kept in memory still: only a restart forgets it.
      }
    },
    delete(name) {
      held.delete(name)
      const path = at(name)
      if (path) rmSync(path, { force: true })
    }
  }
}

/** A `.tcdoc`'s Yjs state as it lies; null when the file cannot be read or holds none. */
function stateOf(path: string): Uint8Array | null {
  try {
    const zip = readZip(new Uint8Array(readFileSync(path)))
    return zip.byName.has(TCDOC_STATE) ? readEntry(zip, TCDOC_STATE) : null
  } catch {
    return null
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i])

/** What applying `update` over `base` adds: nothing (false), or something (true). Compared as Yjs snapshots, not bytes. */
function adds(base: Uint8Array[], update: Uint8Array): boolean {
  const doc = new Y.Doc({ gc: false })
  for (const part of base) Y.applyUpdate(doc, part)
  const before = Y.snapshot(doc)
  Y.applyUpdate(doc, update)
  const grew = !Y.equalSnapshots(before, Y.snapshot(doc))
  doc.destroy()
  return grew
}

/**
 * The file as it lies (`there`) against the state this host last wrote or read (`last`), all it read there (`read`),
 * and the live document (`ours`). It holds all of `last`: `merge` when it adds to ours, else `store`. It lacks some of
 * our writes but holds all we read and adds to ours: two computers saved at once, or a sync running behind our saves,
 * `merge`. Anything else is `stop`: an older version put back, another document under the same id, a state that
 * cannot be read.
 */
export function judge(ours: Uint8Array, seen: Seen, there: Uint8Array): 'store' | 'merge' | 'stop' {
  try {
    if (!adds([there], seen.last)) return adds([ours], there) ? 'merge' : 'store'
    return !adds([there], seen.read) && adds([ours], there) ? 'merge' : 'stop'
  } catch {
    return 'stop'
  }
}
