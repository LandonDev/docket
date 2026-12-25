import type { FsFileDigest, FsFolder, FsPart } from "@shared/contract-fsgit";
import { SERVERS_EDIT_MAX_BYTES, SERVERS_PIECE_BYTES, type FileFound, type FileWritten, type Server, type ServerFile, type ServersParams, type TransferPlace } from "@shared/contract-servers";
import { ServersError, serversErrorOf } from "@shared/servers/words";
import { bytesToBase64 } from "../../../lib/attachmentUpload";
import { bytesOfBase64 } from "../../../work/files/fileText";
import type { ServersPartProps } from "../parts";
import { nameOf, parentOf, plainPath } from "./paths";

/**
 * The two kinds of machine a pane looks at, behind one port (docs/agents/servers.md "8. Files screen"): a server, by
 * the service's own calls, and a computer that runs Docket, by its host's file calls. A copy between two of them is
 * the service's to make, so an end says itself as the service knows it (`place`).
 */
export type End = { at: "server"; serverId: string } | { at: "computer"; link: string };
export const endKey = (end: End): string => (end.at === "server" ? `server:${end.serverId}` : `computer:${end.link}`);
export const sameEnd = (a: End, b: End): boolean => endKey(a) === endKey(b);
export function endOf(key: string): End | null {
  const [, at, id] = /^(server|computer):(.+)$/.exec(key) ?? [];
  return !id ? null : at === "server" ? { at: "server", serverId: id } : { at: "computer", link: id };
}

export interface Piece {
  bytes: Uint8Array;
  size: number;
  version: string;
}
export type Change = ServersParams<"servers.files.change">["change"];

export interface EndFiles {
  end: End;
  /** as it is said mid-line: "web-1", "this Mac" */
  name: string;
  /** Tells `on` the folder's real path and the rows as they come. `on` answers false once nobody waits for more. */
  list(folder: string, on: (rows: readonly ServerFile[], folder: string) => boolean): Promise<void>;
  /** What has these letters in its name, in the folder and all under it: a server's alone. */
  find?(folder: string, name: string): Promise<FileFound>;
  stat(file: string): Promise<ServerFile>;
  /** Some of a file. `now`: as it is this moment, of a log that grows. */
  piece(file: string, offset: number, length: number, now?: boolean): Promise<Piece>;
  /** A whole file to edit; `too-large` past what an editor takes. */
  open(file: string): Promise<Piece>;
  /** `base`: the version it was opened at; another one there is refused with `changed-since`. null: a new file. */
  save(file: string, bytes: Uint8Array, base: string | null): Promise<string>;
  makeFolder(at: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  remove(at: readonly string[], all: boolean): Promise<void>;
  /** Who may do what, and whose it is: a server's alone. */
  change?(change: Change): Promise<void>;
  place(file: string): TransferPlace | null;
  /** A copy within a computer, its host's own to make: a name that is taken gets a number. */
  copyHere?(from: string, folder: string): Promise<void>;
}

export type Call = ServersPartProps["call"];
type HostAsk = <T>(command: "list_dir" | "read_file_part" | "file_digest" | "write_text_file" | "create_path" | "rename_path" | "move_path" | "copy_path" | "delete_path", args: Record<string, unknown>) => Promise<T>;

/** What went wrong, as the service says it or as the computer's host does. */
export function faultOf(err: unknown): { code: string; words: string } {
  const text = err instanceof Error ? err.message : String(err);
  return serversErrorOf(text) ?? { code: "failed", words: text };
}

export function serverFiles(call: Call, server: Pick<Server, "id" | "name">): EndFiles {
  const serverId = server.id;
  const piece = (p: { data: string; size: number; version: string }): Piece => ({ bytes: bytesOfBase64(p.data), size: p.size, version: p.version });
  const change = async (c: Change): Promise<void> => void (await call("servers.files.change", { serverId, change: c }));
  return {
    end: { at: "server", serverId },
    name: server.name,
    async list(folder, on) {
      let page = await call("servers.files.list", { serverId, folder, pages: true });
      while (on(page.files, page.folder) && page.next) page = await call("servers.files.list", { serverId, folder, pages: true, next: page.next });
    },
    find: (folder, name) => call("servers.files.find", { serverId, folder, name }) as Promise<FileFound>,
    stat: async (file) => (await call("servers.files.stat", { serverId, file })).entry,
    piece: async (file, offset, length, now) => piece(await call("servers.files.read", { serverId, file, offset, length, ...(now ? { now } : {}) })),
    async open(file) {
      const first = piece(await call("servers.files.read", { serverId, file }));
      return wholeOf(first, async (offset) => piece(await call("servers.files.read", { serverId, file, offset })));
    },
    save: async (file, bytes, base) => ((await call("servers.files.write", { serverId, file, data: bytesToBase64(bytes), base })) as FileWritten).version,
    makeFolder: (at) => change({ op: "folder", at }),
    move: (from, to) => change({ op: "move", from, to }),
    async remove(at, all) {
      for (let i = 0; i < at.length; i += 1000) await change({ op: "delete", at: at.slice(i, i + 1000), all });
    },
    change,
    place: (file) => ({ at: "server", serverId, file }),
  };
}

/** The rest of a file after its first piece, all of one version. */
export async function wholeOf(first: Piece, more: (offset: number) => Promise<Piece>): Promise<Piece> {
  if (first.bytes.length >= first.size) return first;
  const bytes = new Uint8Array(first.size);
  bytes.set(first.bytes);
  const starts: number[] = [];
  for (let at = first.bytes.length; at < first.size; at += SERVERS_PIECE_BYTES) starts.push(at);
  // a few at once: over a far link one at a time would wait a round trip each
  for (let i = 0; i < starts.length; i += 4)
    for (const [k, got] of (await Promise.all(starts.slice(i, i + 4).map(more))).entries()) {
      if (got.version !== first.version) throw new ServersError("changed-since");
      bytes.set(got.bytes.subarray(0, first.size - starts[i + k]!), starts[i + k]);
    }
  return { bytes, size: first.size, version: first.version };
}

/**
 * A computer that runs Docket. `env` is its real id, which the service names it by; null while its host has not said
 * it. Its host answers a whole folder at once.
 */
export function computerFiles(ask: HostAsk, computer: { link: string; env: string | null; name: string }): EndFiles {
  const piece = async (file: string, offset: number, length: number): Promise<Piece> => {
    const part = await ask<FsPart>("read_file_part", { path: file, offset, length });
    return { bytes: bytesOfBase64(part.dataBase64), size: part.size, version: part.version };
  };
  const hash = async (file: string): Promise<string | null> => (await ask<FsFileDigest[]>("file_digest", { paths: [file] }))[0]?.sha256 ?? null;
  return {
    end: { at: "computer", link: computer.link },
    name: computer.name,
    async list(folder, on) {
      const seen = await ask<FsFolder | unknown[]>("list_dir", { path: folder, facts: true });
      // a host a release behind knows nothing of `facts` and answers with names alone
      if (Array.isArray(seen)) throw new Error(`Update Docket on ${computer.name} to see its files here.`);
      on(seen.files.map((f) => ({ ...f, owner: null, group: null })), seen.folder);
    },
    async stat(file) {
      let found: ServerFile | undefined;
      await this.list(parentOf(file) ?? file, (rows) => {
        found = rows.find((r) => r.name === nameOf(file));
        return false;
      });
      if (!found) throw new ServersError("no-file", { what: file });
      return found;
    },
    piece,
    async open(file) {
      const before = await hash(file);
      const first = await piece(file, 0, SERVERS_PIECE_BYTES);
      if (first.size > SERVERS_EDIT_MAX_BYTES) throw new ServersError("too-large", { what: file });
      const whole = await wholeOf(first, (offset) => piece(file, offset, SERVERS_PIECE_BYTES));
      return { ...whole, version: before ?? "" };
    },
    async save(file, bytes, base) {
      if (base !== null && (await hash(file)) !== base) throw new ServersError("changed-since", { what: file, on: computer.name });
      if (base === null) await ask("create_path", { parent: parentOf(file) ?? "/", name: nameOf(file), isDir: false });
      if (base !== null || bytes.length) await ask("write_text_file", { path: file, content: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) });
      return (await hash(file)) ?? "";
    },
    makeFolder: async (at) => void (await ask("create_path", { parent: parentOf(at) ?? "/", name: nameOf(at), isDir: true })),
    async move(from, to) {
      if (parentOf(from) === parentOf(to)) return void (await ask("rename_path", { path: from, name: nameOf(to) }));
      const landed = plainPath(await ask<string>("move_path", { from, destParent: parentOf(to) ?? "/" }));
      if (landed !== to) await ask("rename_path", { path: landed, name: nameOf(to) });
    },
    async remove(at) {
      for (const path of at) await ask("delete_path", { path });
    },
    copyHere: async (from, folder) => void (await ask("copy_path", { from, destParent: folder })),
    place: (file) => (computer.env ? { at: "computer", env: computer.env, file } : null),
  };
}
