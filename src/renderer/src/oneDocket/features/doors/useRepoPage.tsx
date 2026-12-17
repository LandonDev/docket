import { useState } from "react";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog } from "../../../components/ui/dialog";
import { LOCAL_ENVIRONMENT_ID } from "../../../lib/connection";
import { currentGitCwd } from "../../../stores/project";
import type { CodeGroup, CodeKey } from "../../identity";
import type { FramePorts, Route } from "../../ports";
import type { RepoAction } from "../pages/directory";
import { reachable, type Checkout } from "../pages/RepoChanges";
import { RepoFiles } from "../pages/RepoFiles";
import { RepoPlan } from "../pages/RepoPlan";

const titles = { files: "Files", goToFile: "Go to file", terminal: "Terminal", plan: "Plan" };
type Page = { to: RepoAction; key: CodeKey; target?: Checkout; owner: string };

// The PTY belongs to the desktop process. Never pass it another copy's path.
export function terminalTarget(repo: CodeGroup, active?: Checkout) {
  if (active?.environmentId === LOCAL_ENVIRONMENT_ID && reachable(repo, active)) return active;
  for (const w of repo.copies) {
    if (w.environmentId !== LOCAL_ENVIRONMENT_ID) continue;
    const target = { environmentId: w.environmentId, workspaceId: w.id, cwd: w.path };
    if (reachable(repo, target)) return target;
  }
}

export function useRepoPage({ rail, identity }: FramePorts, route: Route) {
  const [page, setPage] = useState<Page | null>(null);
  const owner = JSON.stringify(route);
  if (page && page.owner !== owner) setPage(null);
  const close = () => setPage(null);
  function open(to: RepoAction, repo: CodeGroup, target?: Checkout) {
    if (to === "terminal") {
      const local = terminalTarget(repo, target);
      if (local && rail?.onOpenTerminal) return rail.onOpenTerminal(local.cwd);
    }
    if (to === "goToFile" && target && reachable(repo, target) && currentGitCwd() === target.cwd && rail?.onGoToFile) {
      return rail.onGoToFile();
    }
    setPage({ to, key: repo.key, owner, target });
  }
  const repo = page && identity.groups.get(page.key);
  const target = page?.target;
  const ready = rail && target && repo?.kind === "code" && reachable(repo, target);
  const dialog = page && page.owner === owner && repo?.kind === "code" && (
    ready && (page.to === "files" || page.to === "goToFile") ? (
      <RepoFiles repo={repo} target={target} rail={rail} picker={page.to === "goToFile"} close={close} />
    ) : (
      <Dialog open onOpenChange={next => { if (!next) close(); }}>
        <ModalPanel title={titles[page.to] + " in " + repo.label} className="max-w-[calc(100%-1rem)] sm:max-w-[420px]">
          <ModalBody>
            {ready && page.to === "plan" ? <RepoPlan target={target} close={close} /> : (
              <p role="status" className="text-[13px] text-muted-foreground">
                {page.to === "terminal" ? "Terminal needs a local copy of this repo." : "This repo is out of reach."}
              </p>
            )}
          </ModalBody>
        </ModalPanel>
      </Dialog>
    )
  );
  return { open, dialog };
}
