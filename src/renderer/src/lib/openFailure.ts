import { nameInLine } from "./hostWords";

// Read only when a file fails to open (the editor, the media viewer, Work's error words), so never in the first paint.

/**
 * The line under "Couldn't open <name>" when a read failed on `hostName`
 * (null for this machine). The server's message carries the path and
 * node's spelling; the header already names the file, so a missing one
 * says where it is missing from and nothing else.
 */
export function openFailureText(message: string, hostName: string | null): string {
  if (/\bENOENT\b/.test(message)) return missingFileText(hostName);
  return fenceWords(message, hostName) ?? message;
}

/**
 * The path fence's refusal of a read (remote/fence.ts) as one line, or null for anything else: his own desktop reads
 * any file but keys and sign-ins, so a refusal is either one of those or a key that may read only project files.
 * The Code viewer and Work's error words both say it this way.
 */
export function fenceWords(message: string, hostName: string | null): string | null {
  const Host = hostName ?? "That computer";
  if (/^forbidden: \S+ names a key or sign-in/i.test(message)) return `${Host} does not share keys or sign-ins.`;
  if (/^forbidden: fs\.\S+ is outside app-managed roots/i.test(message)) return `${Host} lets this device open only the files of its projects.`;
  return null;
}

/** A missing file, said the same way by the editor and the media viewer. */
export function missingFileText(hostName: string | null): string {
  return hostName ? `No such file on ${nameInLine(hostName)}.` : "No such file.";
}
