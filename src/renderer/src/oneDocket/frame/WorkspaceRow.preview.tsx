import { workspaceIdentity } from "../identity";
import { workspaceLayout } from "../features/layout";
import { WorkspaceRow } from "./WorkspaceRow";
import { workspaceRows } from "./rows";
import "./frame.css";

const host = "preview";
const online = new Set([host]);
const workspaces = ["Garden", "Atlas", "Studio", "Field guide"].map((name, index) => ({
  name, id: String(index), path: "/" + name, environmentId: host, git: true, createdAt: index,
}));
const identity = workspaceIdentity({
  workspaces, primary: host, box: host, ownOrder: [], workOn: online, reachable: online, links: [],
});
const rows = workspaceRows(identity, new Set(workspaces.map(w => w.path)), online,
  new Map([["code:preview:0", 3]]), {}, new Map([["code:preview:0", 2], ["code:preview:3", 1]]));

export function WorkspaceRowPreview() {
  const order = rows.map(row => row.key);
  return (
    <div className="one-window">
      <div className="one-top flex min-h-10 items-center border-b border-border px-2">
        <WorkspaceRow rows={rows} active={order[0]} home={false} chatCount={1} chatRunning={1}
          layout={{ ...workspaceLayout.getSnapshot(), hidden: new Set([order[3]]) }}
          ports={{
            workspaceOrder: order, navigate: () => {},
            workspaceLinks: {
              identity, links: [], state: () => "readonly", retry: () => {},
              add: async () => {}, remove: async () => {},
            },
          }}
          onChats={() => {}} onSelect={() => {}} empty={null} />
      </div>
    </div>
  );
}
