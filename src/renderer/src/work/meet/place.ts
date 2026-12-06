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

type Place = { poll: string | null };
const places = new Map<string, Place>();
const listeners = new Set<() => void>();

/** A workspace's place, first read from the record a window before this one left (a poll's report is kept). */
export function placeOf(workspaceId: string): Place {
  let place = places.get(workspaceId);
  if (!place) {
    place = { poll: keptPlace<Place>(workspaceId, "scheduling", { poll: "string" }).poll ?? null };
    places.set(workspaceId, place);
  }
  return place;
}

export function setPlace(workspaceId: string, patch: Partial<Place>): void {
  const place = { ...placeOf(workspaceId), ...patch };
  places.set(workspaceId, place);
  keepPlace(workspaceId, "scheduling", { poll: place.poll });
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

/** Scheduling, on its list or on a poll's report. */
export function openScheduling(workspaceId: string, poll: string | null = null): void {
  setPlace(workspaceId, { poll });
  openWorkView({ workspaceId, view: "scheduling" });
}

// ── the layer over the view ────────────────────────────────────────────

export type MeetLayer =
  /** the maker: a new poll, or the poll `poll` (a draft to finish, an open poll to change) */
  | { workspaceId: string; kind: "maker"; poll?: string }
  /** the share dialog of a poll that is open; `path` as Publish answered it, before the poll's own read has it */
  | { workspaceId: string; kind: "share"; poll: string; path?: string };

export const meetLayer = shared<MeetLayer | null>(null);
export const openMaker = (workspaceId: string, poll?: string): void => meetLayer.set({ workspaceId, kind: "maker", ...(poll ? { poll } : {}) });
export const openShare = (workspaceId: string, poll: string, path?: string): void => meetLayer.set({ workspaceId, kind: "share", poll, ...(path ? { path } : {}) });
export const closeLayer = (): void => meetLayer.set(null);

/** The maker and the share dialog: a chunk of their own, loaded on his press (a hover on New warms it). */
export const layersChunk = defineChunk("work-meet-layers", () => import("./layers"));
const Maker = layersChunk.surface("MakerSheet");
const Share = layersChunk.surface("ShareDialog");

/** The layer open over this workspace's Agenda or Scheduling, if any. */
export function MeetLayers(props: WorkViewProps) {
  const layer = useShared(meetLayer);
  if (!layer || layer.workspaceId !== props.workspace.id) return null;
  const common = { env: props.env, workspaceId: props.workspace.id, sector: props.sector, lifeos: props.lifeos, onClose: closeLayer };
  if (layer.kind === "maker") return createElement(Maker, { ...common, key: `maker:${layer.poll ?? "new"}`, poll: layer.poll ?? null });
  return createElement(Share, { ...common, key: `share:${layer.poll}`, poll: layer.poll, path: layer.path ?? null });
}
