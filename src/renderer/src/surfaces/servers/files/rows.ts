import type { ServerFile } from "@shared/contract-servers";
import { compareEntries, kindOfEntry, type EntryKind, type FileSort } from "@shared/work/files";

/** What a pane shows of a folder's things: which kind each is, and in which order. */
export interface Row {
  name: string;
  kind: EntryKind;
  /** it opens as a folder: a folder, or a link to one */
  folder: boolean;
  size: number | undefined;
  changed: number | undefined;
  file: ServerFile;
}

/** Text a server is full of and the app's own table of kinds does not name. */
const TEXT = /\.(conf|cfg|cnf|config|env|properties|service|timer|socket|rules|list|lock|bash|zsh|fish|php|pl|lua|kt|swift|cs|scss|less|vue|svelte|graphql|proto|tf|hcl|gradle|crt|pem|pub|csr|diff|patch|pid|out|err)$|^\.[a-z][\w.-]*$|^(Dockerfile|Makefile|Caddyfile|Procfile|LICENSE|README|authorized_keys|known_hosts|hosts|passwd|group|fstab|crontab|sudoers|config)$/i;
const ARCHIVE = /\.(xz|bz2|zst|deb|rpm|dump|jar|iso)$/i;
export const LOG = /\.log(\.\d+)?$|^(syslog|messages|dmesg|auth|kern|catalina\.out)(\.\d+)?$/i;

export function kindOf(name: string): EntryKind {
  const { kind } = kindOfEntry(name);
  if (kind !== "other") return kind;
  return ARCHIVE.test(name) ? "archive" : TEXT.test(name) || LOG.test(name) ? "text" : "other";
}

export function rowOf(file: ServerFile): Row {
  const folder = file.kind === "folder" || (file.kind === "link" && file.leadsTo === "folder");
  return { name: file.name, kind: folder ? "folder" : kindOf(file.name), folder, size: folder ? undefined : file.size, changed: file.modifiedAt || undefined, file };
}

export const hiddenName = (name: string): boolean => name.startsWith(".");

/** New rows into those shown, in order: a long folder comes a page at a time, and what is there is not sorted again. */
export function mergeRows(shown: readonly Row[], came: readonly Row[], sort: FileSort): Row[] {
  const next = [...came].sort((a, b) => compareEntries(a, b, sort));
  if (!shown.length) return next;
  const out: Row[] = [];
  let i = 0;
  let j = 0;
  while (i < shown.length && j < next.length) out.push(compareEntries(shown[i]!, next[j]!, sort) <= 0 ? shown[i++]! : next[j++]!);
  while (i < shown.length) out.push(shown[i++]!);
  while (j < next.length) out.push(next[j++]!);
  return out;
}

/** `rwxr-xr-x`, as a server writes it. */
export const rightsWords = (mode: number): string => [6, 3, 0].map((at) => ["r", "w", "x"].map((letter, i) => ((mode >> at) & (4 >> i) ? letter : "-")).join("")).join("");
export const octal = (mode: number): string => (mode & 0o7777).toString(8).padStart(3, "0");
