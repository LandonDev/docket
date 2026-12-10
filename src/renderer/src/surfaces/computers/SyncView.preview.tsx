// A preview page for `bun run ui:preview src/renderer/src/surfaces/computers/SyncView.preview.tsx#SyncStates --shot`:
// the Computers place's Sync view, wide and narrow. Made-up computers; rendered by nothing in the app.
import type { SyncComputer, SyncStatus } from "@shared/syncStatus";
import { Button } from "../../components/ui/button";
import { ComputersHeader } from "../ComputersView";
import { ViewChoice } from "../ComputersPlace";
import { SyncTable } from "./SyncView";

const at = Date.now() - 2 * 60_000;
const rec = (host: string, kind: string, state: SyncStatus["state"] = "in-step", pending: number | null = null): SyncStatus => ({ kind, host, state, at, tried: null, pending, detail: null });
const KINDS = ["accounts", "skills", "addons", "rules", "harness", "memory", "projects", "checkouts"];
const every = (host: string, over: Record<string, SyncStatus["state"]> = {}) => KINDS.map((k) => rec(host, k, over[k] ?? "in-step", over[k] === "behind" ? 3 : over[k] === "conflict" ? 2 : null));

const COMPUTERS: SyncComputer[] = [
  { environmentId: "mbp", name: "MacBook Pro", link: "up", records: every("mbp", { memory: "conflict" }) },
  { environmentId: "env_mini", name: "Mac mini", link: "up", records: every("env_mini", { skills: "behind", harness: "off", projects: "syncing" }) },
  { environmentId: "env_gaming", name: "Gaming PC", link: "up", records: every("env_gaming", { rules: "failed" }) },
  { environmentId: "env_pc", name: "PURDUE-LT", link: "down", records: [rec("env_pc", "rules", "offline")] },
];

const STATES = [
  { name: "Four computers", width: 1100, height: 360 },
  { name: "Narrow", width: 560, height: 900 },
];

export function SyncStates() {
  return (
    <div className="flex flex-col gap-8 p-4">
      {STATES.map((state) => (
        <figure key={state.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{state.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: state.width, height: state.height }}>
            <ComputersHeader
              besideRail
              lead={<ViewChoice value="sync" onChange={() => {}} />}
              end={
                <Button variant="ghost" size="sm">
                  Sync all
                </Button>
              }
            />
            <div className="@container/sync flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
              <div className="mx-auto w-full max-w-[960px] px-6 py-6">
                <SyncTable computers={COMPUTERS} policies={[]} onSynced={() => {}} />
              </div>
            </div>
          </div>
        </figure>
      ))}
    </div>
  );
}
