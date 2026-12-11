import { useState, type ReactNode } from "react";
import { ChoiceToggle } from "../components/choice-toggle";
import { Button } from "../components/ui/button";
import { COMPUTERS_VIEWS, type ComputersViewId } from "../lib/computersPlace";
import { isWebMode } from "../lib/nativeWeb";
import { usePageEscape } from "../lib/pageEscape";
import { tellAddComputerChanged } from "../lib/settings/addComputer";
import { computerLoadPage } from "../lib/computerPage";
import { shell, useShell } from "../stores/shell";
import { ComputersHeader, ComputersView } from "./ComputersView";
import { ComputerDetail } from "./computers/ComputerDetail";
import { OverviewPage, useOverview, type OverviewHost } from "./computers/Overview";
import { SyncView } from "./computers/SyncView";
import { UpdatesView } from "./computers/UpdatesView";
import { AddComputerDialog } from "./settings/computers/AddComputer";

/**
 * The Computers place (docs/DESIGN.md "Computers"): one home for his machines, a page over the thread area as Masters
 * and Load are. Its 40px header says "Computers", then the view choice, then at its end the one verb, Add a computer….
 * On Screens the header is the stage's bar, as it always was, with the choice kept at its start. A computer's page
 * (`ComputerDetail`) stands over the view while one is open. No motion on open or close: a key opens it many times a
 * day. In the browser's /ui it draws no picture of any machine and adds none.
 */

type Props = {
  besideRail?: boolean;
  onClose: () => void;
  onToggleSidebar: () => void;
  onOpenSession: (threadId: string, host: string) => void;
  /** Add workspace here… on a computer's menu: the folder picker on that computer. */
  onAddWorkspace: (environmentId: string) => void;
};

/** The view choice, the same control on every view. */
export function ViewChoice({ value, onChange }: { value: ComputersViewId; onChange: (view: ComputersViewId) => void }) {
  return <ChoiceToggle label="View" value={value} options={COMPUTERS_VIEWS} onChange={onChange} />;
}

/** A computer's line: its page here; this window's own computer's is Threads on {mac} in Settings, where its Load
 *  section is (`computerLoadPage`; Settings opens a computer's page in this place). */
function openComputer(host: OverviewHost): void {
  shell.openSettings(computerLoadPage(host.id));
}

function Overview({ besideRail, onClose, onToggleSidebar, onAddWorkspace, lead }: Omit<Props, "onOpenSession"> & { lead: ReactNode }) {
  const hosts = useOverview();
  const [adding, setAdding] = useState(0);
  usePageEscape(onClose, { fields: "blur" });
  return (
    <div role="region" aria-label="Computers" data-computers-place="overview" className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      <ComputersHeader
        besideRail={besideRail}
        onClose={onClose}
        onToggleSidebar={onToggleSidebar}
        lead={lead}
        // The browser's /ui adds no computer: a pairing is made at a desktop.
        end={
          isWebMode() ? null : (
            <Button variant="ghost" size="sm" onClick={() => setAdding((n) => n + 1)}>
              Add a computer…
            </Button>
          )
        }
      />
      <OverviewPage hosts={hosts} onOpen={openComputer} onOpenVm={() => shell.openComputerPage("winvm")} onAddWorkspace={onAddWorkspace} />
      {adding ? <AddComputerDialog key={adding} onClose={() => setAdding(0)} onChanged={tellAddComputerChanged} /> : null}
    </div>
  );
}

/** Sync: the place's header with Sync all at its end, over the table. */
function Sync({ besideRail, onClose, onToggleSidebar, lead }: Pick<Props, "besideRail" | "onClose" | "onToggleSidebar"> & { lead: ReactNode }) {
  usePageEscape(onClose, { fields: "blur" });
  return <SyncView header={(end) => <ComputersHeader besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} lead={lead} end={end} />} />;
}

/** Updates: the place's header with Update all… at its end, over the table. */
function Updates({ besideRail, onClose, onToggleSidebar, lead }: Pick<Props, "besideRail" | "onClose" | "onToggleSidebar"> & { lead: ReactNode }) {
  usePageEscape(onClose, { fields: "blur" });
  return <UpdatesView header={(end) => <ComputersHeader besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} lead={lead} end={end} />} />;
}

export function ComputersPlace({ besideRail = false, onClose, onToggleSidebar, onOpenSession, onAddWorkspace }: Props) {
  const view = useShell((s) => s.computersView);
  const page = useShell((s) => s.computerPage);
  if (page) return <ComputerDetail page={page} besideRail={besideRail} onBack={shell.closeComputerPage} onClose={onClose} onToggleSidebar={onToggleSidebar} />;
  const lead = <ViewChoice value={view} onChange={shell.showComputersView} />;
  if (view === "updates") return <Updates besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} lead={lead} />;
  if (view === "sync") return <Sync besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} lead={lead} />;
  if (view === "screens") return <ComputersView besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} onOpenSession={onOpenSession} lead={lead} />;
  return <Overview besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} onAddWorkspace={onAddWorkspace} lead={lead} />;
}
