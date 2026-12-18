import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { EditorFaceFor } from "work-kit/editor";
import type { GuestSource, GuestWho } from "@shared/contract-work-guests";
import { guestOf } from "@shared/work/guestAccess";
import type { CanvasSource, SectorKey } from "@shared/work";
import type { Presence } from "../canvas/kind";
import { heldFacePicture, onFacePictures, readFacePicture, type HostFaces } from "../mail/face";
import { useThreadJob } from "../mail/threadJob";
import { faceMap, type FaceRow } from "../people/model";
import { linkIsDown } from "../shell/hostLinkDown";
import { useLifeosQuery, useLifeosSession } from "../shell/lifeos";
import { registry } from "../../lib/connection";
import { guestsCall, guestSource } from "./api";

/**
 * A guest's face in his own window (docs/agents/work-guests.md "Whose name a caret carries"). Presence names a guest
 * by a principal and never by an address: this window asks the item's host who each one a view shows is
 * (`work.guests.who`, which no thread and no guest may ask), and looks a face up by that address the way Mail does: the picture LifeOS holds
 * (`mail:faces`), else the host's (`HostFacesScope`: Outlook's directory, under its own rules), else initials. The
 * picture a guest's own sign-in gave is for other guests' pages; this window cannot load it and does not draw it.
 */

const NOBODY: GuestWho = {};

/**
 * What this window was told of one item's guests, kept only while a view of the item is open and only until its
 * guests change. `who` holds the people a view asked about and no one else under the item's links; `asked` is every
 * principal asked about so far; `at` is the host that answered (the one that serves the item); `gen` is the newest
 * ask, whose answer alone is taken. Replaced, never changed in place: a view holds it as its snapshot.
 */
interface Held {
  who: GuestWho;
  asked: ReadonlySet<string>;
  at: string | null;
  gen: number;
}
const held = new Map<string, Held>();
/** How many open views read each entry: the last one closing lets go of it, and of the addresses in it. */
const readers = new Map<string, number>();
const wakes = new Set<() => void>();
let asks = 0;
const subscribe = (wake: () => void) => {
  wakes.add(wake);
  return () => void wakes.delete(wake);
};
const wakeAll = (): void => {
  for (const wake of wakes) wake();
};

/** Tests: what this window was told is forgotten. */
export const forgetGuestWho = (): void => {
  held.clear();
  readers.clear();
  drops.clear();
};
/** Tests: the items this window holds an answer for. */
export const guestWhoKept = (): string[] => [...held.keys()];

/** The host said no to this caller (a key that may not ask): it is not asked again. Anything else is a failure of the moment. */
const refusal = (err: unknown): boolean => /^(forbidden:|Only the owner)/.test(err instanceof Error ? err.message : String(err));

/**
 * Asks who the people a view shows on an item are: once for each person, and again only for someone not asked about
 * yet. The ask goes to the view's host and is sent on to the host that serves the item (`guestsCall`), which is asked
 * directly after that. Only the newest ask's answer is taken, and of it only the people asked about. A refusal
 * leaves initials for good; a failure of the moment (the link dropped) forgets that they were asked, so they are asked
 * again when the link is back, the people change or the view opens again.
 */
function askWho(env: string, key: string, source: string, people: readonly string[]): void {
  const was = held.get(key) ?? { who: NOBODY, asked: new Set<string>(), at: null, gen: 0 };
  if (people.every((principal) => was.asked.has(principal))) return;
  const gen = ++asks;
  const asked = new Set([...was.asked, ...people]);
  held.set(key, { ...was, asked, gen });
  const newest = (): Held | null => {
    const now = held.get(key);
    return now?.gen === gen ? now : null;
  };
  void guestsCall<GuestWho>(was.at ?? env, "work.guests.who", { source: JSON.parse(source) as GuestSource }).then(
    ({ env: at, value }) => {
      const now = newest();
      if (!now) return;
      const all = value && typeof value === "object" ? value : NOBODY;
      const who: GuestWho = {};
      for (const principal of now.asked) if (all[principal]) who[principal] = all[principal];
      held.set(key, { ...now, who, at });
      wakeAll();
    },
    (err: unknown) => {
      const now = newest();
      // Asked again another time: only those already answered for stay asked.
      if (!now || refusal(err)) return;
      held.set(key, { ...now, asked: new Set(Object.keys(now.who)) });
      wakeAll();
    },
  );
}

/** How many times each item's guests changed while a view of it was open: a view asks again when its count moves. */
const drops = new Map<string, number>();

/** An item's guests changed on its host (a person proved, was removed or let back in, a rule or a link changed): what was told is dropped, and the open views ask again. */
function forget(key: string): void {
  const was = held.get(key);
  if (!was) return;
  // Where the item is served is no secret of its guests: kept, so the next ask goes straight there.
  held.set(key, { who: NOBODY, asked: new Set(), at: was.at, gen: 0 });
  drops.set(key, (drops.get(key) ?? 0) + 1);
  wakeAll();
}

const NO_PEOPLE: readonly string[] = [];
const NO_WAIT = () => () => {};
const onLinks = (wake: () => void) => registry.subscribe(wake);

/**
 * Who each guest principal a view shows on an item is: principal to `{email, name}`, for those principals and no one
 * else; empty until the host answers and for an item no link can be for. With no guest shown, nothing is asked,
 * watched or kept.
 */
export function useGuestWho(env: string, source: CanvasSource, principals: readonly string[]): GuestWho {
  const from = guestSource(source);
  const sourceKey = from ? JSON.stringify(from) : null;
  // Only a person under a link that asks who its guest is has an address: a plain link's one guest has none.
  const named = [...new Set(principals.filter((principal) => guestOf(principal)?.person))].sort().join("\n");
  const people = useMemo(() => (named ? named.split("\n") : NO_PEOPLE), [named]);
  const key = sourceKey && people.length ? `${env}|${sourceKey}` : null;
  const entry = useSyncExternalStore(subscribe, () => (key ? (held.get(key) ?? null) : null));
  const dropped = useSyncExternalStore(subscribe, () => (key ? (drops.get(key) ?? 0) : 0));
  const at = entry?.at ?? env;
  // The link coming back is a reason to ask again for those a dropped link left unanswered.
  const down = useSyncExternalStore(key ? onLinks : NO_WAIT, () => (key ? linkIsDown(registry.statusOf(at)) : false));
  useEffect(() => {
    if (!key) return;
    readers.set(key, (readers.get(key) ?? 0) + 1);
    return () => {
      const left = (readers.get(key) ?? 1) - 1;
      if (left > 0) return void readers.set(key, left);
      // The last view of the item closed: its guests' addresses go with it.
      readers.delete(key);
      held.delete(key);
      drops.delete(key);
    };
  }, [key]);
  // The rows live on the host that serves the item, and so does the word that they changed.
  useEffect(() => {
    if (!key) return;
    const offs = [...new Set([env, at])].map((host) => registry.linkOf(host).onPush((push) => push.push === "work.guests" && forget(key)));
    return () => offs.forEach((off) => off());
  }, [env, at, key]);
  useEffect(() => {
    if (key && sourceKey && !down) askWho(env, key, sourceKey, people);
  }, [env, key, sourceKey, people, down, dropped]);
  const who = entry?.who ?? NOBODY;
  return useMemo(() => {
    const out: GuestWho = {};
    for (const principal of people) if (who[principal]) out[principal] = who[principal];
    return Object.keys(out).length ? out : NOBODY;
  }, [who, people]);
}

export interface GuestFaces {
  /** The people in the bar, each guest with their address and LifeOS's picture for it, and without the picture presence carried. */
  dress(people: readonly Presence[]): readonly Presence[];
  /** The host's faces for the bar's `HostFacesScope`; null until a guest with an address is here. */
  hostFaces: HostFaces | null;
  /** Whose picture a caret or a comment wears (work-kit `EditorKit.faceFor`): a guest's looked-up face or none; anyone else's as sent. */
  faceFor: EditorFaceFor;
}

/** Mail's chunk, where the host's faces are asked for: loaded only once a guest with an address is here. */
const loadHostFaces = () => import("../mail/boxFaces");

/** The host's face store for a job. */
function useHostFaces(env: string, workspaceId: string | null, sector: string | null): HostFaces | null {
  const [faces, setFaces] = useState<HostFaces | null>(null);
  useEffect(() => {
    if (!workspaceId) return setFaces(null);
    let on = true;
    void loadHostFaces().then(
      (m) => void (on && setFaces(m.hostFacesFor(env, workspaceId, sector))),
      () => undefined,
    );
    return () => void (on = false);
  }, [env, workspaceId, sector]);
  return workspaceId ? faces : null;
}

export function useGuestFaces(env: string, item: { sessionId: string; source: CanvasSource }, principals: readonly string[]): GuestFaces {
  const who = useGuestWho(env, item.source, principals);
  const any = Object.keys(who).length > 0;
  const job = useThreadJob(item.sessionId);
  const sector = (job?.sector ?? null) as SectorKey | null;
  // LifeOS's index of faces is read only while a guest with an address is here.
  const lifeos = useLifeosSession(any ? env : "", sector);
  const rows = useLifeosQuery<FaceRow[]>(lifeos, "mail:faces", {});
  const base = (lifeos.client as { url?: string } | null)?.url;
  const value = rows.status === "ready" ? rows.value : undefined;
  const pictures = useMemo(() => faceMap(value, base ? `${base}/api/storage/` : null), [value, base]);
  const hostFaces = useHostFaces(env, any && job ? job.id : null, sector);
  // A caret and a comment are drawn outside the bar's faces, so they ask for theirs here: LifeOS's picture read as
  // bytes, else the host's, wanted while the item is open.
  const addresses = useMemo(() => [...new Set(Object.values(who).map((p) => p.email))], [who]);
  useEffect(() => {
    const offs = addresses.map((address) => {
      const stored = pictures.get(address.toLowerCase());
      if (stored) return void readFacePicture(stored);
      return hostFaces?.want(address);
    });
    return () => offs.forEach((off) => off?.());
  }, [addresses, pictures, hostFaces]);
  const drawn = (address: string): string | undefined => {
    const stored = pictures.get(address.toLowerCase());
    return stored ? heldFacePicture(stored) : hostFaces?.get(address);
  };
  // One word of what is drawn now, so a picture that lands is put on the comment it belongs to.
  const found = useSyncExternalStore(
    useMemo(() => {
      if (!any) return NO_WAIT;
      return (wake: () => void) => {
        const offs = [onFacePictures(wake), hostFaces?.subscribe(wake)];
        return () => offs.forEach((off) => off?.());
      };
    }, [any, hostFaces]),
    () => addresses.map((address) => drawn(address) ?? "").join("\n"),
  );
  return useMemo<GuestFaces>(() => {
    const at = found.split("\n");
    const byAddress = new Map(addresses.map((address, i) => [address, at[i] || null]));
    return {
      hostFaces,
      dress: (people) =>
        people.some((p) => guestOf(p.id))
          ? people.map((p) => {
              if (!guestOf(p.id)) return p;
              const { image: _theirs, ...rest } = p;
              const address = who[p.id]?.email;
              const picture = address ? pictures.get(address.toLowerCase()) : undefined;
              return { ...rest, ...(address ? { address } : {}), ...(picture ? { picture } : {}) };
            })
          : people,
      faceFor: (user) => {
        if (!guestOf(user.id)) return user.avatarUrl;
        const address = who[user.id]?.email;
        return (address && byAddress.get(address)) || null;
      },
    };
  }, [who, pictures, hostFaces, addresses, found]);
}
