/**
 * The Reviews page's frame (docs/agents/reviews.md "The Reviews page"): Pages opens it for a workspace through its
 * door; it reads every computer that holds a copy of the workspace (workspaceReviews.ts) and lies over the frame's
 * content rows as Away history does. The page itself is ReviewsView.tsx.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/tip";
import { coverFrame, frameCovered } from "../../../lib/paneCover";
import { rightPanel } from "../../../lib/rightPanel";
import { choose } from "../../../lib/workSwitch";
import { canEscape } from "../../frame/Frame";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, WorkspaceKey } from "../../ports";
import { onReviewsDoor } from "./door";
import { ReviewsView } from "./ReviewsView";
import { watchWorkspaceReviews, type Copy, type HostReview, type WorkspaceReviews } from "./workspaceReviews";
import "./reviews.css";

/** The copies of a workspace's tab: its job's and every linked repo's, on whichever computer holds each. */
function copiesOf(ports: FramePorts, key: WorkspaceKey | null): { label: string; copies: Copy[] } | null {
  const tab = key ? ports.identity.tabs.find((t) => t.key === key) : null;
  if (!tab) return null;
  const metas = [...(tab.job?.copies ?? []), ...tab.code.flatMap((code) => code.copies)];
  return { label: tab.label, copies: metas.map((w) => ({ environmentId: w.environmentId, workspaceId: w.id })) };
}

/** A minute clock for "so far" and the period's edge, from the page's own mount. */
function useMinute(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

// Pages opens this page for a workspace. The slot stays in the header for the way back from a thread opened here,
// as Away history's does; the page lies over the frame's content rows, leaving the pane, its drafts and its scroll.
export function ReviewsPage({ ports }: { ports: FramePorts }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceKey | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [data, setData] = useState<WorkspaceReviews>({ reviews: [], hosts: [] });
  const route = ports.getRoute();
  const atSource = !!source && route.kind === "thread" && source === threadKey(route.thread);
  const reached = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const target = copiesOf(ports, workspace);
  const copiesKey = target ? JSON.stringify(target.copies) : "";
  const now = useMinute(!!root);
  useEffect(
    () =>
      onReviewsDoor((key) => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        choose();
        setSource(null);
        setWorkspace(key);
        setRoot(anchor.current?.closest<HTMLElement>(".one-window") ?? null);
      }),
    [],
  );
  const watch = useRef<ReturnType<typeof watchWorkspaceReviews> | null>(null);
  useEffect(() => {
    if (!root || !copiesKey) return;
    setData({ reviews: [], hosts: [] });
    const watching = watchWorkspaceReviews(JSON.parse(copiesKey) as Copy[], setData);
    watch.current = watching;
    return () => {
      watching.stop();
      watch.current = null;
    };
  }, [root, copiesKey]);
  useLayoutEffect(() => {
    if (atSource) reached.current = true;
    else if (source && reached.current) {
      setRoot(null);
      setSource(null);
    }
  }, [atSource, source]);
  // One function for every row while the page stands, so a row that did not move is not drawn again.
  const openReview = useCallback(
    (review: HostReview) => {
      const ref = { host: ports.identity.wireHost(review.environmentId), sessionId: review.sessionId };
      reached.current = false;
      setSource(threadKey(ref));
      // The thread opens on its Review section.
      rightPanel.show("review", review.sessionId);
      if (workspace) ports.navigate({ version: 2, kind: "thread", thread: ref, workspaceKey: workspace });
      else ports.openThread(ref);
    },
    [ports, workspace],
  );
  function close() {
    setSource(null);
    setRoot(null);
    const from = opener.current?.isConnected ? opener.current : root?.querySelector<HTMLElement>(".one-pages");
    from?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    if (source) {
      if (!atSource) return;
      const restore = (event: KeyboardEvent) => {
        if (event.repeat || frameCovered() || !canEscape(event)) return;
        event.preventDefault();
        setSource(null);
      };
      document.addEventListener("keydown", restore);
      return () => document.removeEventListener("keydown", restore);
    }
    root.setAttribute("data-show-reviews", "");
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (!(event.target instanceof Element && event.target.closest("[data-reviews-page]"))) return;
      // A dialog over the page keeps its own Escape.
      if (event.target.closest("[role=dialog]")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) setRoot(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-reviews");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root, source, atSource]);
  return (
    <>
      <span ref={anchor} hidden />
      {source && (
        <Tip label="Back to Reviews" side="bottom">
          <Button
            variant="ghost"
            size="sm"
            className="away-trigger"
            aria-label="Back to Reviews"
            onClick={() => {
              if (!atSource) choose();
              setSource(null);
            }}
          >
            <ChevronLeft />
            <span>Reviews</span>
          </Button>
        </Tip>
      )}
      {root &&
        target &&
        createPortal(
          <ReviewsView
            data={data}
            label={target.label}
            now={now}
            hidden={!!source}
            close={close}
            retry={() => watch.current?.retry()}
            open={openReview}
          />,
          root,
        )}
    </>
  );
}
