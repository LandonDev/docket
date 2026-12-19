import { workspaceIdentity } from "../identity";
import { workspaceLayout } from "../features/layout";
import type { ReactNode } from "react";
import { Blocks, ChevronDown, Inbox, Layers, MessageMultiple, Moon, Plus, Search, Settings } from "../../chrome/icons";
import { IconButton } from "../../chrome/TitleBar";
import { Button } from "../../components/ui/button";
import { TabContents, WorkspaceRow } from "./WorkspaceRow";
import { workspaceRows, type Row } from "./rows";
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

const FITS = ["full", "counts", "history", "pages", "dense", "compact", "minimal"] as const;
const tab = (label: string, count = 0, running = 0, more: Partial<Row> = {}): Row =>
  ({ key: `code:preview:${label}`, label, glyph: "code:preview:" + label, offline: false, count, running, ...more });
const STATES: [string, Row, boolean?][] = [
  ["resting", tab("Garden")],
  ["active", tab("Garden"), true],
  ["unread 3", tab("Garden", 3)],
  ["unread 12", tab("Garden", 12)],
  ["unread 99+", tab("Garden", 140)],
  ["working 1", tab("Garden", 0, 1)],
  ["working 8", tab("Garden", 0, 8)],
  ["working 12", tab("Garden", 0, 12)],
  ["working 99+", tab("Garden", 0, 140)],
  ["working 8, unread 3", tab("Garden", 3, 8)],
  ["working 12, unread 12, active", tab("Garden", 12, 12), true],
  ["offline", tab("Garden", 0, 0, { offline: true })],
];

function Tab({ row, active }: { row: Row; active?: boolean }) {
  return (
    <Button variant="ghost" size="sm" className="one-choice relative" aria-current={active || undefined}
      data-offline={row.offline || undefined}>
      <TabContents row={row} titleRef={() => {}} />
    </Button>
  );
}

function Bar({ fit, children }: { fit: string; children: ReactNode }) {
  return (
    <div data-state={fit} className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2" data-fit={fit}>
      <nav className="flex min-w-0 flex-1 items-center gap-1">{children}</nav>
    </div>
  );
}

/** Every state a tab takes, one to a bar, then a whole row at each fitting step. */
export function TabStates() {
  return (
    <div className="one-window">
      {STATES.map(([name, row, active]) => (
        <Bar key={name} fit={name}>
          <Tab row={row} active={active} />
          <Tab row={tab("Atlas")} />
        </Bar>
      ))}
      {FITS.map(fit => (
        <div key={fit} data-state={fit} data-fit={fit}
          className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2">
          <nav className="flex min-w-0 flex-1 items-center gap-1">
            <Button variant="ghost" size="sm" className="one-choice one-chats">
              <MessageMultiple aria-hidden className="size-4" />
              <span className="one-name" data-label="Chats">Chats</span>
            </Button>
            <Tab row={tab("Garden", 3, 8)} active />
            <Tab row={tab("Atlas")} />
            <Tab row={tab("Studio", 12)} />
            <Tab row={tab("Field guide", 0, 2)} />
            <Button variant="ghost" size="sm" className="one-more text-muted-foreground tabular-nums">
              +3<ChevronDown aria-hidden className="one-chev" />
            </Button>
          </nav>
          <div className="flex items-center gap-1 max-[760px]:contents">
          <div className="one-wide flex items-center gap-1">
            <IconButton label="Inbox"><Inbox /></IconButton>
          </div>
          <div className="one-tools flex items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="Pages" className="one-pages"><Blocks /><span>Pages</span></Button>
            <Button size="sm" variant="ghost" className="away-trigger"><Moon /><span>Away history</span></Button>
            <Button size="sm" variant="ghost" className="one-choice ms-auto">
              <Layers /><span className="one-name" data-label="Overview">Overview</span>
            </Button>
            <div className="one-wide"><IconButton label="Settings"><Settings /></IconButton></div>
          </div>
          <div className="one-actions flex items-center gap-1">
            <IconButton label="Search"><Search /></IconButton>
            <IconButton label="New thread"><Plus /></IconButton>
          </div>
          </div>
        </div>
      ))}
    </div>
  );
}
