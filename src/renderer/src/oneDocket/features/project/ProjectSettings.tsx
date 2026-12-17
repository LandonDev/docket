import { useState } from "react";
import { useStore } from "zustand";
import type { Home } from "@shared/contract-work-home";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { registry } from "../../../lib/connection";
import { projectDraftsStore } from "../../../lib/projectDrafts";
import { useSessionMetas } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { useOutbox } from "../../../work/outbox/store";
import type { JobGroup } from "../../identity";
import { CodeSection, type OnRepoAdded, type WorkspaceLinks } from "../combine";
import { canRelease, matchingHome, outOfReach, releaseHome, removeStandIn, type Homes } from "./homes";

type Props = {
  name: string;
  sector: string;
  job?: JobGroup;
  homes: Homes;
  links: WorkspaceLinks;
  onAdded: OnRepoAdded;
  close(): void;
};

export function ProjectSettings({ name, sector, job, homes, links, onAdded, close }: Props) {
  const home = homes.list?.homes.find(h => h.sector === sector);
  const copies = homes.list?.copies.filter(c => c.sector === sector && c.home === home?.home && c.sectorOwner === home?.sectorOwner);
  const fallback = job?.home && registry.environment(job.home.environmentId)?.name;
  const offline = job && outOfReach(job, links, home);
  const retry = () => {
    if (job) links.retry(job);
    homes.reload();
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <ModalPanel title="Project settings" className="max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-w-[460px]">
        <ModalBody className="gap-5 overflow-x-hidden overflow-y-auto text-[13px]">
          <div className="grid gap-1 px-1 [overflow-wrap:anywhere]">
            <h3 className="text-sm font-medium">{name}</h3>
            <p className="text-muted-foreground">Sector {sector}</p>
            {homes.loading ? <Bones label="Checking home"><p>Lives on this computer</p></Bones> : (
              <>
                {home || fallback ? <p>Lives on {home?.name ?? fallback}</p> : null}
                {home && canRelease(home) ? (
                  <Release home={home} name={name} homes={homes} close={close} />
                ) : (offline || home?.status === "offline" || (!home && !fallback)) && (
                  <Unavailable label="Files" retry={retry} />
                )}
                {!!copies?.length && <p>A second copy of this project exists.</p>}
              </>
            )}
          </div>
          {job && <CodeSection model={links} jobKey={job.key} onAdded={onAdded} />}
          {job && homes.own && <StandIn job={job} homes={homes} close={close} />}
        </ModalBody>
      </ModalPanel>
    </Dialog>
  );
}

function Release({ home, name, homes, close }: { home: Home; name: string; homes: Homes; close(): void }) {
  const [asked, ask] = useState(false);
  const env = homes.releaseOn;
  return (
    <div className="flex min-h-8 items-center justify-between gap-2">
      <span>{home.status === "missing" ? "The project is missing from its home." : "The project’s home was removed."}</span>
      {env && <Button size="sm" variant="secondary" onClick={() => ask(true)}>Release</Button>}
      {asked && env && (
        <ConfirmDialog title={"Release the home for " + name + "?"} body="This frees the sector for a new home. Files stay where they are."
          confirmLabel="Release" danger onCancel={() => ask(false)} onDone={() => { homes.reload(); close(); }}
          onConfirm={() => releaseHome(env, home)} />
      )}
    </div>
  );
}

function StandIn({ job, homes, close }: { job: JobGroup; homes: Homes; close(): void }) {
  const [asked, ask] = useState(false);
  const metas = useSessionMetas();
  const drafts = useStore(projectDraftsStore, s => s.records);
  const { projects } = useWorkspaceCatalog();
  const outbox = useOutbox();
  const home = matchingHome(homes.list, job);
  const copy = job.copies.find(w => w.home && w.home === home?.home && w.environmentId === "local");
  if (!copy || !outbox.complete) return null;
  const owns = (row: { environmentId: string; workspaceId?: string | null; projectId?: string | null }) =>
    row.environmentId === "local" && (row.workspaceId === copy.id || (!!row.projectId && projects.some(p =>
      p.environmentId === "local" && p.id === row.projectId && p.workspaceId === copy.id)));
  if (metas.some(owns) || Object.values(drafts).some(owns) || outbox.waiting.some(owns)) return null;
  return (
    <div className="flex min-h-8 items-center justify-between gap-2 ps-1">
      <span>Unused stand-in</span>
      <Button variant="ghost" size="sm" aria-label="Remove stand-in" onClick={() => ask(true)}>Remove</Button>
      {asked && (
        <ConfirmDialog title={"Remove the stand-in for " + job.label + "?"}
          body="The project and its files stay at home. Docket can make a new stand-in when needed."
          confirmLabel="Remove" danger onCancel={() => ask(false)} onDone={close}
          onConfirm={() => removeStandIn(copy.id)} />
      )}
    </div>
  );
}

export function Unavailable({ label, retry }: { label: string; retry(): void }) {
  return (
    <div className="flex min-h-8 items-center gap-2 text-[13px] text-muted-foreground">
      <span role="status">{label} {label === "Code" ? "is" : "are"} out of reach.</span>
      <Button size="sm" variant="secondary" onClick={retry}>Retry</Button>
    </div>
  );
}
