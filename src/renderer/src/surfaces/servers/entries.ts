import { ServerHostSchema, ServerUserSchema, type Server } from "@shared/contract-servers";

/**
 * What he pastes to add servers: one a line, as `user@host:port name`, `ssh://…`, or an ssh command. Only the address is
 * needed. Pure; what a line lacks, the dialog's own fields give.
 */
export interface Entry {
  host: string;
  user: string | null;
  port: number | null;
  /** as he named it after the address */
  name: string | null;
  /** `-J`, as it was written: one of his servers, by name or address */
  jump: string | null;
}
export interface Entries {
  entries: Entry[];
  /** the first line that is no address, as he wrote it */
  bad: string | null;
}

/** ssh's options that take a word after them (ssh(1)), so that word is not read as the address. */
const TAKES = "BbcDEeFIiJLlmOoPpRSWw";

/** Words as a shell splits them: quotes hold spaces. */
const words = (line: string): string[] => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);

const portOf = (text: string | undefined): number | null => {
  const n = Number(text);
  return text && /^\d+$/.test(text) && n >= 1 && n <= 65535 ? n : null;
};

/** `user@host:port`, `[v6]:port` or a bare v6; null when it is none. */
function address(text: string): Pick<Entry, "host" | "user" | "port"> | null {
  const url = text.replace(/^ssh:\/\//i, "").replace(/\/$/, "");
  const cut = url.lastIndexOf("@");
  // `user:password@host` is not read: a password is typed in its own field
  const user = cut >= 0 ? url.slice(0, cut) : null;
  const rest = url.slice(cut + 1);
  // more than one colon and no brackets is a bare IPv6, with no port
  if (/:.*:/.test(rest) && !rest.startsWith("[") && !/^[0-9A-Fa-f:.]+(?:%\w+)?$/.test(rest)) return null;
  const found = /^\[([0-9A-Fa-f:.%\w-]+)\](?::(\d+))?$/.exec(rest) ?? (/^[^:]*:[^:]*$/.test(rest) ? /^([^:]+):(\d+)$/.exec(rest) : [rest, rest]);
  if (!found) return null;
  const host = found[1]!;
  const port = portOf(found[2]);
  if (found[2] !== undefined && port === null) return null;
  if (!ServerHostSchema.safeParse(host).success || (user !== null && !ServerUserSchema.safeParse(user).success)) return null;
  return { host, user, port };
}

function command(line: string): Entry | null {
  const [, ...rest] = words(line);
  const entry: Omit<Entry, "host"> & { host: string | null } = { host: null, user: null, port: null, name: null, jump: null };
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    if (!word.startsWith("-") || word === "-") {
      // what follows the address is a command to run there
      const at = address(word);
      return at ? { ...entry, host: at.host, user: at.user ?? entry.user, port: at.port ?? entry.port } : null;
    }
    // `-p2222` and `-vp 2222` both
    const letter = [...word.slice(1)].findIndex((c) => TAKES.includes(c));
    if (letter < 0) continue;
    const option = word[letter + 1]!;
    const value = word.slice(letter + 2) || rest[++i];
    if (value === undefined) return null;
    const set = option === "o" ? /^\s*(\w+)\s*[=\s]\s*(.+)$/.exec(value) : null;
    const is = set ? set[1]!.toLowerCase() : option;
    const said = set ? set[2]!.trim() : value;
    if (is === "p" || is === "port") entry.port = portOf(said);
    else if (is === "l" || is === "user") entry.user = ServerUserSchema.safeParse(said).success ? said : null;
    else if (is === "J" || is === "proxyjump") entry.jump = said === "none" ? null : said;
  }
  return null;
}

export function readEntry(line: string): Entry | null {
  const text = line.trim().replace(/^\$\s+/, "");
  if (/^ssh\s/.test(text)) return command(text);
  const [first, ...rest] = text.split(/[\s,;]+/);
  const at = first ? address(first) : null;
  if (at) {
    // a port may stand after a space too, as a table has it
    const port = at.port ?? portOf(rest[0]);
    const name = rest.slice(at.port === null && port !== null ? 1 : 0).join(" ").slice(0, 80);
    return { ...at, port, name: name || null, jump: null };
  }
  return null;
}

/** Every line that says something. A `#` starts a remark. The same address twice is one. */
export function readEntries(text: string): Entries {
  const out: Entries = { entries: [], bad: null };
  const seen = new Set<string>();
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const entry = readEntry(line);
    if (!entry) {
      out.bad ??= line.trim();
      continue;
    }
    const key = `${entry.user ?? ""}@${entry.host.toLowerCase()}:${entry.port ?? 22}`;
    if (!seen.has(key)) out.entries.push(entry);
    seen.add(key);
  }
  return out;
}

/** The server of his a `-J` names. Null when he has none such, or it names several in a row. */
export function jumpOf(servers: readonly Server[], jump: string): Server | null {
  const byName = servers.find((s) => s.name.toLowerCase() === jump.toLowerCase());
  const at = byName ? null : readEntry(jump);
  return byName ?? servers.find((s) => at && s.host.toLowerCase() === at.host.toLowerCase() && (at.user === null || at.user === s.user) && (at.port ?? 22) === s.port) ?? null;
}
