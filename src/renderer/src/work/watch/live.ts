import { useEffect, useRef } from "react";
import type { CanvasItem } from "@shared/work";
import { useWatchState, watchOf } from "../canvas/store";
import { onRejoin } from "./follow";
import { onItemTouch, touchOf, type Touch } from "./touches";

/**
 * A kind's body and the touches of its item (docs/agents/work-subagent-file.md "The view"): `useItemTouches` hears every
 * agent's touch of the item as it lands (a document tints the block it names); `useFollowedPlace` takes the body to the
 * place a touch names while a subagent's view follows that subagent: each new touch of it here, and its last one again on
 * a rejoin (a document's block, a deck's slide, a PDF's page). A touch that names no place leaves the body as it is: the
 * pane already shows the item.
 */

/** Calls `heard` for each touch of the item, by any agent. */
export function useItemTouches(env: string, item: Pick<CanvasItem, "id" | "sessionId">, heard: (touch: Touch) => void): void {
  const latest = useRef(heard);
  useEffect(() => {
    latest.current = heard;
  });
  useEffect(() => onItemTouch(env, item.sessionId, item.id, (touch) => latest.current(touch)), [env, item.sessionId, item.id]);
}

/** Calls `place` with each touch of the item by the subagent the view follows, and with its last one on a rejoin. */
export function useFollowedPlace(env: string, item: Pick<CanvasItem, "id" | "sessionId">, place: (touch: Touch) => void): void {
  const watch = useWatchState(item.sessionId);
  const following = watch?.following ? watch.child : null;
  const latest = useRef({ place, following });
  useEffect(() => {
    latest.current = { place, following };
  });
  useItemTouches(env, item, (touch) => {
    if (touch.by === latest.current.following) latest.current.place(touch);
  });
  useEffect(
    () =>
      // Read from the store: the rejoin is told before the view renders again.
      onRejoin(item.sessionId, item.id, () => {
        const now = watchOf(item.sessionId);
        const last = now?.following ? touchOf(env, item.sessionId, item.id, now.child) : null;
        if (last) latest.current.place(last);
      }),
    [env, item.sessionId, item.id],
  );
}
