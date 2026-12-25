/** What agents may do on a server or a group, and which jobs' threads see it: the same choice wherever it is set. */
import { useState } from "react";
import type { ServerAccess } from "@shared/contract-servers";
import { accessOf, jobsOf } from "@shared/servers/rules";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { CheckRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { PageRow, PageSection } from "../../components/page";
import { Button } from "../../components/ui/button";
import { RadioChoice, RadioGroup } from "../../components/ui/radio-group";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import type { ServersPartProps } from "./parts";
import { countOf, lineOf } from "./said";

export type AccessAt = { at: "server" | "group"; id: string };
type Shared = Pick<ServersPartProps, "env" | "state" | "call">;

export const ACCESS_WORD: Record<ServerAccess, string> = { off: "Off", ask: "Ask", free: "Run freely" };
/** Said here alone, where he sets it. */
const ACCESS_LINE: Record<ServerAccess, [one: string, many: string]> = {
  off: ["Agents cannot see it.", "Agents cannot see them."],
  ask: ["Each command and change waits for you, Away or not.", "Each command and change waits for you, Away or not."],
  free: ["Agents do anything its login can, without asking.", "Agents do anything their logins can, without asking."],
};
/** The radio's value for a server that follows its group. */
const GROUP = "group";

export function AccessChoice({ of, state, call }: Omit<Shared, "env"> & { of: AccessAt }) {
  const server = of.at === "server" ? state.servers.find((s) => s.id === of.id) : undefined;
  const group = state.groups.find((g) => g.id === (server ? server.groupId : of.id));
  const own = server ? server.access : (group?.access ?? null);
  const kept = own ?? (server && group ? GROUP : "ask");
  // his pick shows at once; the push that carries it takes its place
  const [asked, setAsked] = useState<{ to: string; from: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const value = asked && asked.from === kept ? asked.to : kept;
  const pick = (to: string) => {
    if (to === value) return;
    setAsked({ to, from: kept });
    setError(null);
    call("servers.access.set", { of, access: to === GROUP ? null : (to as ServerAccess) }).catch((err: unknown) => {
      setAsked(null);
      setError(lineOf(err));
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <RadioGroup aria-label="Agents" value={value} onValueChange={pick}>
        {server && group ? <RadioChoice value={GROUP} label={`As ${group.name}: ${ACCESS_WORD[group.access ?? "ask"]}`} /> : null}
        {(["off", "ask", "free"] as const).map((each) => (
          <RadioChoice key={each} value={each} label={ACCESS_WORD[each]} description={ACCESS_LINE[each][server ? 0 : 1]} />
        ))}
      </RadioGroup>
      <ErrorLine error={error} />
    </div>
  );
}

/** The jobs home knows, by the name he gave each. */
export function useJobs(env: string): { id: string; name: string }[] {
  return useWorkspaces()
    .filter((w) => w.environmentId === env)
    .map((w) => ({ id: w.id, name: w.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export function jobsLine(ids: readonly string[] | null, jobs: readonly { id: string; name: string }[]): string {
  if (!ids) return "Every job";
  const names = ids.flatMap((id) => jobs.find((j) => j.id === id)?.name ?? []);
  if (!names.length) return countOf(ids.length, "job");
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
}

/** Which jobs' threads see it, as a row with its one act. Nothing to say while agents see it not at all. */
export function JobsRow({ of, env, state, call }: Shared & { of: AccessAt }) {
  const [open, setOpen] = useState(false);
  const jobs = useJobs(env);
  const server = of.at === "server" ? state.servers.find((s) => s.id === of.id) : undefined;
  const group = state.groups.find((g) => g.id === (server ? server.groupId : of.id));
  const own = (server ? server.jobs : group?.jobs) ?? null;
  const ids = server ? jobsOf(server, state.groups) : own;
  if ((server ? accessOf(server, state.groups) : (group?.access ?? "ask")) === "off") return null;
  return (
    <>
      <PageRow title={server ? "Jobs that see it" : "Jobs that see them"} description={jobsLine(ids, jobs)}>
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          Change…
        </Button>
      </PageRow>
      {open ? <JobsDialog of={of} name={(server ?? group)?.name ?? ""} from={server ? (group ?? null) : null} own={own} jobs={jobs} call={call} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function JobsDialog({ onClose, name, ...rest }: Parameters<typeof JobsForm>[0] & { name: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Jobs that see ${name}`} size="sm" busy={busy} onClose={onClose}>
      <JobsForm {...rest} onBusy={setBusy} busy={busy} onClose={onClose} />
    </Modal>
  );
}

function JobsForm({
  of,
  from,
  own,
  jobs,
  call,
  busy = false,
  onBusy,
  onClose,
}: {
  of: AccessAt;
  /** the group a server takes its jobs from while it has none of its own */
  from: { name: string; jobs?: string[] | null } | null;
  own: readonly string[] | null;
  jobs: readonly { id: string; name: string }[];
  call: ServersPartProps["call"];
  busy?: boolean;
  onBusy?: (busy: boolean) => void;
  onClose: () => void;
}) {
  const close = useModalClose();
  const [some, setSome] = useState(own !== null);
  const [picked, setPicked] = useState<string[]>([...(own ?? [])]);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    onBusy?.(true);
    setError(null);
    try {
      await call("servers.jobs.set", { of, jobs: some ? picked : null });
      onBusy?.(false);
      close?.(onClose);
    } catch (err) {
      setError(lineOf(err));
      onBusy?.(false);
    }
  };
  return (
    <>
      <ModalBody>
        <RadioGroup aria-label="Jobs" value={some ? "some" : "all"} onValueChange={(next) => setSome(next === "some")}>
          <RadioChoice value="all" label={from?.jobs ? `As ${from.name}: ${jobsLine(from.jobs, jobs)}` : "Every job"} />
          <RadioChoice value="some" label="Only these" description="To threads of any other job it is Off." />
        </RadioGroup>
        {some ? (
          <div role="group" aria-label="Only these" className="flex max-h-64 flex-col overflow-x-hidden overflow-y-auto ps-6">
            {jobs.map((job) => (
              <CheckRow key={job.id} label={job.name} checked={picked.includes(job.id)} onCheckedChange={(on) => setPicked((all) => (on ? [...all, job.id] : all.filter((id) => id !== job.id)))} />
            ))}
          </div>
        ) : null}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} pending={busy} confirmLabel="Save" disabled={some && !picked.length} onConfirm={() => void save()} />
    </>
  );
}

/** A group's access, as a dialog: the servers in it with a word of their own keep it, and it says which. */
export function GroupAccess({ groupId, onClose, ...shared }: Shared & { groupId: string; onClose: () => void }) {
  const { state } = shared;
  const group = state.groups.find((g) => g.id === groupId);
  const apart = state.servers.filter((s) => s.groupId === groupId && s.access !== null);
  const of: AccessAt = { at: "group", id: groupId };
  return (
    <Modal title={group?.name ?? "Group"} size="sm" onClose={onClose}>
      <ModalBody>
        <PageSection title="Agents">
          <AccessChoice of={of} {...shared} />
          <JobsRow of={of} {...shared} />
        </PageSection>
        {apart.length ? (
          <PageSection title="Set on their own">
            <ul className="max-h-40 overflow-x-hidden overflow-y-auto">
              {apart.map((s) => (
                <li key={s.id} className="flex h-8 min-w-0 items-center justify-between gap-3 text-[13px] leading-5">
                  <span className="min-w-0 truncate text-foreground">{s.name}</span>
                  <span className="shrink-0 text-muted-foreground">{ACCESS_WORD[s.access ?? "ask"]}</span>
                </li>
              ))}
            </ul>
          </PageSection>
        ) : null}
      </ModalBody>
      <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} />
    </Modal>
  );
}
