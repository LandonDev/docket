import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { Home } from "@shared/contract-work-home";
import { ONE_KIND_WITHHELD } from "@shared/work";
import { KeepThreadsSwitch } from "./KeepThreadsSwitch";
import { OneKindSwitch } from "./OneKindSwitch";
import { WorkspaceServers } from "./WorkspaceServers";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { BOX_NAME, nameInLine } from "@shared/hostState";
import { useHostState } from "../../../lib/hostState";
import { hostFactsStore } from "../../../lib/hostFacts";
import { sectorName } from "../../../work/shell/actions";
import { projectDraftsStore } from "../../../lib/projectDrafts";
import { useSessionMetas } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { useOutbox } from "../../../work/outbox/store";
import type { JobGroup } from "../../identity";
import { CodeSection, type OnRepoAdded, type WorkspaceLinks } from "../combine";
import { canRelease, foldCopy, matchingHome, outOfReach, previousAddons, releaseHome, removePreviousAddon, removeStandIn, type Homes, type PreviousAddon } from "./homes";

type Props = {
  name: string;
  sector: string;
  job?: JobGroup;
  homes: Homes;
  links: WorkspaceLinks;
  onAdded: OnRepoAdded;
  close(): void;
};

export function ProjectSettings(props: Props) {
  const { job, homes, close } = props;
  return (
    <SettingsSheet {...props}>
      {job?.home && !homes.loading && props.links.state(job) === "ready" &&
        !outOfReach(job, props.links, matchingHome(homes.list, job)) && (
          <>
            <div className="grid gap-2 empty:hidden">
              {!ONE_KIND_WITHHELD.includes(props.sector) && (
                <OneKindSwitch key={"kind" + JSON.stringify([job.home.environmentId, job.home.id])}
                  environmentId={job.home.environmentId} workspaceId={job.home.id} jobKey={job.key} />
              )}
              <KeepThreadsSwitch key={"keep" + JSON.stringify([job.home.environmentId, job.home.id])}
                environmentId={job.home.environmentId} workspaceId={job.home.id} sector={props.sector} />
            </div>
            <WorkspaceServers key={JSON.stringify([job.home.environmentId, job.home.id])}
              environmentId={job.home.environmentId} workspaceId={job.home.id} />
          </>
        )}
      {job && homes.own && <StandIn job={job} homes={homes} close={close} />}
    </SettingsSheet>
  );
}

export function SettingsSheet({ name, sector, job, homes, links, onAdded, close, children }: Props & { children?: ReactNode }) {
  const home = homes.list?.homes.find(h => h.sector === sector);
  const copies = homes.list?.copies.filter(c => c.sector === sector && c.home === home?.home && c.sectorOwner === home?.sectorOwner);
  const copy = homes.own && homes.local && home && !home.status
    ? copies?.find(c => c.computer === links.identity.wireHost("local")) : undefined;
  const [fold, askFold] = useState<typeof copy>();
  const wire = home?.home ?? (job?.home && links.identity.wireHost(job.home.environmentId));
  // The window may know the home by a local alias and have no claim or
  // presence row. Use the host label's name, without its status sentence.
  const env = job?.home?.environmentId;
  const label = useHostState(env && links.identity.wireHost(env) === wire ? env : wire)?.name;
  const fact = useStore(hostFactsStore, s => wire && Object.values(s.rows).find(rows => rows[wire])?.[wire]?.name);
  const computer = wire && wire === links.identity.boxHost ? BOX_NAME : [label, fact, home?.name].map(n => n?.trim()).find(n =>
    n && !/^(?:od-|env_|[a-f0-9]{8}-[a-f0-9]{4}-)/i.test(n));
  const display = job?.label && job.label !== name ? job.label : sectorName(sector);
  const showSector = display !== sector && display.toLocaleLowerCase() !== name.toLocaleLowerCase();
  const offline = job && outOfReach(job, links, home);
  const retry = () => {
    if (job) links.retry(job);
    homes.reload();
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <ModalPanel title={name} className="max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-w-[460px]">
        <ModalBody className="gap-5 overflow-x-hidden overflow-y-auto text-[13px]">
          <div className="grid gap-1 [overflow-wrap:anywhere] empty:hidden">
            {showSector && <p className="text-muted-foreground">Sector {display}</p>}
            {homes.loading ? <Bones label="Checking home"><p>Lives on this computer</p></Bones> : (
              <>
                {computer && <p>Lives on {nameInLine(computer)}</p>}
                {home && canRelease(home) ? (
                  <Release home={home} name={name} homes={homes} close={close} />
                ) : (offline || home?.status === "offline") && <Unavailable retry={retry} inset={false} />}
                {!!copies?.length && (
                  <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
                    {copy && computer ? (
                      <>
                        <span>This computer has a second copy.</span>
                        <Button size="sm" variant="secondary" className="max-w-full" onClick={() => askFold(copy)}>
                          <span className="truncate">Fold into {nameInLine(computer)}…</span>
                        </Button>
                      </>
                    ) : <span>A second copy of this project exists.</span>}
                  </div>
                )}
              </>
            )}
          </div>
          {job && !offline && (
            <div className="-mx-1 empty:hidden">
              <CodeSection model={links} jobKey={job.key} onAdded={onAdded} />
            </div>
          )}
          {children}
        </ModalBody>
      </ModalPanel>
      {fold && computer && (
        <ConfirmDialog title={"Fold this copy into " + nameInLine(computer) + "?"}
          body="Files and threads stay here, but this copy’s own add-ons, settings, rules, links and grants stop applying and pending sends wait for your approval."
          confirmLabel="Fold" onCancel={() => askFold(undefined)} onDone={() => { homes.reload(); close(); }}
          onConfirm={() => foldCopy(fold)} />
      )}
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
  const metas = useSessionMetas();
  const drafts = useStore(projectDraftsStore, s => s.records);
  const { projects } = useWorkspaceCatalog();
  const outbox = useOutbox();
  const home = matchingHome(homes.list, job);
  const copy = job.copies.find(w => w.home && w.home === home?.home && w.environmentId === "local");
  if (!copy) return null;
  const files = homes.list?.localFiles;
  const unsaved = files?.unsaved.filter(edit => edit.workspaceId === copy.id);
  const recovery = unsaved?.length ? (
    <div className="grid gap-1 [overflow-wrap:anywhere]">
      <p>Recover unsaved edits from a deleted thread on this computer.</p>
      {unsaved.map(edit => <p className="select-text" key={edit.disk}>{edit.disk}</p>)}
    </div>
  ) : null;
  if (files?.retained.includes(copy.id)) return (
    <>
      <p>The original folder stays on this computer.</p>
      {recovery}
      <PreviousSettings key={copy.id} workspaceId={copy.id} />
    </>
  );
  if (recovery) return recovery;
  if (!outbox.complete) return null;
  const owns = (row: { environmentId: string; workspaceId?: string | null; projectId?: string | null }) =>
    row.environmentId === "local" && (row.workspaceId === copy.id || (!!row.projectId && projects.some(p =>
      p.environmentId === "local" && p.id === row.projectId && p.workspaceId === copy.id)));
  if (metas.some(owns) || Object.values(drafts).some(owns) || outbox.waiting.some(owns)) return null;
  return <UnusedStandIn name={job.label} onRemove={() => removeStandIn(copy.id)} done={close} />;
}

export function UnusedStandIn({ name, onRemove, done }: { name: string; onRemove(): Promise<void>; done(): void }) {
  const [asked, ask] = useState(false);
  return (
    <div className="flex min-h-8 items-center justify-between gap-2">
      <span>Unused stand-in</span>
      <Button variant="ghost" size="sm" aria-label="Remove stand-in" onClick={() => ask(true)}>Remove</Button>
      {asked && (
        <ConfirmDialog title={"Remove the stand-in for " + name + "?"}
          body="The project and its files stay at home. Docket can make a new stand-in when needed."
          confirmLabel="Remove" danger onCancel={() => ask(false)} onDone={done}
          onConfirm={onRemove} />
      )}
    </div>
  );
}

function PreviousSettings({ workspaceId }: { workspaceId: string }) {
  const [addons, setAddons] = useState<PreviousAddon[] | null>();
  const [asked, ask] = useState<PreviousAddon>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    previousAddons(workspaceId).then(rows => { if (live) setAddons(rows); }, () => { if (live) setAddons(null); });
    return () => { live = false; };
  }, [workspaceId, attempt]);
  if (addons === undefined) return <Bones label="Checking previous settings"><p>Previous settings</p></Bones>;
  if (addons?.length === 0) return null;
  return (
    <section aria-label="Previous settings" className="grid min-w-0 gap-1">
      <h3 className="font-medium">Previous settings</h3>
      {addons === null ? (
        <div className="flex items-center justify-between gap-2">
          <span role="status">Couldn’t read the old add-ons.</span>
          <Button size="sm" variant="secondary" onClick={() => { setAddons(undefined); retry(n => n + 1); }}>Retry</Button>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground">These add-ons no longer apply to this project.</p>
          {addons.map(addon => (
            <div key={addon.id} className="flex min-h-8 min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">{addon.name}</span>
              <Button size="sm" variant="ghost" aria-label={"Remove " + addon.name} onClick={() => ask(addon)}>Remove</Button>
            </div>
          ))}
        </>
      )}
      {asked && (
        <ConfirmDialog title={"Remove " + asked.name + " from this copy?"}
          body="Pending sends that use this add-on will no longer work. The home keeps its settings."
          danger confirmLabel="Remove" onCancel={() => ask(undefined)}
          onConfirm={() => removePreviousAddon(workspaceId, asked.id)}
          onDone={() => { setAddons(rows => rows?.filter(row => row.id !== asked.id)); ask(undefined); }} />
      )}
    </section>
  );
}

export function Unavailable({ retry, inset = true }: { retry(): void; inset?: boolean }) {
  return (
    <div className={`flex min-h-8 items-center gap-2 text-[13px] text-muted-foreground${inset ? " px-1" : ""}`}>
      <span role="status">Files and code are out of reach.</span>
      <Button size="sm" variant="secondary" onClick={retry}>Retry</Button>
    </div>
  );
}
