// A preview page for `bun run ui:preview
// src/renderer/src/surfaces/ComputersPlace.preview.tsx#OverviewStates --shot`: the Computers place's header and its
// Overview, each state in a frame of its own width. Made-up computers; rendered by nothing in the app.
import { BOX_CALM, BOX_TIGHT, MAC_CALM, PC } from "./computers/LoadSection.fixtures";
import { ComputersHeader } from "./ComputersView";
import { ViewChoice } from "./ComputersPlace";
import { OverviewPage, type OverviewHost } from "./computers/Overview";
import { Button } from "../components/ui/button";

const MAC: OverviewHost = { id: "local", name: "MacBook Pro", platform: "darwin", state: "ok", load: MAC_CALM, facts: ["This Mac", "2 of 6 threads running"], end: "Update ready" };
const BOX: OverviewHost = { id: "env_box", name: "The box", platform: "linux", state: "ok", load: BOX_CALM, facts: ["8 of 8 threads running, 3 waiting", "2 releases behind"], vm: { facts: ["Asleep"] } };
const MINI: OverviewHost = { id: "env_mini", name: "Mac mini", platform: "darwin", state: "out", facts: ["Asleep"] };
const GAMING: OverviewHost = { id: "env_pc", name: "Gaming PC", platform: "win32", state: "ok", load: PC, facts: ["In use", "No threads running"] };

const STATES: { name: string; width: number; height: number; hosts: OverviewHost[] }[] = [
  { name: "Every computer", width: 864, height: 960, hosts: [MAC, BOX, MINI, GAMING] },
  { name: "The box tight", width: 864, height: 420, hosts: [{ ...BOX, load: BOX_TIGHT, vm: undefined }] },
  { name: "Waiting for the first answers", width: 864, height: 520, hosts: [{ ...MAC, state: "waiting", load: undefined }, { ...BOX, state: "waiting", load: undefined, vm: undefined }] },
  { name: "A fleet of one", width: 864, height: 260, hosts: [{ ...MAC, end: null }] },
  { name: "Narrow", width: 400, height: 640, hosts: [MAC, MINI] },
];

export function OverviewStates({ only }: { only?: number[] }) {
  const shown = only ? only.map((i) => STATES[i]).filter(Boolean) : STATES;
  return (
    <div className="flex flex-col gap-8 p-4">
      {shown.map((state) => (
        <figure key={state.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{state.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: state.width, height: state.height }}>
            <ComputersHeader
              besideRail
              lead={<ViewChoice value="overview" onChange={() => {}} />}
              end={
                <Button variant="ghost" size="sm">
                  Add a computer…
                </Button>
              }
            />
            <OverviewPage hosts={state.hosts} onOpen={() => {}} onOpenVm={() => {}} />
          </div>
        </figure>
      ))}
    </div>
  );
}
