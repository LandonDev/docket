import { createElement, useSyncExternalStore } from "react";
import { defineChunk } from "../../lib/lazyChunk";
import { openWorkView } from "../../lib/workSwitch";
import { keepPlace, keptPlace } from "../shell/place";
import { shared, useShared } from "../tasks/store";
import type { WorkViewProps } from "../views/registry";

/**
 * Where meeting pickers stand in a workspace, kept out of every screen's chunk so Agenda's header can open them:
 * Scheduling's place (its list, or a poll's report), and the one layer over Agenda or Scheduling (the maker, or the
 * share dialog after Publish). The layer is drawn by the frame beside the view's body (`WorkViewModule.Kept`), so a
 * session that drops takes the list away, never what he typed.
 */

// ── Scheduling's place ─────────────────────────────────────────────────

/**
 * Where Scheduling stands: its list, a poll's report, or a booking page's screen, with one of its bookings open in
 * the booking sheet (a booking named alone, from a tell, finds its page by its own read).
 */
export type Place = { poll: string | null; page: string | null; booking: string | null };
const NOWHERE: Place = { poll: null, page: null, booking: null };
const places = new Map<string, Place>();
const listeners = new Set<() => void>();

/** A workspace's place, first read from the record a window before this one left (a report or a page is kept). */
export function placeOf(workspaceId: string): Place {
  let place = places.get(workspaceId);
  if (!place) {
    const kept = keptPlace<Place>(workspaceId, "scheduling", { poll: "string", page: "string" });
    place = { ...NOWHERE, poll: kept.poll ?? null, page: kept.poll ? null : (kept.page ?? null) };
    places.set(workspaceId, place);
  }
  return place;
}

export function setPlace(workspaceId: string, patch: Partial<Place>): void {
  const place = { ...placeOf(workspaceId), ...patch };
  places.set(workspaceId, place);
  keepPlace(workspaceId, "scheduling", { poll: place.poll, page: place.page });
  for (const listener of listeners) listener();
}

export function useMeetPlace(workspaceId: string): Place {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => placeOf(workspaceId),
  );
}

/** What Scheduling opens on: its list, a poll's report, a page's screen, or a booking (its page's screen with its sheet). */
export type SchedulingTarget = { poll: string } | { page: string } | { booking: string; page?: string } | null;

/**
 * A tell's `at` (`poll:<id>`, `page:<id>`, `booking:<id>`; work/meet/tells.ts on the host) as a target; a bare id is a
 * poll's, and anything else is the list.
 */
export function targetOf(at: string | null | undefined): SchedulingTarget {
  if (!at) return null;
  const cut = at.indexOf(":");
  if (cut < 0) return { poll: at };
  const kind = at.slice(0, cut);
  const id = at.slice(cut + 1);
  if (!id) return null;
  if (kind === "poll") return { poll: id };
  if (kind === "page") return { page: id };
  if (kind === "booking") return { booking: id };
  return null;
}

/** The place a target stands Scheduling on. */
export function placeFor(target: SchedulingTarget): Place {
  return {
    poll: target && "poll" in target ? target.poll : null,
    page: target && "page" in target ? (target.page ?? null) : null,
    booking: target && "booking" in target ? target.booking : null,
  };
}

/** Scheduling, on its list or on what `to` names (a target, or a tell's `at`): the one way in for a press, a tell or a row of another view. */
export function openScheduling(workspaceId: string, to: SchedulingTarget | string | null = null): void {
  setPlace(workspaceId, placeFor(typeof to === "string" ? targetOf(to) : to));
  openWorkView({ workspaceId, view: "scheduling" });
}

// ── the layer over the view ────────────────────────────────────────────

export type MeetLayer =
  /** a poll's maker: a new poll, or the poll `poll` (a draft to finish, an open poll to change) */
  | { workspaceId: string; kind: "maker"; poll?: string }
  /** a booking page's maker: a new page, or the page `page` */
  | { workspaceId: string; kind: "page-maker"; page?: string }
  /** the share dialog of a poll that is open; `path` as Publish answered it, before the poll's own read has it */
  | { workspaceId: string; kind: "share"; poll: string; path?: string }
  /** the share dialog of a booking page */
  | { workspaceId: string; kind: "share-page"; page: string };

export const meetLayer = shared<MeetLayer | null>(null);
export const openMaker = (workspaceId: string, poll?: string): void => meetLayer.set({ workspaceId, kind: "maker", ...(poll ? { poll } : {}) });
export const openPageMaker = (workspaceId: string, page?: string): void => meetLayer.set({ workspaceId, kind: "page-maker", ...(page ? { page } : {}) });
export function openShare(workspaceId: string, what: { poll: string; path?: string } | { page: string }): void {
  meetLayer.set("page" in what ? { workspaceId, kind: "share-page", page: what.page } : { workspaceId, kind: "share", poll: what.poll, ...(what.path ? { path: what.path } : {}) });
}
export const closeLayer = (): void => meetLayer.set(null);

/** The maker and the share dialog: a chunk of their own, loaded on his press (a hover on New warms it). */
export const layersChunk = defineChunk("work-meet-layers", () => import("./layers"));
const Maker = layersChunk.surface("MakerSheet");
const PageMaker = layersChunk.surface("PageMakerSheet");
const Share = layersChunk.surface("ShareDialog");
const SharePage = layersChunk.surface("SharePageDialog");

/** The layer open over this workspace's Agenda or Scheduling, if any. */
export function MeetLayers(props: WorkViewProps) {
  const layer = useShared(meetLayer);
  if (!layer || layer.workspaceId !== props.workspace.id) return null;
  const common = { env: props.env, workspaceId: props.workspace.id, sector: props.sector, lifeos: props.lifeos, onClose: closeLayer };
  if (layer.kind === "maker") return createElement(Maker, { ...common, key: `maker:${layer.poll ?? "new"}`, poll: layer.poll ?? null });
  if (layer.kind === "page-maker") return createElement(PageMaker, { ...common, key: `page-maker:${layer.page ?? "new"}`, page: layer.page ?? null });
  if (layer.kind === "share-page") return createElement(SharePage, { ...common, key: `share-page:${layer.page}`, page: layer.page });
  return createElement(Share, { ...common, key: `share:${layer.poll}`, poll: layer.poll, path: layer.path ?? null });
}
