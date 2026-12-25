import type { ServerActor, ServersMethod, ServersParams } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { dropConfirm, headConfirm, type Pending } from "../../../chrome/confirmQueue";
import { computerFiles, type Call } from "./ends";
import type { Computer } from "./desk";
import { nameOf } from "./paths";

/** A service with no SSH behind it and a computer of a few files, for the tests of this screen. */
export const OWNER: ServerActor = { who: "owner", via: "window" };

export function fakeServers(): { fake: FakeServers; call: Call; asked: { method: ServersMethod; params: unknown }[] } {
  const fake = new FakeServers({ state: sampleServers() });
  const asked: { method: ServersMethod; params: unknown }[] = [];
  const call = (async (method: ServersMethod, params: ServersParams<ServersMethod>) => {
    asked.push({ method, params });
    try {
      const answer = await fake.call({ method, params, by: OWNER } as never);
      if ("waits" in answer) throw new Error("it waits");
      return answer.done;
    } catch (err) {
      // as the window hears it: the host's one line
      const { code, words } = err as { code?: string; words?: string };
      throw code ? new Error(`servers/${code}: ${words}`) : err;
    }
  }) as Call;
  return { fake, call, asked };
}

export interface FakeComputer {
  computer: Computer;
  disk: Map<string, string | null>;
  asked: { command: string; args: Record<string, unknown> }[];
}
/** `disk`: a path to its text, or null for a folder. */
export function fakeComputer(files: Record<string, string | null>, home = "/Users/fake"): FakeComputer {
  const disk = new Map(Object.entries({ [home]: null, ...files }));
  const asked: FakeComputer["asked"] = [];
  const up = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";
  const whole = (path: string): string => path.replace(/^~/, home);
  const carry = (from: string, to: string, keep: boolean): string => {
    for (const [path, text] of [...disk])
      if (path === from || path.startsWith(`${from}/`)) {
        disk.set(to + path.slice(from.length), text);
        if (!keep) disk.delete(path);
      }
    return to;
  };
  const ask = async (command: string, args: Record<string, unknown>): Promise<unknown> => {
    asked.push({ command, args });
    const path = whole(String(args.path ?? args.from ?? (args.paths as string[] | undefined)?.[0] ?? ""));
    if (command === "list_dir") {
      if (disk.get(path) !== null) throw new Error(`No such folder: ${path}`);
      const inside = [...disk].filter(([p]) => p !== path && up(p) === path);
      return { folder: path, files: inside.map(([p, text]) => ({ name: nameOf(p), kind: text === null ? "folder" : "file", leadsTo: null, target: null, size: text?.length ?? 0, modifiedAt: 1_798_000_000_000, mode: 0o644 })) };
    }
    if (command === "read_file_part") {
      const bytes = new TextEncoder().encode(disk.get(path) ?? "");
      const from = Number(args.offset);
      return { dataBase64: btoa(String.fromCharCode(...bytes.subarray(from, from + Number(args.length)))), size: bytes.length, version: "v" };
    }
    if (command === "file_digest") return [{ sha256: disk.has(path) ? `sha of ${disk.get(path)}` : null }];
    if (command === "write_text_file") return void disk.set(path, String(args.content));
    if (command === "create_path") return void disk.set(`${whole(String(args.parent))}/${String(args.name)}`, args.isDir ? null : "");
    if (command === "rename_path") return carry(path, `${up(path)}/${String(args.name)}`, false);
    if (command === "move_path") return carry(path, `${String(args.destParent)}/${nameOf(path)}`, false);
    if (command === "copy_path") return carry(path, `${String(args.destParent)}/${nameOf(path)} 2`, true);
    if (command === "delete_path") return void [...disk.keys()].forEach((p) => (p === path || p.startsWith(`${path}/`)) && disk.delete(p));
    throw new Error(`the fake knows no ${command}`);
  };
  return { computer: { files: computerFiles(ask as never, { link: "local", env: "env_mac", name: "this Mac" }), label: "This Mac", here: true }, disk, asked };
}

/** Answers the question he is asked now, and says what it was. */
export function answerConfirm(as: "action" | "other" | "cancel"): Pending {
  const head = headConfirm();
  if (!head) throw new Error("he is asked nothing");
  dropConfirm(head);
  if (!(as === "action" && head.run)) head.resolve(as === "action" ? true : as === "other" ? "other" : false);
  return as === "action" && head.run ? { ...head, run: () => head.run!().then(() => head.resolve(true)) } : head;
}
