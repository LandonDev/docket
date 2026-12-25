import { projectThread } from "@shared/work/sessionScope";
import { ownTreeOf } from "../../../lib/openedRepos";
import { lazy, Suspense, useState } from "react";
import { ArrowLeft } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { sessionStore } from "../../../lib/tcserver/store";
import { ThreadChanges } from "./ThreadChanges";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog } from "../../../components/ui/dialog";
import { FolderRepos, LoadingRepos, useReposInside, type InnerRepo } from "./FolderRepos";
import { LoadingChanges } from "./LoadingChanges";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { newFileTab } from "../../../lib/layout";
import { environmentOfCwd } from "../../../lib/tcserver/projects";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, openWorkView } from "../../../lib/workSwitch";
import { workspaceActions } from "../../../stores/workspaceActions";
import type { CodeGroup } from "../../identity";

const Preview = lazy(() => import("../../../surfaces/FileEditor").then(m => ({ default: m.FileEditor })));
const ChangesPanel = lazy(() => import("../../../chrome/rail/ChangesPanel").then(m => ({ default: m.ChangesPanel })));

export type Checkout = { environmentId: string; workspaceId: string; cwd: string; thread?: string };

export function threadCheckout(repo: CodeGroup, id: string): Checkout | undefined {
  const meta = sessionStore.metaOf(id);
  if (!meta?.cwd || !(projectThread(meta) || ownTreeOf(id))) return;
  const { environmentId, cwd } = meta;
  const workspaceId = meta.projectId ? workspaceStore.getSnapshot().projects.find(p =>
    p.id === meta.projectId && p.environmentId === environmentId && !p.archived)?.workspaceId : meta.workspaceId;
  if (!workspaceId || !repo.copies.some(w => w.environmentId === environmentId && w.id === workspaceId)) return;
  return { environmentId, workspaceId, cwd, thread: id };
}

// The native panel looks up a path's owner. Reject a path which now
// resolves outside the requested copy, even after the panel has opened.
export function reachable(repo: CodeGroup, target: Checkout) {
  const { environmentId, cwd, workspaceId } = target;
  if (target.thread) {
    const owner = threadCheckout(repo, target.thread);
    return owner?.cwd === cwd && owner.workspaceId === workspaceId && owner.environmentId === environmentId &&
      registry.holds(environmentId) && registry.statusOf(environmentId).transport === "open";
  }
  return repo.copies.some(w => w.environmentId === environmentId && w.id === workspaceId &&
    (w.path === cwd || workspaceStore.getSnapshot().projects.some(p =>
      p.environmentId === environmentId && p.workspaceId === w.id && !p.archived && p.cwd === cwd))) &&
    registry.holds(environmentId) && registry.statusOf(environmentId).transport === "open" &&
    environmentOfCwd(cwd) === environmentId;
}

export function checkoutFor(repo: CodeGroup, active?: Checkout, order: readonly { id: string }[] = []): Checkout | undefined {
  if (active && reachable(repo, active)) return active;
  const rank = new Map(order.map((env, i) => [env.id, i]));
  const sorted = [...repo.copies].sort((a, b) =>
    (rank.get(a.environmentId) ?? order.length) - (rank.get(b.environmentId) ?? order.length));
  for (const w of sorted) {
    const copy = { environmentId: w.environmentId, workspaceId: w.id, cwd: w.path };
    if (reachable(repo, copy)) return copy;
  }
}

export function RepoChanges({ repo, checkout, close, beside, returnToThread }: {
  repo: CodeGroup; checkout?: Checkout; close(): void; beside: boolean; returnToThread?: boolean;
}) {
  useEnvironmentStatuses();
  const [preview, setPreview] = useState<string>();
  const target = checkout ?? checkoutFor(repo);
  const canOpen = target && reachable(repo, target);
  const inside = useReposInside(canOpen ? target : undefined);
  const [inner, setInner] = useState<InnerRepo>();
  const cwd = inner?.path ?? target?.cwd ?? "";
  function diff(path: string) {
    if (!target || !reachable(repo, target)) return;
    if (returnToThread && (!beside || window.innerWidth < 866)) {
      setPreview(path);
      return;
    }
    choose();
    close();
    openWorkView(null);
    workspaceActions.openFile(newFileTab(path, cwd, true, target.thread ? undefined : "monaco", target.environmentId), beside);
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <ModalPanel title={"Changes in " + (inner?.name ?? repo.label)} className="h-[min(640px,85dvh)] max-w-[calc(100%-1rem)] sm:max-w-[480px]">
        {/* The native panel supplies the other 12px of the title's 20px inset. */}
        <ModalBody className="min-h-0 flex-1 gap-0 px-2">
          {canOpen ? (
            <Suspense fallback={<LoadingChanges />}>
              {preview ? (
                <>
                  <Button size="sm" variant="ghost" className="self-start" aria-label="Return to thread" onClick={close}>
                    <ArrowLeft /> Thread
                  </Button>
                  <div className="relative min-h-0 flex-1 overflow-hidden">
                    <Preview path={preview} cwd={cwd} environmentId={target.environmentId} active showDiff readOnly onDirtyChange={() => {}} />
                  </div>
                </>
              ) : inside === undefined ? <LoadingRepos /> : inner ? (
                <>
                  <Button size="sm" variant="ghost" className="min-w-0 self-start" aria-label={"Return to " + repo.label} onClick={() => setInner(undefined)}>
                    <ArrowLeft /> <span className="min-w-0 truncate">{repo.label}</span>
                  </Button>
                  <ThreadChanges key={inner.path} target={{ ...target, cwd }} heading={null} open={diff} />
                </>
              ) : inside ? <FolderRepos label={repo.label} repos={inside} environmentId={target.environmentId} open={setInner} /> :
                target.thread ? <ThreadChanges target={target} open={diff} /> :
                <ChangesPanel cwd={target.cwd} onOpenDiff={diff} />}
            </Suspense>
          ) : (
            <p role="status" className="px-3 text-[13px] text-muted-foreground">This repo is out of reach.</p>
          )}
        </ModalBody>
      </ModalPanel>
    </Dialog>
  );
}
