import type { MirrorEnvironment } from "@shared/launchMirror";
import { LOCAL_ENVIRONMENT_ID, registry, savedEnvironment, type EnvLink } from "../../../lib/connection";
import { SendFailure } from "./send";

/**
 * The sheet's sockets. It lists nothing over them: its targets come from
 * this computer's launch mirror. A send opens this computer's own server
 * (the files are read from it, and a saved key's ticket is minted there)
 * and the one computer the target names; a minute after the sheet hides
 * with nothing on its way, every socket closes, so a hidden sheet is not
 * one more window each host pushes to.
 */

export const OPEN_WAIT_MS = 12_000;
const IDLE_CLOSE_MS = 60_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = 0;

function ensureLocal(port: number, platform: string): void {
  if (registry.has(LOCAL_ENVIRONMENT_ID)) return;
  registry.add({ id: LOCAL_ENVIRONMENT_ID, name: platform === "win32" ? "This PC" : "This Mac", routes: [{ url: `ws://127.0.0.1:${port}`, kind: "loopback", credential: "implicit" }], credentialRef: null, ...(platform ? { platform } : {}) });
}

function opened(link: EnvLink, ms: number): Promise<void> {
  if (link.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const off = link.onOpen(() => {
      clearTimeout(wait);
      off();
      resolve();
    });
    const wait = setTimeout(() => {
      off();
      reject(new SendFailure("unreachable"));
    }, ms);
  });
}

export interface Links {
  to(environmentId: string): Promise<EnvLink>;
  /** A send began or ended: sockets stay while one is on its way. */
  busy(on: boolean): void;
  /** The sheet hid: close the sockets once nothing has been on its way for a while. */
  idle(): void;
}

export function sheetLinks(port: () => Promise<number | null>, platform: string, environments: () => readonly MirrorEnvironment[]): Links {
  const rest = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    async to(environmentId) {
      rest();
      const p = await port();
      if (!p) throw new SendFailure("unreachable");
      ensureLocal(p, platform);
      if (!registry.has(environmentId)) {
        const row = environments().find((e) => e.id === environmentId);
        if (!row) throw new SendFailure("unreachable");
        registry.add(savedEnvironment(row));
      }
      const link = registry.linkOf(environmentId);
      await opened(link, OPEN_WAIT_MS);
      return link;
    },
    busy(on) {
      inFlight += on ? 1 : -1;
      if (on) rest();
    },
    idle() {
      rest();
      timer = setTimeout(() => {
        timer = null;
        if (inFlight === 0) registry.reset();
      }, IDLE_CLOSE_MS);
    },
  };
}
