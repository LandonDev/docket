import type { FsPart, FsTree } from "@shared/contract-fsgit";
import { FOLDER_MOST } from "@shared/linkOpens";
import { sizeWords } from "@shared/work/files";
import type { Found } from "./find";

/**
 * A file or a folder of another computer copied to this one, over the window's own lane to it (`fs.readPart`,
 * `fs.tree`: that computer's path fence judges each read) and into Downloads/Docket (src/main/linkCopies.ts).
 */

export type CarryDeps = {
  part(host: string, path: string, offset: number, length: number, version?: string): Promise<FsPart>;
  tree(host: string, path: string): Promise<FsTree>;
  disk: {
    kept(of: { host: string; path: string; version: string }): Promise<string | null>;
    begin(of: { host: string; path: string; version: string; name: string; folder: boolean; bytes: number }): Promise<string>;
    folder(id: string, relative: string): Promise<void>;
    part(id: string, relative: string, bytes: Uint8Array, mtimeMs?: number): Promise<void>;
    end(id: string, keep: boolean): Promise<string | null>;
  };
};

export type Carried = { path: string; /** things the folder holds that did not come: a key, a link, a file that would not be read */ left: number };
export type Carry = { onProgress?(done: number, total: number): void; signal?: AbortSignal };

/** What one read asks for: the host's own most (server/fsCarry.ts PART_BYTES). */
const PART = 2 * 1024 * 1024;
/** Files of a folder read at once: a small file is one trip, and a folder of them would wait on each. */
const AT_ONCE = 6;

export function bytesOf(data: string): Uint8Array<ArrayBuffer> {
  const raw = atob(data);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function readInto(d: CarryDeps, id: string, host: string, path: string, relative: string, first: FsPart, signal: AbortSignal | undefined, took: (bytes: number) => void): Promise<void> {
  for (let part = first, offset = 0; ; ) {
    signal?.throwIfAborted();
    const bytes = bytesOf(part.dataBase64);
    offset += bytes.length;
    const last = offset >= part.size;
    if (!last && bytes.length === 0) throw new Error("The file ended early.");
    await d.disk.part(id, relative, bytes, last ? part.mtimeMs : undefined);
    took(bytes.length);
    if (last) return;
    part = await d.part(host, path, offset, PART, part.version);
  }
}

/** Runs `into` on a copy begun now, kept when it lands and taken away when it does not. */
async function onDisk(d: CarryDeps, of: Parameters<CarryDeps["disk"]["begin"]>[0], into: (id: string) => Promise<void>): Promise<string> {
  const id = await d.disk.begin(of);
  let whole = false;
  try {
    await into(id);
    whole = true;
  } finally {
    if (!whole) await d.disk.end(id, false).catch(() => undefined);
  }
  const path = await d.disk.end(id, true);
  if (!path) throw new Error("The copy did not land.");
  return path;
}

export async function carryFile(d: CarryDeps, from: Found, o: Carry = {}): Promise<Carried> {
  const first = await d.part(from.host, from.path, 0, PART);
  const of = { host: from.host, path: from.path, version: first.version };
  const had = await d.disk.kept(of);
  if (had) return { path: had, left: 0 };
  let done = 0;
  const path = await onDisk(d, { ...of, name: from.name, folder: false, bytes: first.size }, (id) =>
    readInto(d, id, from.host, from.path, "", first, o.signal, (n) => o.onProgress?.((done += n), first.size)),
  );
  return { path, left: 0 };
}

/** A folder too big to copy. */
export class TooBig extends Error {}

async function versionOf(tree: FsTree): Promise<string> {
  const rows = [...tree.folders, ...tree.files.map((f) => `${f.relative}\t${f.size}\t${f.mtimeMs}`)].sort().join("\n");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rows));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function carryFolder(d: CarryDeps, from: Found, o: Carry = {}): Promise<Carried> {
  const tree = await d.tree(from.host, from.path);
  if (tree.over) throw new TooBig(`It holds more than ${FOLDER_MOST.files.toLocaleString("en-US")} files or ${sizeWords(FOLDER_MOST.bytes)}.`);
  const of = { host: from.host, path: from.path, version: await versionOf(tree) };
  const had = await d.disk.kept(of);
  if (had) return { path: had, left: tree.left };
  const at = from.path.replace(/[\\/]+$/, "");
  const slash = at.includes("\\") ? "\\" : "/";
  let left = tree.left;
  let done = 0;
  const path = await onDisk(d, { ...of, name: from.name, folder: true, bytes: tree.bytes }, async (id) => {
    for (const folder of tree.folders) await d.disk.folder(id, folder);
    const queue = [...tree.files];
    const worker = async (): Promise<void> => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        o.signal?.throwIfAborted();
        const whole = `${at}${slash}${file.relative.split("/").join(slash)}`;
        let first: FsPart;
        try {
          first = await d.part(from.host, whole, 0, PART);
        } catch (err) {
          // One it will not share, or that is gone or unreadable: the rest still comes. A lane that dropped ends the copy.
          if (!/^forbidden|ENOENT|EACCES|EPERM/i.test(err instanceof Error ? err.message : String(err))) throw err;
          left += 1;
          continue;
        }
        await readInto(d, id, from.host, whole, file.relative, first, o.signal, (n) => o.onProgress?.((done += n), tree.bytes));
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, worker));
  });
  return { path, left };
}
