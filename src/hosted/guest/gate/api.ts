import type { GuestCodeAsked, GuestCodeChecked, GuestCodeState } from "@shared/work/guestCode";
import { CODE_HANDLE, CODE_MS } from "@shared/work/guestCode";
import type { GuestSigninDone, GuestSigninStarted, SigninWay } from "@shared/work/guestSignin";
import { STARTING_EVERY_MS, STARTING_FOR_MS } from "../session";

/**
 * The gate's calls (src/shared/work/guestCode.ts for the mailed code, guestSignin.ts for a sign-in somewhere else),
 * each a POST of JSON carrying the link's secret, and what the page keeps while a code is out. No React, so a test
 * drives it.
 *
 * A call is answered, or it failed in one of four ways: the link is `gone` (403: ended, revoked, or it asks no one
 * who they are any more), the person was `removed`, the caller is past a limit (`busy`, in the host's words), or the
 * host is out of reach (`down`). A host that is starting (503) is asked again every two seconds for two minutes, as
 * the open is: a start is never an end.
 */

export const WORDS = {
  busy: "Too many tries from here. Try again in a few minutes.",
  down: "This page cannot be reached right now. Try again in a minute.",
} as const;

export type Failed = { ok: false; why: "gone" | "removed" | "busy" | "down"; words: string };
export type Answer<T> = { ok: true; value: T } | Failed;

export interface GateApi {
  ask(body: { email: string; name: string; handle: string; website: string }): Promise<Answer<GuestCodeAsked>>;
  check(body: { email: string; code: string; handle: string; name?: string }): Promise<Answer<GuestCodeChecked>>;
  state(handle: string): Promise<Answer<GuestCodeState>>;
  /** A sign-in at a provider, started: where to send the browser, and the state to stash under. Absent where a test's host has none. */
  start?(way: SigninWay): Promise<Answer<GuestSigninStarted>>;
  /** A sign-in come back (`state` and the provider's `code`), or a held proof given a name (`ticket`). */
  finish?(body: { state: string; code: string } | { ticket: string; name: string }): Promise<Answer<GuestSigninDone>>;
}

export function gateApi(
  link: { id: string; secret: string },
  origin: string,
  fetchFn: typeof fetch = (...a) => fetch(...a),
  o: { now?(): number; sleep?(ms: number): Promise<void> } = {},
): GateApi {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const post = async <T>(path: string, body: object): Promise<Answer<T>> => {
    const began = now();
    for (;;) {
      let res: Response;
      try {
        res = await fetchFn(`${origin}/g/${link.id}/who/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: link.secret, ...body }), credentials: "omit" });
      } catch {
        return { ok: false, why: "down", words: WORDS.down };
      }
      if (res.status === 503 && now() - began < STARTING_FOR_MS) {
        await sleep(STARTING_EVERY_MS);
        continue;
      }
      const said = (await res.json().catch(() => null)) as { error?: unknown; state?: unknown; code?: unknown } | null;
      if (res.status === 403) return said?.error === "removed" ? { ok: false, why: "removed", words: "" } : { ok: false, why: "gone", words: "" };
      // 409: the way was turned off since the gate was drawn. Said in the host's words, as a limit is.
      if (res.status === 429 || res.status === 409) return { ok: false, why: "busy", words: typeof said?.error === "string" && said.error && said.error.length < 200 ? said.error : WORDS.busy };
      if (!res.ok || !said || (typeof said.state !== "string" && typeof said.code !== "string")) return { ok: false, why: "down", words: WORDS.down };
      return { ok: true, value: said as T };
    }
  };
  return {
    ask: (body) => post("code", body),
    check: (body) => post("code/check", body),
    state: (handle) => post("code/state", { handle }),
    start: async (way) => {
      const got = await post<GuestSigninStarted>("start", { way });
      // Only an https address is somewhere to send a browser: every provider's sign-in is one.
      return got.ok && (typeof got.value.url !== "string" || !/^https:\/\//.test(got.value.url)) ? { ok: false, why: "down", words: WORDS.down } : got;
    },
    finish: (body) => post("finish", body),
  };
}

/** A handle for one ask: 32 random bytes, base64url. A code works only with the handle that asked for it. */
export function newHandle(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const bytes = random(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What the page keeps while a code is out, in this tab alone: the handle that asked, what was typed, and when. */
export interface Asked {
  handle: string;
  email: string;
  name: string;
  at: number;
}

export const askedKey = (linkId: string): string => `tc-guest-code:${linkId}`;

export interface Kept {
  get(): string | null;
  set(v: string | null): void;
}

/** The ask this tab is waiting on, while its code can still be typed; null when there is none (or what is kept is not one). */
export function askedOf(kept: Kept, now = Date.now()): Asked | null {
  try {
    const a = JSON.parse(kept.get() ?? "null") as Asked | null;
    if (!a || typeof a.handle !== "string" || !CODE_HANDLE.test(a.handle) || typeof a.email !== "string" || typeof a.name !== "string" || typeof a.at !== "number") return null;
    return a.at + CODE_MS > now ? a : null;
  } catch {
    return null;
  }
}
