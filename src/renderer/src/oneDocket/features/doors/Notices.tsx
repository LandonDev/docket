import { useEffect, useState, type ReactNode } from "react";
import { ACCOUNT_PROVIDERS, type AccountProvider } from "@server/shared/accounts";
import { PROVIDER_NAME } from "@server/shared/usageMeter";
import { Eye } from "../../../chrome/icons";
import { RailRow } from "../../../chrome/RailRow";
import { SignInRow, useSignInTarget } from "../../../chrome/SignInRow";
import { UpdateRow, useUpdateRowState } from "../../../chrome/UpdateRow";
import { loadToast } from "../../../chrome/toastSync";
import { bootResumeLine, dismissBootResume, useBootResumeNotices } from "../../../lib/bootResume";
import { limitHeld } from "../../../lib/limitShown";
import { warmProjectForCwd } from "../../../lib/monaco/focusBoot";
import { looksLikeProject } from "../../../lib/recents";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import { stopWatchers, useVideoWatchers } from "../../../lib/videoWatchers";
import { useProjectCwds } from "../../../stores/project";
import { limitStripChunk } from "../../../surfaces/chunks";
import type { FramePorts } from "../../ports";
import "./doors.css";

const LimitStrip = limitStripChunk.surface("LimitStrip");

// The frame outlives the side column, including on Settings and Overview.
function useRailEffects() {
  const notices = useBootResumeNotices();
  useEffect(() => {
    if (!notices.length) return;
    const line = bootResumeLine(notices.reduce((count, notice) => count + notice.count, 0));
    for (const notice of notices) dismissBootResume(notice.environmentId);
    void loadToast().then(toast => toast(line));
  }, [notices]);

  const { sidebarCwd, gitCwd } = useProjectCwds();
  const root = gitCwd || sidebarCwd;
  const inProject = looksLikeProject(sidebarCwd);
  useEffect(() => {
    if (inProject) void warmProjectForCwd(root);
  }, [inProject, root]);
}

function Watched() {
  const watchers = useVideoWatchers();
  if (!watchers.length) return null;
  return <WatchNotice driving={watchers.some(w => w.driving)} stop={stopWatchers} />;
}

export function WatchNotice({ driving, stop }: { driving: boolean; stop(): Promise<unknown> }) {
  const [stopping, setStopping] = useState(false);
  const line = driving ? "Someone is controlling your screen" : "Someone is watching your screen";
  return (
    <RailRow
      icon={Eye}
      label={line}
      ariaLabel={line + ". Stop"}
      className="text-foreground"
      trailing="Stop"
      disabled={stopping}
      onClick={() => {
        setStopping(true);
        void stop().catch(() => undefined).finally(() => setStopping(false));
      }}
      data-watched-line=""
    />
  );
}

export function Notices({ ports }: { ports: FramePorts }) {
  useRailEffects();
  const signIn = useSignInTarget();
  const update = useUpdateRowState();
  const stopped = useSessionMetasWhere(limitHeld).length > 0;
  return (
    <NoticeBar>
      <Watched />
      {signIn && <SignInRow provider={signIn} />}
      {update && update.kind !== "check" && <UpdateRow state={update} onOpenWhatsNew={ports.rail?.onOpenWhatsNew} />}
      {stopped && ACCOUNT_PROVIDERS.map(provider => (
        <LimitNotice key={provider} provider={provider}><LimitStrip provider={provider} /></LimitNotice>
      ))}
    </NoticeBar>
  );
}

export function LimitNotice({ provider, children }: { provider: AccountProvider; children: ReactNode }) {
  return (
    <div className="one-limit">
      <span className="text-[13px] font-medium text-foreground">{PROVIDER_NAME[provider]} limit</span>
      {children}
    </div>
  );
}

export function NoticeBar({ children }: { children: ReactNode }) {
  return (
    <div className="max-h-[30vh] overflow-x-hidden overflow-y-auto overscroll-contain px-1 border-b border-border empty:hidden max-[760px]:[&_button]:min-h-11">
      {children}
    </div>
  );
}
