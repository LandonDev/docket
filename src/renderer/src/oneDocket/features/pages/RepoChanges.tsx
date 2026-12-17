import { lazy, Suspense } from "react";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog } from "../../../components/ui/dialog";
import { Bones } from "../../../components/bones";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { newFileTab } from "../../../lib/layout";
import { environmentOfCwd } from "../../../lib/tcserver/projects";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, openWorkView } from "../../../lib/workSwitch";
import { workspaceActions } from "../../../stores/workspaceActions";
import type { CodeGroup } from "../../identity";

const ChangesPanel = lazy(() => import("../../../chrome/rail/ChangesPanel").then(m => ({ default: m.ChangesPanel })));

export type Checkout = { environmentId: string; workspaceId: string; cwd: string };

// The native panel looks up a path's owner. Reject a path which now
// resolves outside the requested copy, even after the panel has opened.
export function reachable(repo: CodeGroup, target: Checkout) {
  const { environmentId, cwd, workspaceId } = target;
  return repo.copies.some(w => w.environmentId === environmentId && w.id === workspaceId &&
    (w.path === cwd || workspaceStore.getSnapshot().projects.some(p =>
      p.environmentId === environmentId && p.workspaceId === w.id && !p.archived && p.cwd === cwd))) &&
    registry.holds(environmentId) && registry.statusOf(environmentId).transport === "open" &&
    environmentOfCwd(cwd) === environmentId;
}

export function checkoutFor(repo: CodeGroup, active?: Checkout, order: readonly { id: string }[] = []) {
  if (active && reachable(repo, active)) return active;
  const rank = new Map(order.map((env, i) => [env.id, i]));
  const sorted = [...repo.copies].sort((a, b) =>
    (rank.get(a.environmentId) ?? order.length) - (rank.get(b.environmentId) ?? order.length));
  for (const w of sorted) {
    const copy = { environmentId: w.environmentId, workspaceId: w.id, cwd: w.path };
    if (reachable(repo, copy)) return copy;
  }
}

function LoadingChanges() {
  return (
    <Bones label="Loading changes">
      <div className="flex h-9 items-center px-3 text-[13px] font-medium">main</div>
      {["index.ts", "components/Project.tsx", "README.md"].map(file => (
        <div key={file} className="flex h-7 items-center gap-2 px-3 text-[13px]">
          <span>{file}</span><span className="ms-auto text-xs">+12</span>
        </div>
      ))}
    </Bones>
  );
}

export function RepoChanges({ repo, checkout, close, beside }: {
  repo: CodeGroup; checkout?: Checkout; close(): void; beside: boolean;
}) {
  useEnvironmentStatuses();
  const target = checkout ?? checkoutFor(repo);
  const canOpen = target && reachable(repo, target);
  function diff(path: string) {
    if (!target || !reachable(repo, target)) return;
    choose();
    close();
    openWorkView(null);
    workspaceActions.openFile(newFileTab(path, target.cwd, true, "monaco", target.environmentId), beside);
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <ModalPanel title={"Changes in " + repo.label} className="h-[min(640px,85dvh)] max-w-[calc(100%-1rem)] sm:max-w-[480px]">
        {/* The native panel supplies the other 12px of the title's 20px inset. */}
        <ModalBody className="min-h-0 flex-1 gap-0 px-2">
          {canOpen ? (
            <Suspense fallback={<LoadingChanges />}>
              <ChangesPanel cwd={target.cwd} onOpenDiff={diff} />
            </Suspense>
          ) : (
            <p role="status" className="px-3 text-[13px] text-muted-foreground">This repo is out of reach.</p>
          )}
        </ModalBody>
      </ModalPanel>
    </Dialog>
  );
}
