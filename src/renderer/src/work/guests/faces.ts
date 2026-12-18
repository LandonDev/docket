import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { EditorFaceFor } from "work-kit/editor";
import type { GuestSource, GuestWho } from "@shared/contract-work-guests";
import { guestOf } from "@shared/work/guestAccess";
import type { CanvasSource, SectorKey } from "@shared/work";
import type { Presence } from "../canvas/kind";
import { heldFacePicture, onFacePictures, readFacePicture, type HostFaces } from "../mail/face";
import { useThreadJob } from "../mail/threadJob";
import { faceMap, type FaceRow } from "../people/model";
import { useLifeosQuery, useLifeosSession } from "../shell/lifeos";
import { guestsCall, guestSource } from "./api";

/**
 * A guest's face in his own window (docs/agents/work-guests.md "Whose name a caret carries"). Presence names a guest
 * by a principal and never by an address: this window asks its host who each one is (`work.guests.who`, which no
 * thread and no guest may ask), and looks a face up by that address the way Mail does: the picture LifeOS holds
 * (`mail:faces`), else the host's (`HostFacesScope`: Outlook's directory, under its own rules), else initials. The
 * picture a guest's own sign-in gave is for other guests' pages; this window cannot load it and does not draw it.
 */

const NOBODY: GuestWho = {};
const held = new Map<string, { who: GuestWho; asked: string }>();
const wakes = new Set<() => void>();
const subscribe = (wake: () => void) => {
  wakes.add(wake);
  return () => void wakes.delete(wake);
};

/** Tests: what this window was told is forgotten. */
export const forgetGuestWho = (): void => held.clear();

/** Asks who the people under an item's links are, once for each set of people seen there. A refusal (a key that may not ask) leaves initials. */
function askWho(env: string, key: string, source: string, people: string): void {
  const entry = held.get(key) ?? { who: NOBODY, asked: "" };
  held.set(key, entry);
  if (entry.asked === people || people.split("\n").every((principal) => principal in entry.who)) return;
  entry.asked = people;
  void guestsCall<GuestWho>(env, "work.guests.who", { source: JSON.parse(source) as GuestSource }).then(
    ({ value }) => {
      entry.who = value && typeof value === "object" ? value : NOBODY;
      for (const wake of wakes) wake();
    },
    () => undefined,
  );
}

/** Who each guest principal seen on an item is: principal to `{email, name}`, empty until the host answers and for an item no link can be for. */
export function useGuestWho(env: string, source: CanvasSource, principals: readonly string[]): GuestWho {
  const from = guestSource(source);
  const sourceKey = from ? JSON.stringify(from) : null;
  const key = sourceKey ? `${env}|${sourceKey}` : null;
  // Only a person under a link that asks who its guest is has an address: a plain link's one guest has none.
  const people = [...new Set(principals.filter((principal) => guestOf(principal)?.person))].sort().join("\n");
  useEffect(() => {
    if (key && sourceKey && people) askWho(env, key, sourceKey, people);
  }, [env, key, sourceKey, people]);
  return useSyncExternalStore(subscribe, () => (key ? (held.get(key)?.who ?? NOBODY) : NOBODY));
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

const NO_WAIT = () => () => {};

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
