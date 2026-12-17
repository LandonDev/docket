import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Columns2 } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { workspaceActions } from "../../../stores/workspaceActions";
import { workspaceTabsStore, useWorkspaceTabs } from "../../../stores/workspace";
import { sessionStore, useSessionShells } from "../../../lib/tcserver/store";
import { choose, openWorkView, useWorkView } from "../../../lib/workSwitch";
import { useWorkspaceCatalog, workspaceIdOf } from "../../../lib/tcserver/workspaces";
import { BesideFocus, besideTab, markReview, pageSpace, prefersBeside, rememberBeside, sharePage, showBeside, useSplit } from "./beside";
import type { useDirectory } from "./useDirectory";

export function PageControls({ model }: { model: ReturnType<typeof useDirectory> }) {
  const { job, route } = model;
  const page = useWorkView();
  const tab = useWorkspaceTabs((s) => s.tabs.find((t) => t.id === s.activeTabId));
  useLayoutEffect(() => tab && markReview(tab), [tab, route]);
  const sessions = useSessionShells();
  const thread = sessions.find((s) => s.id === tab?.focusedId);
  const catalog = useWorkspaceCatalog();
  const [wide, setWide] = useState(false);
  const split = useSplit();
  const here = route.kind === "page" && page && job && page.workspaceId === job.w.id;
  // The job landing can pick a different tab before it opens the page.
  // Keep this thread behind the page only while it still belongs here.
  const source = useRef<{ tab: string; thread: string } | null>(null);
  useLayoutEffect(() => {
    const prior = source.current;
    source.current = route.kind === "thread" && tab && tab.focusedId === route.thread.sessionId
      ? { tab: tab.id, thread: route.thread.sessionId } : null;
    if (!here || !prior || prior.tab === tab?.id) return;
    const original = workspaceTabsStore.getState().tabs.find(t => t.id === prior.tab);
    if (original?.layout.type !== "leaf" || original.layout.id !== prior.thread) return;
    const session = sessions.find(s => s.id === prior.thread);
    if (!session || session.archived) return;
    const workspaceId = workspaceIdOf(session, catalog.projects, catalog.workspaces);
    if (workspaceId && model.belongs(job.key, { host: session.environmentId, workspaceId },
      sessionStore.metaOf(session.id)?.linkFrom)) workspaceActions.activateTab(original.id);
  }, [route, tab, here, sessions, catalog, model, job]);
  const id = thread && workspaceIdOf(thread, catalog.projects, catalog.workspaces);
  const from = thread && sessionStore.metaOf(thread.id)?.linkFrom;
  const member = thread && id && { host: thread.environmentId, workspaceId: id };
  const owned = here && thread && !thread.archived && member &&
    model.belongs(job.key, member, from);
  const canShare = owned && tab?.layout.type === "leaf" && tab.layout.id === thread.id;
  const shown = besideTab(split, page, tab);
  const projectKey = job?.tab.job?.key;
  const tabId = tab?.id;
  const leaf = canShare ? thread.id : null;
  useLayoutEffect(() => {
    if (!leaf) { setWide(false); return; }
    const space = pageSpace(leaf);
    if (!space) {
      setWide(false);
      return;
    }
    const { body } = space;
    const measure = () => setWide(body.clientWidth >= 866);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [leaf, page]);
  // A resize parks the pane without changing the project's preference.
  // A new page must get a fresh reference, even in the same native tab.
  useLayoutEffect(() => {
    if (wide && page && leaf && tabId && projectKey && prefersBeside(projectKey)) {
      showBeside({ page, tab: tabId, thread: leaf });
    } else showBeside(null);
  }, [wide, page, leaf, tabId, projectKey]);
  useLayoutEffect(() => {
    if (!leaf || !shown || !wide) return;
    const space = pageSpace(leaf);
    if (space) return sharePage(space);
    showBeside(null);
  }, [leaf, shown, wide, page]);
  useLayoutEffect(() => () => showBeside(null), []);
  if (!here) return null;
  return (
    <div className="flex items-center gap-1 max-[761px]:order-first">
      {shown && canShare && wide && <BesideFocus thread={thread} />}
      <Tip label={owned ? "Return to thread" : "Close page"}><Button
        variant="ghost"
        size="sm"
        className={owned ? "max-[390px]:size-7 max-[390px]:p-0" : "max-[761px]:size-7 max-[761px]:p-0"}
        aria-label={owned ? "Return to thread" : "Close page"}
        onClick={() => {
          if (owned && (id !== job.w.id || thread.environmentId !== job.w.environmentId)) {
            model.returnTo(thread.environmentId, thread.id);
            return;
          }
          choose();
          openWorkView(null);
        }}
      >
        <ArrowLeft /> <span className={owned ? "max-[390px]:hidden" : "one-wide"}>{owned ? "Thread" : "Close"}</span>
      </Button></Tip>
      {canShare && wide && (
        <Button
          size="sm"
          variant="ghost"
          aria-label="Show thread beside page"
          aria-pressed={shown}
          className="aria-pressed:bg-foreground/10"
          onClick={() => {
            if (projectKey) rememberBeside(projectKey, !shown);
            showBeside(shown ? null : { page, tab: tab.id, thread: thread.id });
          }}
        >
          <Columns2 /> Beside thread
        </Button>
      )}
    </div>
  );
}
