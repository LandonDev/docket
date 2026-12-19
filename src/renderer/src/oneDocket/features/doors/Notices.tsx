import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ACCOUNT_PROVIDERS, PICKED_PROVIDERS, type AccountProvider } from "@server/shared/accounts";
import type { LimitLine } from "@server/shared/limitStrip";
import { PROVIDER_NAME } from "@server/shared/usageMeter";
import { Eye, X } from "../../../chrome/icons";
import { RailRow } from "../../../chrome/RailRow";
import { SignInRow, useSignInTarget } from "../../../chrome/SignInRow";
import { UpdateRow, useUpdateRowState } from "../../../chrome/UpdateRow";
import { loadToast } from "../../../chrome/toastSync";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { bootResumeLine, dismissBootResume, useBootResumeNotices } from "../../../lib/bootResume";
import { registry } from "../../../lib/connection";
import { limitHeld } from "../../../lib/limitShown";
import { warmProjectForCwd } from "../../../lib/monaco/focusBoot";
import { looksLikeProject } from "../../../lib/recents";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import { useUpdateSnapshot } from "../../../lib/updateStore";
import { stopWatchers, useVideoWatchers } from "../../../lib/videoWatchers";
import { useAccounts } from "../../../stores/accounts";
import { useProjectCwds } from "../../../stores/project";
import { shell } from "../../../stores/shell";
import { limitStripChunk } from "../../../surfaces/chunks";
import type { FramePorts } from "../../ports";
import { closeNotice, forgetNotice, limitClosed, limitShown, updateShown, useAllClosed, useClosed, watchClosed, watchShown } from "./closed";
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

/**
 * A notice's close: it hides the notice and does nothing else. The notice's
 * own press stays the row; this stands after it, at the bar's end.
 */
export function NoticeClose({ of, onClose }: { of: string; onClose(): void }) {
  return (
    <Tip label="Close">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Close ${of}`}
        className="one-notice-close relative shrink-0 text-muted-foreground after:absolute after:-inset-1 after:content-['']"
        onClick={onClose}
        data-notice-close=""
      >
        <X />
      </Button>
    </Tip>
  );
}

export function Closable({ of, onClose, own, children }: { of: string; onClose(): void; own?: boolean; children: ReactNode }) {
  return (
    // `own`: the row has a dismissal of its own on hover, and this close stands in its place.
    <div className="one-closable flex items-center gap-1 pe-2" data-own-close={own ? "" : undefined}>
      <div className="min-w-0 flex-1">{children}</div>
      <NoticeClose of={of} onClose={onClose} />
    </div>
  );
}

function Watched() {
  const watchers = useVideoWatchers();
  const closed = useClosed("watch");
  const none = watchers.length === 0;
  // The watching ended: the next one is said again.
  useEffect(() => {
    if (none) forgetNotice("watch");
  }, [none]);
  if (none || watchClosed(closed, watchers)) return null;
  return (
    <Closable of="watch notice" onClose={() => closeNotice("watch", watchShown(watchers))}>
      <WatchNotice driving={watchers.some(w => w.driving)} stop={stopWatchers} />
    </Closable>
  );
}

function SignIn() {
  const provider = useSignInTarget();
  const closed = useClosed("signIn");
  const { snapshot, loaded } = useAccounts(registry.primary().environmentId);
  const signedIn = loaded && PICKED_PROVIDERS.some(p => snapshot.providers[p].profiles.length > 0);
  // Signed in: a later sign-out is a new notice. Never on a snapshot not yet read, which would bring it back at each launch.
  useEffect(() => {
    if (signedIn) forgetNotice("signIn");
  }, [signedIn]);
  if (!provider || closed === provider) return null;
  return (
    <Closable of="sign-in notice" onClose={() => closeNotice("signIn", provider)}>
      <SignInRow provider={provider} />
    </Closable>
  );
}

function Update({ ports }: { ports: FramePorts }) {
  const state = useUpdateRowState();
  const version = useUpdateSnapshot().availableVersion;
  const closed = useClosed("update");
  if (!state || state.kind === "check") return null;
  const row = <UpdateRow state={state} onOpenWhatsNew={ports.rail?.onOpenWhatsNew} />;
  // Updated to 1.0.N has the shell's own dismissal: the close is that one.
  if (state.kind === "updated") return <Closable of="update notice" onClose={shell.dismissUpdate} own>{row}</Closable>;
  const shown = updateShown(state, version);
  // Checking… answers his own press and leaves in seconds: nothing to close.
  if (shown === null) return row;
  if (closed === shown) return null;
  return <Closable of="update notice" onClose={() => closeNotice("update", shown)}>{row}</Closable>;
}

/** The limit lines he has not closed, each with its close. */
function Limits() {
  const closed = useAllClosed();
  const shows = useCallback((line: LimitLine) => !limitClosed(closed[`limit:${line.key}`], line), [closed]);
  const end = useCallback(
    (line: LimitLine) => <NoticeClose of={line.title} onClose={() => closeNotice(`limit:${line.key}`, limitShown(line))} />,
    [],
  );
  return ACCOUNT_PROVIDERS.map(provider => (
    <LimitNotice key={provider} provider={provider}><LimitStrip provider={provider} shows={shows} end={end} /></LimitNotice>
  ));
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
  const stopped = useSessionMetasWhere(limitHeld).length > 0;
  return (
    <NoticeBar>
      <Watched />
      <SignIn />
      <Update ports={ports} />
      {stopped && <Limits />}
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
    <div className="one-notices max-h-[30vh] overflow-x-hidden overflow-y-auto overscroll-contain px-1 border-b border-border [&:not(:has(button))]:hidden max-[760px]:[&_button]:min-h-11">
      {children}
    </div>
  );
}
