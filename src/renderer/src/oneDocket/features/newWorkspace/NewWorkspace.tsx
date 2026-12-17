import { useState } from "react";
import { WORKSPACE_NAME_MAX } from "@shared/domain";
import { headlessOf } from "@shared/linkHomes";
import { ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { registry, useEnvironmentStatuses, type EnvironmentStatus } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { capsMay } from "../../../lib/linkMay";
import { useWorkHosts } from "../../../lib/workSwitch";
import { createWorkWorkspace } from "../../../work/shell/actions";
import type { WorkspaceActions } from "../../navigation/workspaceRail";
import type { WorkspaceIdentity } from "../../identity";
import { SectorPicker, selectable, sectorText, type Selection } from "./SectorPicker";
import { useSectors } from "./useSectors";

export function creationHome(primary: string, hosts: ReadonlySet<string>, statuses: ReadonlyMap<string, EnvironmentStatus>) {
  for (const [id, status] of statuses) {
    if (hosts.has(id) && status.transport === "open" && headlessOf(status.lastHello?.build)) return id;
  }
  return hosts.has(primary) && statuses.get(primary)?.transport === "open" ? primary : null;
}

type Props = { rail: WorkspaceActions; identity: WorkspaceIdentity; close(): void };

export function NewWorkspace({ rail, identity, close }: Props) {
  const hosts = useWorkHosts();
  const statuses = useEnvironmentStatuses();
  const home = creationHome(registry.primaryEnvironmentId, hosts, statuses);
  const allowed = home && registry.holds(home) && capsMay(statuses.get(home)?.lastHello, "workspace.create");
  const [kind, setKind] = useState<"job" | "code">(allowed ? "job" : "code");
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(true);
  const dismiss = () => setOpen(false);
  return (
    <Sheet open={open} onOpenChange={next => { if (!pending) setOpen(next); }} onOpenChangeComplete={next => { if (!next) close(); }}>
      <SheetContent showCloseButton={!pending}>
        <SheetHeader>
          <SheetTitle>New workspace</SheetTitle>
          <SheetDescription>Create a project for Work or open a folder for code.</SheetDescription>
        </SheetHeader>
        <div className="px-5 pb-4">
          <ChoiceToggle label="Workspace type" value={kind} onChange={setKind} disabled={pending}
            options={[{ value: "job", label: "Project" }, { value: "code", label: "Code folder" }]} />
        </div>
        {kind === "code" ? (
          <>
            <p className="px-5 text-muted-foreground">Choose a folder to open. You can add it to a project later.</p>
            <SheetFooter>
              <Button variant="ghost" onClick={dismiss}>Cancel</Button>
              <Button onClick={() => { dismiss(); rail.onOpenProject?.(undefined, "Add workspace"); }}>Choose folder…</Button>
            </SheetFooter>
          </>
        ) : home && allowed ? (
          <ProjectForm key={home} home={home} identity={identity} rail={rail} close={dismiss}
            pending={pending} setPending={setPending} />
        ) : (
          <p role="status" className="px-5 text-muted-foreground">
            {home ? "You don’t have permission to create a project here." : "Turn on Work in Settings to create a project."}
          </p>
        )}
      </SheetContent>
    </Sheet>
  );
}

function ProjectForm({ rail, identity, home, close, pending, setPending }: Props & {
  home: string; pending: boolean; setPending(value: boolean): void;
}) {
  const directory = useSectors(home);
  const [selection, setSelection] = useState<Selection>({ key: null });
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState(() => crypto.randomUUID());
  const used = selection.key && identity.tabs.find(t => t.job?.copies.some(row => row.sector === selection.key));
  const trimmed = name.trim();
  const valid = !!trimmed && !used && selectable(directory, selection);
  async function submit() {
    if (!valid || pending) return;
    if (!registry.link(home)?.connected) {
      setError("Work is out of reach. Try again when it reconnects.");
      return;
    }
    setPending(true);
    setError(null);
    const options = {
      name: trimmed, sector: selection.key,
      ...(selection.key && selection.account && { sectorAccount: selection.account, sectorOperation: operation }),
    };
    try {
      const job = await createWorkWorkspace(home, options);
      close();
      rail.onSelectProject(job.path);
    } catch (err) {
      setError(dialogErrorWords(err));
    }
    setPending(false);
  }
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-5 pb-5">
        <Field label="Project name">
          <Input autoFocus aria-label="Project name" value={name} maxLength={WORKSPACE_NAME_MAX} disabled={pending}
            onChange={event => { setName(event.target.value); setError(null); setOperation(crypto.randomUUID()); }} />
        </Field>
        <SectorPicker environmentId={home} value={selection.key} directory={directory} disabled={pending}
          onChange={next => {
            if (next.key && (!trimmed || (selection.key && trimmed === sectorText(directory, selection.key)))) {
              setName(sectorText(directory, next.key));
            }
            setSelection(next);
            setError(null);
            setOperation(crypto.randomUUID());
          }} />
        <ErrorLine error={used ? `${used.label} already uses this sector.` : error} />
      </div>
      <SheetFooter className="border-t border-border">
        <Button type="button" variant="ghost" disabled={pending} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!valid || pending}><BusyLabel busy={pending} label="Create project" /></Button>
      </SheetFooter>
    </form>
  );
}
