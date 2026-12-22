import { IDLE_STATUS, registry } from "../../../lib/connection";
import { setWorkOn } from "../../../lib/workSwitch";
import { workPlaceRow } from "../../../lib/workPlaces";
import { PlaceFrame } from "../../../work/places/WorkPlacePage";
import { TodayPageView } from "../../../work/today/TodayView";
import { WorkspaceRow } from "../../frame/WorkspaceRow";
import "../../frame/frame.css";
import { workspaceRows } from "../../frame/rows";
import { workspaceIdentity } from "../../identity";
import { workspaceLayout } from "../layout";

const host = "preview";
const online = new Set([host]);
const workspaces = ["Garden", "Atlas"].map((name, index) => ({
  name, id: String(index), path: "/" + name, environmentId: host, git: true, createdAt: index,
}));
const identity = workspaceIdentity({ workspaces, primary: host, box: host, ownOrder: [], workOn: online, reachable: online, links: [] });
const rows = workspaceRows(identity, new Set(workspaces.map(w => w.path)), online, new Map(), {});
const noop = () => {};
const off = () => noop;
const link = {
  environmentId: host, connected: true, onOpen: off, onClose: off, onPush: off,
  request: async (method: string) => {
    if (method === "work.lifeos.status") return { lifeos: { state: "signed-out" }, keys: [] };
    throw new Error("no " + method);
  },
};
const status = { ...IDLE_STATUS, transport: "open", lastHello: { build: { headless: true }, caps: ["admin"] } } as never;
const statuses = new Map([[host, status]]);

/** Today with no job, under One Docket's tabs, the activity column folded. */
export function TodayAdd() {
  Object.assign(registry, { holds: () => true, statuses: () => statuses, statusOf: () => status, linkOf: () => link, link: () => link });
  setWorkOn(host, true);
  return (
    <div className="one-window flex h-[560px] flex-col bg-background">
      <div className="one-top flex min-h-10 items-center border-b border-border bg-sidebar px-2">
        <WorkspaceRow rows={rows} active="" covered home={false} chatCount={0} layout={workspaceLayout.getSnapshot()}
          ports={{
            rail: { onOpenProject: noop, onSelectProject: noop } as never,
            workspaceOrder: rows.map(row => row.key), navigate: noop,
            workspaceLinks: { identity, links: [], state: () => "readonly", retry: noop, add: async () => {}, remove: async () => {} },
          }}
          onChats={noop} onSelect={noop} empty={null} />
      </div>
      <div className="app-shell flex min-h-0 flex-1">
        <PlaceFrame place="today" label="Today" icon={workPlaceRow("today")?.icon} onClose={noop} onToggleSidebar={noop}
          head={<time className="text-xs tabular-nums text-muted-foreground">Mon, Nov 23</time>}>
          <TodayPageView model={{ kind: "no-jobs" }} hostName={() => ""} />
        </PlaceFrame>
      </div>
    </div>
  );
}
