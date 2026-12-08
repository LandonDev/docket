/**
 * Whether this host offers the Antigravity provider (`agy acp`, docs/agents/antigravity.md).
 * The one rule every list that names providers goes through: the catalog's rows, the
 * spawn tables, the tools' provider enums, the bridge, the pickers and Settings. A
 * provider half built shows nowhere, so every landing is safe to offer his Mac.
 */
export interface AntigravityHost {
  /** A supported `agy` was found on this host (G2 feeds it from drivers/binaries.ts). */
  installed: boolean
  /** A Google account is signed in on this host (G5 feeds it from the sign-in flow). */
  signedIn: boolean
}

export function antigravityOffered(host: AntigravityHost): boolean {
  return host.installed && host.signedIn
}

let host: AntigravityHost = { installed: false, signedIn: false }

/** This host's facts, false until the threads that find `agy` and sign it in report them. */
export function antigravityHost(): AntigravityHost {
  return host
}

export function setAntigravityHost(next: Partial<AntigravityHost>): void {
  host = { ...host, ...next }
}

/** Whether this host offers it now. */
export const antigravityOfferedHere = (): boolean => antigravityOffered(host)
