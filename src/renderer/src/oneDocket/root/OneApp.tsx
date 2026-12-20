import { useLayoutEffect, useRef, useState } from "react";
import { leaveParked } from "../../lib/parked";
import { openWorkView } from "../../lib/workSwitch";
import { AppShell, ShellBody, type ShellParts } from "../../shell/AppShell";
import { settingsChunk } from "../../surfaces/chunks";
import { shell, useShell } from "../../stores/shell";
import { bindPageAction } from "../../surfaces/pageAction";
import { Keep } from "../features/resources/Keep";
import { bindNeedLine } from "../features/clearNeed";
import { bindReviews } from "../features/reviews/bind";
import { bindMasterPage, bindRunPlan, bindSideFace } from "../features/master/faces";
import { MasterPlanSlot } from "../../surfaces/threads/master/runPlan/MasterPlan";
import { MasterPage } from "../features/master/MasterPage";
import { resourcesFace } from "../features/resources/face";
import { sisterFace } from "../features/sister";
import { nameCleanUp } from "../../lib/threadMenu";
import { bindBrowserPane } from "../features/browser";
import { GoActions } from "../features/justGo";
import { bindActivityCommand } from "../features/doors/activityCommand";
import { bindRunning } from "../features/running/bind";
import Frame from "../frame/Frame";

const SettingsNav = settingsChunk.surface("SettingsNav");

function SettingsColumn() {
  const section = useShell((s) => s.settingsSection);
  return (
    <div className="col-start-1 row-start-2 row-end-3 flex min-h-0 w-[clamp(172px,33vw,288px)] flex-col border-r border-border bg-sidebar pt-2 text-[13px]">
      <SettingsNav section={section} onSelect={shell.selectSettingsSection} onClose={shell.closeSettings} />
    </div>
  );
}

export function OneLayout({ rail, titleBar, panes, overlays }: ShellParts) {
  const backRef = useRef<(() => boolean) | null>(null);
  const [overview, park] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const settingsOpen = useShell((s) => s.settingsOpen);
  const covered = overview || activityOpen;
  useLayoutEffect(leaveParked, [covered]);
  return (
    <GoActions>
    <div className="one-window grid h-full min-h-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-background text-foreground">
      <Frame
        rail={rail}
        titleActions={titleBar}
        actions={{
          onSelectProject: rail.onSelectProject,
          onSelectProjectCard: rail.onSelectProjectCard,
          onNewChat: rail.onNewChat,
          thread: (id, seq, choice) => rail.onSelectSession(id, seq, { choice }),
          chats: () => {
            shell.closeOverlays();
            openWorkView(null);
            rail.onOpenChats();
          },
          workChats: rail.onOpenWorkChats,
          back: rail.onGoBack,
          newThread: rail.onNew,
          activateTab: rail.activateTab,
        }}
        nativeOverlay={overlays.open}
        backRef={backRef}
        park={park}
        activityOpen={activityOpen}
        setActivityOpen={setActivityOpen}
      />
      {settingsOpen && !covered && <SettingsColumn />}
      <div
        data-parked={covered || undefined}
        className="app-shell relative col-start-2 row-start-2 flex h-full min-h-0 min-w-0 bg-background text-foreground"
      >
        <ShellBody
          titleBar={{
            ...titleBar,
            onGoBack: () => { if (!backRef.current?.()) rail.onGoBack(); },
          }}
          panes={panes}
          overlays={overlays}
        />
      </div>
    </div>
    </GoActions>
  );
}

// Only the launch switch imports this root. AppShell reads the command
// during render, before any layout effect can run.
const releaseActivity = bindActivityCommand();
import.meta.hot?.dispose(releaseActivity);
const releaseKeep = bindPageAction(Keep);
import.meta.hot?.dispose(releaseKeep);
const releaseNeedLine = bindNeedLine();
import.meta.hot?.dispose(releaseNeedLine);
const releaseReviews = bindReviews();
import.meta.hot?.dispose(releaseReviews);
const releaseMasterPage = bindMasterPage(MasterPage);
import.meta.hot?.dispose(releaseMasterPage);
// The run plan card under the master's board head: the shared card (surfaces/threads/master/runPlan/).
const releaseRunPlan = bindRunPlan(MasterPlanSlot);
import.meta.hot?.dispose(releaseRunPlan);
// The faces beside a master's work log, Sister first: two bound, the pane's head is their toggle.
const releaseSister = bindSideFace("sister", sisterFace);
import.meta.hot?.dispose(releaseSister);
const releaseResources = bindSideFace("resources", resourcesFace);
import.meta.hot?.dispose(releaseResources);
// The thread menu's clean-up row is "Clean up…" here, so Resources (features/resources) keeps his word.
const releaseCleanUp = nameCleanUp("Clean up");
import.meta.hot?.dispose(releaseCleanUp);
const releaseBrowserPane = bindBrowserPane();
import.meta.hot?.dispose(releaseBrowserPane);
const releaseRunning = bindRunning();
import.meta.hot?.dispose(releaseRunning);

export default function OneApp() {
  return <AppShell Layout={OneLayout} />;
}
