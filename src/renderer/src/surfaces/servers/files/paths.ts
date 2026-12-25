/** Paths as the files screen says them: `/` between names on every machine, a Windows computer's drive in front. */

const DRIVE = /^[A-Za-z]:(\/|$)/;

/** Windows' own way of writing one, as the rest of this screen reads it. */
export const plainPath = (path: string): string => (/^[A-Za-z]:\\|^\\\\/.test(path) ? path.replaceAll("\\", "/") : path);
export const isWhole = (path: string): boolean => path.startsWith("/") || path === "~" || path.startsWith("~/") || DRIVE.test(path);
export const joinPath = (folder: string, name: string): string => (folder.endsWith("/") ? `${folder}${name}` : `${folder}/${name}`);
export const nameOf = (path: string): string => path.replace(/\/+$/, "").split("/").at(-1) || path;

/** The folder a thing lies in; null at the top. */
export function parentOf(path: string): string | null {
  const at = path.replace(/\/+$/, "");
  if (!at || /^[A-Za-z]:$/.test(at)) return null;
  const cut = at.lastIndexOf("/");
  if (cut < 0) return null;
  const up = at.slice(0, cut);
  return up === "" ? "/" : /^[A-Za-z]:$/.test(up) ? `${up}/` : up;
}

export interface Crumb {
  name: string;
  path: string;
}
/** The way down to a folder, its top first. */
export function crumbsOf(folder: string): Crumb[] {
  const out: Crumb[] = [];
  for (let at: string | null = folder; at !== null; at = parentOf(at)) out.unshift({ name: parentOf(at) === null ? at.replace(/^([A-Za-z]:)\/$/, "$1") : nameOf(at), path: at });
  return out;
}

/** What he typed, from the folder he stands in: `..` and a name alone work as they do in a shell. */
export function typedPath(typed: string, folder: string): string {
  const text = plainPath(typed.trim());
  if (!text) return folder;
  if (text === "~" || text.startsWith("~/")) return text.replace(/(.)\/+$/, "$1");
  const whole = isWhole(text) ? text : joinPath(folder, text);
  const top = /^[A-Za-z]:/.exec(whole)?.[0] ?? "";
  const names: string[] = [];
  for (const name of whole.slice(top.length).split("/")) {
    if (name === "..") names.pop();
    else if (name && name !== ".") names.push(name);
  }
  return `${top}/${names.join("/")}`;
}

/** Whether `path` is the folder or lies in it. */
export const isIn = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);

/** Why a thing cannot have this name; null when it can. What only Windows forbids is Windows' to refuse. */
export function nameFault(name: string): string | null {
  if (!name.trim()) return "A name needs at least one letter.";
  if (name === "." || name === "..") return "That name is not allowed.";
  if (name.includes("/")) return "A name cannot hold /";
  if (name.includes("\0")) return "That name is not allowed.";
  if (new TextEncoder().encode(name).length > 255) return "That name is too long.";
  return null;
}
