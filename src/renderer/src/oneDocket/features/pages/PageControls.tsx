import { useLayoutEffect, useState } from "react";
import { ArrowLeft, Columns2 } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { useWorkspaceTabs } from "../../../stores/workspace";
import { useSessionShells } from "../../../lib/tcserver/store";
import { choose, openWorkView, useWorkView } from "../../../lib/workSwitch";
import { useWorkspaceCatalog, workspaceIdOf } from "../../../lib/tcserver/workspaces";
import { besideTab, showBeside, useSplit } from "./beside";
import type { useDirectory } from "./useDirectory";

export function PageControls({ model }: { model: ReturnType<typeof useDirectory> }) {
  const { job, route } = model;
  const page = useWorkView();
  const tab = useWorkspaceTabs((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const thread = useSessionShells().find((s) => s.id === tab?.focusedId);
  const catalog = useWorkspaceCatalog();
  const [wide, setWide] = useState(false);
  const split = useSplit();
  const here = route.kind === "page" && page && job && page.workspaceId === job.w.id;
  const owned =
    here &&
    thread &&
    !thread.archived &&
    thread.environmentId === job.w.environmentId &&
    workspaceIdOf(thread, catalog.projects, catalog.workspaces) === job.w.id;
  const canShare = owned && tab?.layout.type === "leaf" && tab.layout.id === thread.id;
  const shown = besideTab(split, page, tab);
  useLayoutEffect(() => {
    if (!canShare) return;
    const body = document.querySelector(".one-window [data-page-space]");
    if (!body) return;
    const measure = () => setWide(body.clientWidth >= 866);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [canShare]);
  useLayoutEffect(() => {
    if (split && (!canShare || !shown || !wide)) showBeside(null);
  }, [split, canShare, shown, wide]);
  useLayoutEffect(() => () => showBeside(null), []);
  if (!here) return null;
  return (
    <div className="one-wide flex items-center gap-1">
      <Tip label={owned ? "Return to thread" : "Close page"}><Button
        variant="ghost"
        size="sm"
        aria-label={owned ? "Return to thread" : "Close page"}
        onClick={() => {
          choose();
          openWorkView(null);
        }}
      >
        <ArrowLeft /> {owned ? "Thread" : "Close"}
      </Button></Tip>
      {canShare && wide && (
        <Button
          size="sm"
          variant="ghost"
          aria-label="Show thread beside page"
          aria-pressed={shown}
          className="aria-pressed:bg-foreground/10"
          onClick={() => showBeside(shown ? null : { page, tab: tab.id, thread: thread.id })}
        >
          <Columns2 /> Beside thread
        </Button>
      )}
    </div>
  );
}
