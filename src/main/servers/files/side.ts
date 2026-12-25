import type { ServersError } from '@shared/servers/words'
import type { FarEntry } from '@shared/servers/service'
import type { FileSeen } from '@shared/servers/wire'
import type { Item } from './tar'

/** Where a thing is to stand, and the tag its part is named by until it is whole. */
export interface Spot {
  path: string
  tag: string
}

export interface Placing {
  kind: 'file' | 'folder'
  over: boolean
  mode: number
  modifiedAt: number
  size: number
  hash: string | null
}

/**
 * One end of a copy, as copy.ts works it (docs/agents/servers.md "5. Files engine"): a server (serverSide.ts), or a
 * computer that runs Docket (computerSide.ts). Paths are whole ones of that end.
 */
export interface Side {
  /** its name, for the words of an error */
  readonly on: string
  /** null for a computer */
  readonly serverId: string | null
  /** it takes no name that Windows does not */
  windows(): Promise<boolean>
  path(said: string): Promise<string>
  join(folder: string, name: string): string

  // ── a source ──
  /** what stands there, a link's far end; null when nothing does */
  look(path: string): Promise<FileSeen | null>
  /** a file's bytes from `at` to `size`; fewer is an error */
  give(path: string, at: number, size: number): AsyncIterable<Buffer>
  /** SHA-256 of a whole file, or of files under a folder; null where it cannot say */
  hash(path: string): Promise<string | null>
  hashes(path: string, files: readonly string[]): Promise<Map<string, string> | null>
  /** everything under a folder, a folder before what is in it */
  list(path: string): Promise<FarEntry[]>
  /** the same with its bytes; `only`: these entries alone, folders among them */
  entries(path: string, only: readonly FarEntry[] | null, onLeft: (name: string, why: string) => void): AsyncIterable<Item>
  /** whether `entries` is one tar stream made there */
  readonly tars: boolean

  // ── a target ──
  part(to: Spot): Promise<FileSeen | null>
  listPart(to: Spot): Promise<FarEntry[]>
  /** SHA-256 of files of the part */
  hashParts(to: Spot, files: readonly string[]): Promise<Map<string, string> | null>
  /** takes these out of the part */
  forget(to: Spot, paths: readonly string[]): Promise<void>
  /** writes from `at` on; `kept` is told how much is safely there, from the start and without a gap */
  takeFile(to: Spot, at: number, bytes: AsyncIterable<Buffer>, o: { size: number; over: boolean; kept(upTo: number): void }): Promise<void>
  takeFolder(to: Spot, items: AsyncIterable<Item>, o: { over: boolean }): Promise<void>
  /** SHA-256 of a file's part; null where it cannot say, or checks for itself in `place` */
  hashPart(to: Spot, size: number): Promise<string | null>
  /** what was on its way to the part ends, and the part stays */
  stop?(to: Spot): void
  /** Puts the part in its place, in one step for a file. `over`: something stood there when the copy was planned; without it a name taken since is refused. */
  place(to: Spot, o: Placing): Promise<void>
  drop(to: Spot): Promise<void>
  /** the copy ended, well or not: nothing of it stays open */
  close(why?: ServersError): void
}
