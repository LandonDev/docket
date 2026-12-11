// A preview page for `bun run ui:preview src/renderer/src/surfaces/computers/UpdatesView.preview.tsx#UpdatesStates --shot`:
// the Computers place's Updates view and its dialog. Made-up computers; rendered by nothing in the app.
import type { DoctorReport } from "@shared/contract";
import type { FleetWants, PlanComputer } from "@shared/fleetWant";
import { Button } from "../../components/ui/button";
import { ComputersHeader } from "../ComputersView";
import { ViewChoice } from "../ComputersPlace";
import { UpdateAllDialog } from "./UpdateAllDialog";
import { UpdatesTable, type UpdatesRowInput } from "./UpdatesView";

const doctor = (version: string, newest?: string, manual?: string): DoctorReport => ({
  found: true,
  version,
  update: { installer: manual ? "brew" : "npm", behind: !!newest, canUpdate: !manual, ...(newest ? { newest } : {}), ...(manual ? { command: manual, why: "Installed by Homebrew there" } : {}) },
});

const row = (id: string, name: string, version: string, over: Partial<UpdatesRowInput> = {}, state: Partial<UpdatesRowInput["state"]> = {}): UpdatesRowInput => ({
  id,
  envId: id,
  name,
  kind: "own",
  behind: null,
  master: null,
  ...over,
  state: { id, name, own: false, link: { is: "online" }, docket: { at: 0, version, sha: "", whenIdle: true }, ...state },
});

const ROWS: UpdatesRowInput[] = [
  row("mbp", "MacBook Pro", "1.0.512", {}, { own: true, docket: { at: 0, version: "1.0.512", sha: "", whenIdle: true, update: { phase: "waiting", version: "1.0.515" } } }),
  row("box", "The box", "1.0.510", { kind: "box", behind: 2, master: "1.0.512" }),
  row("mini", "Mac mini", "1.0.512"),
  row("gaming", "Gaming PC", "1.0.509", {}, { link: { is: "offline", since: Date.now() - 3 * 3600_000 } }),
];

const APPS: Record<string, Partial<Record<string, DoctorReport>>> = {
  mbp: { claude: doctor("2.1.311", "2.1.320"), codex: doctor("0.40.1", "0.41.0", "brew upgrade codex"), muse: doctor("1.4.28") },
  box: { claude: doctor("2.1.320"), codex: doctor("0.41.0"), muse: doctor("1.4.14", "1.4.28") },
  mini: { claude: doctor("2.1.311", "2.1.320"), codex: doctor("0.41.0"), muse: { found: false } },
};

const WANTS: FleetWants = {
  wants: { mini: { id: "w", asker: { caller: "giver", env: "mbp" }, at: 0, docket: { when: "idle" }, apps: ["claude"] }, gaming: { id: "v", asker: { caller: "giver", env: "mbp" }, at: 0, docket: { when: "idle" } } },
  holds: [{ item: "docket", version: "1.0.515", failedOn: "mini", at: 0 }],
};

const PLAN: PlanComputer[] = [
  { environmentId: "mbp", name: "MacBook Pro", kind: "giver", online: true, here: true, docket: { version: "1.0.512", newer: "1.0.515", canUpdate: true }, apps: [{ id: "claude", name: "Claude Code", version: "2.1.311", newest: "2.1.320", behind: true, canUpdate: true }], running: 2 },
  { environmentId: "box", name: "The box", kind: "box", online: true, here: false, docket: { version: "1.0.510", newer: "1.0.512", canUpdate: true, behind: 2 }, apps: [{ id: "muse", name: "Muse Code", version: "1.4.14", newest: "1.4.28", behind: true, canUpdate: true }], running: 5 },
  { environmentId: "gaming", name: "Gaming PC", kind: "own", online: false, here: false, docket: { version: "1.0.509", canUpdate: true }, apps: null, running: 0 },
  { environmentId: "purdue", name: "PURDUE-LT", kind: "managed", online: true, here: false, docket: { version: "1.0.512", newer: "1.0.515", canUpdate: true }, apps: [{ id: "codex", name: "Codex", version: "0.40.1", newest: "0.41.0", behind: true, canUpdate: true }], running: 0 },
];

const STATES = [
  { name: "Four computers", width: 1100, height: 300 },
  { name: "Narrow", width: 640, height: 560 },
];

export function UpdatesStates() {
  return (
    <div className="flex flex-col gap-8 p-4">
      {STATES.map((state) => (
        <figure key={state.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{state.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: state.width, height: state.height }}>
            <ComputersHeader
              besideRail
              lead={<ViewChoice value="updates" onChange={() => {}} />}
              end={
                <Button variant="ghost" size="sm">
                  Update all…
                </Button>
              }
            />
            <div className="@container/updates flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-auto">
              <div className="mx-auto w-full max-w-[960px] px-6 py-6">
                <UpdatesTable rows={ROWS} columns={["claude", "codex", "muse"]} apps={APPS} wants={WANTS} onUpdate={() => {}} onCancel={async () => {}} updatable={() => true} />
              </div>
            </div>
          </div>
        </figure>
      ))}
    </div>
  );
}

export function UpdateAllStates() {
  return <UpdateAllDialog computers={PLAN} caller="giver" holds={[]} onClose={() => {}} onDone={() => {}} />;
}
