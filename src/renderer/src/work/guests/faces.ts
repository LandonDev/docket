import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import type { EditorFaceFor } from "work-kit/editor";
import type { GuestSource, GuestWho } from "@shared/contract-work-guests";
import { guestOf } from "@shared/work/guestAccess";
import type { CanvasSource, SectorKey } from "@shared/work";
import type { Presence } from "../canvas/kind";
import { heldFacePicture, onFacePictures, readFacePicture, type HostFaces } from "../mail/face";
import { useThreadJob } from "../mail/threadJob";
import { faceMap, type FaceRow } from "../people/model";
import { useLifeosQuery, useLifeosSession } from "../shell/lifeos";
import { registry } from "../../lib/connection";
import { guestSource, served } from "./api";

/**
 * A guest's face in his own window (docs/agents/work-guests.md "Whose name a caret carries"). Presence names a guest
 * by a principal and never by an address: this window asks the item's host who each one a view shows is
 * (`work.guests.who`, which no thread and no guest may ask), and looks a face up by that address the way Mail does: the picture LifeOS holds
 * (`mail:faces`), else the host's (`HostFacesScope`: Outlook's directory, under its own rules), else initials. The
 * picture a guest's own sign-in gave is for other guests' pages; this window cannot load it and does not draw it.
 */

const NOBODY: GuestWho = {};

/**
 * What this window was told of one item's guests, kept only while a view of the item is open. `who` holds the people
 * a view shows and no one else under the item's links; `asked` is who of them the host was asked about since its
 * guests last changed; `at` is the host that serves the item, once known; `gen` is the newest ask, whose answer alone
 * is taken. `old`: `who` is from before the guests changed or the link opened anew, shown while the host is asked
 * again, so no face blinks; a failed ask takes it away. `refused`: the host said this caller may not ask.
 */
interface Held {
  who: GuestWho;
  asked: ReadonlySet<string>;
  at: string | null;
  gen: number;
  old: boolean;
  refused: boolean;
}
const FRESH: Held = { who: NOBODY, asked: new Set(), at: null, gen: 0, old: false, refused: false };
const held = new Map<string, Held>();
/** The principals each open view shows of an item, by view: what is kept is their union, and the last view closing lets go of it all. */
const readers = new Map<string, Map<string, readonly string[]>>();
/** The host each item's entry hears: its word that guests changed, and its link opening anew. One host an item. */
const heard = new Map<string, { host: string; off(): void }>();
/** How many times each item's guests changed while a view of it was open: a view asks again when its count moves. */
const drops = new Map<string, number>();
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
  for (const one of heard.values()) one.off();
  for (const map of [held, readers, heard, drops]) map.clear();
};
/** Tests: the principals this window holds an address for, by item. */
export const guestWhoKept = (): Record<string, string[]> => Object.fromEntries([...held].map(([key, one]) => [key, Object.keys(one.who).sort()]));

/** The host said no to this caller (a key that may not ask). Anything else is a failure of the moment. */
const refusal = (err: unknown): boolean => /^(forbidden:|Only the owner)/.test(err instanceof Error ? err.message : String(err));

const shownOn = (key: string): Set<string> => new Set([...(readers.get(key)?.values() ?? [])].flat());

/**
 * An item's guests may have changed: its host said so (a person proved, was removed or let back in, a rule or a link
 * changed), or the link to it opened anew and a word of it may have been missed. Who was told stays on screen, every
 * ask on its way is dropped, and the open views ask again. A caller the host refused is asked again only by a new link.
 */
function forget(key: string, opened = false): void {
  const was = held.get(key);
  if (!was || (was.refused && !opened)) return;
  held.set(key, { ...was, asked: new Set(), gen: ++asks, old: true, refused: false });
  drops.set(key, (drops.get(key) ?? 0) + 1);
  wakeAll();
}

/** Hears one host for an item: the rows live on the host that serves it, and so does the word that they changed. */
function listen(key: string, host: string): void {
  const was = heard.get(key);
  if (was?.host === host) return;
  was?.off();
  const link = registry.linkOf(host);
  const offs = [link.onPush((push) => push.push === "work.guests" && forget(key)), link.onOpen(() => forget(key, true))];
  heard.set(key, { host, off: () => offs.forEach((off) => off()) });
}

/** A view says who it shows of an item now (null: it closed). What no open view shows is let go of at once. */
function show(key: string, reader: string, people: readonly string[] | null): void {
  let views = readers.get(key);
  if (people) {
    if (!views) readers.set(key, (views = new Map()));
    views.set(reader, people);
  } else views?.delete(reader);
  if (!views?.size) {
    heard.get(key)?.off();
    for (const map of [held, readers, heard, drops]) map.delete(key);
    return;
  }
  const was = held.get(key);
  if (!was) return;
  const shown = shownOn(key);
  const who: GuestWho = {};
  for (const [principal, one] of Object.entries(was.who)) if (shown.has(principal)) who[principal] = one;
  const asked = new Set([...was.asked].filter((principal) => shown.has(principal)));
  if (asked.size !== was.asked.size || Object.keys(who).length !== Object.keys(was.who).length) held.set(key, { ...was, who, asked });
}

/**
 * Asks who the people a view shows on an item are: once for each person, and again only for someone not asked about
 * since the item's guests last changed. The ask goes to the view's host; a host that answers `served elsewhere` names
 * the one that serves the item, which is heard from before it is asked and asked directly after that. Only the newest
 * ask's answer is taken, and of it only the people a view still shows. A refusal takes every address away and is
 * not asked again; a failure of the moment (the link dropped) forgets that they were asked, so they are asked again
 * when the link opens, the people change or the view opens again.
 */
function askWho(env: string, key: string, source: string, people: readonly string[]): void {
  const was = held.get(key) ?? FRESH;
  if (was.refused || people.every((principal) => was.asked.has(principal))) return;
  const gen = ++asks;
  held.set(key, { ...was, asked: new Set([...was.asked, ...people]), gen });
  const newest = (): Held | null => {
    const now = held.get(key);
    return now?.gen === gen ? now : null;
  };
  const params = { source: JSON.parse(source) as GuestSource };
  const ask = (host: string): Promise<GuestWho> => registry.linkOf(host).request<GuestWho>("work.guests.who", params);
  let at = was.at ?? env;
  void ask(at)
    .catch((err: unknown) => {
      const there = served(err);
      const now = newest();
      if (!there || there === at || !now) throw err;
      // Heard from before it is asked: a change it pushes while it answers drops this ask, and another follows.
      at = there;
      held.set(key, { ...now, at });
      listen(key, at);
      return ask(at);
    })
    .then(
      (value) => {
        const now = newest();
        if (!now) return;
        const all = value && typeof value === "object" ? value : NOBODY;
        const shown = shownOn(key);
        const who: GuestWho = {};
        for (const principal of now.asked) if (shown.has(principal) && all[principal]) who[principal] = all[principal];
        held.set(key, { ...now, who, at, old: false, asked: new Set([...now.asked].filter((principal) => shown.has(principal))) });
        wakeAll();
      },
      (err: unknown) => {
        const now = newest();
        if (!now) return;
        if (refusal(err)) held.set(key, { ...now, who: NOBODY, old: false, refused: true });
        else {
          // Who was told before the guests changed is not kept on a guess; who was told since stays, and stays asked.
          const who = now.old ? NOBODY : now.who;
          held.set(key, { ...now, who, old: false, asked: new Set(Object.keys(who)) });
        }
        wakeAll();
      },
    );
}

const NO_PEOPLE: readonly string[] = [];
const NO_WAIT = () => () => {};

/** One view's people as one word: the same word until someone's name or address changes, whatever else the store does. */
const wordOf = (who: GuestWho | undefined, people: readonly string[]): string => {
  const mine = people.filter((principal) => who?.[principal]);
  return mine.length ? JSON.stringify(Object.fromEntries(mine.map((principal) => [principal, { email: who![principal]!.email, name: who![principal]!.name }]))) : "";
};

/**
 * Who each guest principal a view shows on an item is: principal to `{email, name}`, for those principals and no one
 * else; empty until the host answers and for an item no link can be for. With no guest shown, nothing is asked,
 * heard or kept.
 */
export function useGuestWho(env: string, source: CanvasSource, principals: readonly string[]): GuestWho {
  const reader = useId();
  const from = guestSource(source);
  const sourceKey = from ? JSON.stringify(from) : null;
  // Only a person under a link that asks who its guest is has an address: a plain link's one guest has none.
  const named = [...new Set(principals.filter((principal) => guestOf(principal)?.person))].sort().join("\n");
  const people = useMemo(() => (named ? named.split("\n") : NO_PEOPLE), [named]);
  const key = sourceKey && people.length ? `${env}|${sourceKey}` : null;
  const dropped = useSyncExternalStore(subscribe, () => (key ? (drops.get(key) ?? 0) : 0));
  // The view closing, or showing no guest any more.
  useEffect(() => (key ? () => show(key, reader, null) : undefined), [key, reader]);
  useEffect(() => {
    if (!key || !sourceKey) return;
    show(key, reader, people);
    if (!heard.has(key)) listen(key, held.get(key)?.at ?? env);
    askWho(env, key, sourceKey, people);
  }, [env, key, sourceKey, people, reader, dropped]);
  const told = useSyncExternalStore(subscribe, () => (key ? wordOf(held.get(key)?.who, people) : ""));
  return useMemo(() => (told ? (JSON.parse(told) as GuestWho) : NOBODY), [told]);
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
