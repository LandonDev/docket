/** Display path with home collapsed to `~`. */
export function prettyCwd(cwd: string): string {
  const trimmed = cwd.replace(/\/+$/, "") || "/";
  if (trimmed === "~") return "~";

  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length >= 2 && (parts[0] === "Users" || parts[0] === "home")) {
    const rest = parts.slice(2).join("/");
    return rest ? `~/${rest}` : "~";
  }
  return trimmed;
}

export function parentPath(path: string): string {
  const trimmed = path.replace(/\/+$/, "") || "/";
  const i = trimmed.lastIndexOf("/");
  if (i <= 0) return "/";
  return trimmed.slice(0, i);
}

export function rebasePath(path: string, from: string, to: string): string {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
  return path;
}

export function isEqualOrInside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export function joinPath(parent: string, relative: string): string {
  const base = parent.replace(/\/+$/, "") || "/";
  const parts = relative.split(/[/\\]/).filter((part) => part && part !== ".");
  let out = base;
  for (const part of parts) {
    if (part === "..") {
      out = parentPath(out);
      continue;
    }
    out = out === "/" ? `/${part}` : `${out}/${part}`;
  }
  return out;
}

export type FileHref = {
  path: string;
  line?: number;
  column?: number;
};

/** A workspace file href with its `:line`, `:line:col` or `#Lline` read off before resolving. */
export function parseFileHref(href: string, cwd?: string): FileHref | undefined {
  const value = href.trim().replace(/\\/g, "/");
  const at = value.match(/(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L\d+)?)$/);
  const path = resolveWorkspacePath(value, cwd);
  if (!path) return undefined;
  const line = at ? Number(at[1] ?? at[3]) : undefined;
  if (!line) return { path };
  const column = at?.[2] ? Number(at[2]) : undefined;
  return column ? { path, line, column } : { path, line };
}

export type LinkHref = FileHref & {
  /** The computer the address names (`file://macbook-pro/Users/…`). */
  computer?: string;
};

const LINE_TAIL = /(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L\d+)?)$/;
const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * A markdown link's address as the file it names, or undefined for any other address (http, mail, `#…`, a script). Every
 * shape a thread writes is read: a whole path, `~/…`, `C:\…`, `file://…` with or without a computer's name, and a bare
 * name against the thread's folder, each with its `:line`. The address comes as the parser encodes it (`%20`, `%5C`).
 */
export function parseLinkHref(href: string, cwd?: string): LinkHref | undefined {
  const value = href.trim().replace(/^sandbox:/i, "");
  const at = LINE_TAIL.exec(value);
  let path = at ? value.slice(0, at.index) : value;
  // A bare word and a number is another address (`tel:1`, `localhost:3000`), but for the files known by such a name.
  if (at && value[at.index] === ":" && /^[^./\\~]+$/.test(path) && !/^(make|docker|gem|rake|proc)file$/i.test(path)) return undefined;
  let computer: string | undefined;
  const url = /^file:\/\/([^/\\]*)(.*)$/i.exec(path);
  if (url) {
    const host = decoded(url[1]!);
    if (/^([a-z]:|~|\.{1,2})$/i.test(host)) path = host + url[2]!;
    else {
      path = url[2]!.replace(/^\/(?=~\/)/, "");
      if (host && host.toLowerCase() !== "localhost") computer = host;
    }
  }
  path = decoded(path).replace(/\\/g, "/").replace(/^\/(?=[a-z]:\/)/i, "");
  if (!path || /^[#?]/.test(path) || path.includes("\0") || path.includes("://") || (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:\//i.test(path))) return undefined;
  if (!/^(\/|~\/|~$|[a-z]:\/)/i.test(path)) {
    if (!cwd) return undefined;
    path = joinPath(cwd, path);
  }
  const line = at ? Number(at[1] ?? at[3]) : 0;
  const column = at?.[2] ? Number(at[2]) : 0;
  return { path, ...(line ? { line } : {}), ...(line && column ? { column } : {}), ...(computer ? { computer } : {}) };
}

/** Absolute path for a workspace file href, or `undefined` if it is not a local file. */
export function resolveWorkspacePath(
  href: string,
  cwd?: string,
): string | undefined {
  let value = href.trim().replace(/^sandbox:/i, "");
  if (!value || /^(https?:|mailto:|tel:)/i.test(value)) return undefined;

  if (value.startsWith("file://")) {
    try {
      value = decodeURIComponent(value.slice("file://".length));
    } catch {
      value = value.slice("file://".length);
    }
  }

  value = value.replace(/\\/g, "/").replace(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, "");
  if (!value || value === "." || value.startsWith("#") || value.startsWith("?") || value.includes("://")) {
    return undefined;
  }
  // A drive letter is a path. Other schemes must never become cwd-relative files.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:\//i.test(value)) return undefined;
  if (value.startsWith("~/")) return value; // The thread host expands home (fspaths.ts).
  if (!looksLikeFilePath(value)) return undefined;

  if (/^[A-Za-z]:\//.test(value)) return value;
  if (value.startsWith("/")) {
    return /^\/[A-Za-z]:\//.test(value) ? value.slice(1) : value;
  }
  if (!cwd || cwd === "~") return undefined;
  return joinPath(cwd, value);
}

function looksLikeFilePath(value: string): boolean {
  if (value.startsWith("/") || /^[A-Za-z]:\//.test(value)) return true;
  if (value.includes("/")) return true;
  return /\.[A-Za-z][A-Za-z0-9+]{0,11}$/.test(value);
}

export function prettyParent(path: string): string {
  return prettyCwd(parentPath(path));
}

/** Path relative to cwd when it lives under the project, otherwise unchanged. */
export function displayPath(path: string, cwd?: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = cwd?.replace(/\\/g, "/").replace(/\/+$/, "");
  if (base && base !== "~") {
    if (normalized === base) {
      return normalized.split("/").filter(Boolean).pop() || normalized;
    }
    const prefix = `${base}/`;
    if (normalized.startsWith(prefix)) {
      return normalized.slice(prefix.length);
    }
  }
  return normalized;
}

/** Folder name for tab labels — `~` when the cwd is home. */
export function projectName(cwd: string): string {
  if (!cwd || prettyCwd(cwd) === "~") return "~";
  const trimmed = cwd.replace(/\/+$/, "") || "/";
  const parts = trimmed.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}
