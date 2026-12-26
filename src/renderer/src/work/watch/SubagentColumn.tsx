import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { modKey } from "../../lib/keys";
import type { OpenFileFn } from "../../lib/search";
import type { Session } from "../../lib/session";
import type { ShownSubagent } from "../../lib/subagentPort";
import { useMetaById, useSessionById } from "../../lib/threads/agents";
import { sessionStore } from "../../lib/tcserver/store";
import { useEnvironmentBlock } from "../../chrome/ConnectionLine";
import { LoadLine } from "../../surfaces/SessionPane";
import { SurfaceSkeleton } from "../../surfaces/SurfaceSkeleton";
import { useSessionActions, useThreadChat, type SessionActions } from "../../surfaces/threadChat";
import { ThreadView } from "../../surfaces/threads/ThreadView";
import { ViewBackContext } from "../../surfaces/threads/viewBack";
import { WatchBack } from "./WatchControls";

/**
 * A Work subagent in its thread's chat place (docs/agents/work-subagent-file.md "The view"): a 32px head, level with
 * the kind's bar beside it (Back, then the title at 13px medium), over the subagent's own view and composer, as a
 * master's `ChildPane` draws a child: the head at once, the transcript's bones until its rows come, the pane's one
 * load line with Retry. The thread stays mounted under it (ThreadView), its right panel the thread's. Escape from the
 * transcript or an empty composer goes back, and ⌘↩ outside the composer; inside the file Escape stays the kind's.
 * Under `NARROW_FOLD` the head's Back steps aside for the one leading the tab row. Keyed by host and child.
 */
export function SubagentColumn({
  child,
  onBack,
  onOpenFile,
  onOpenDiff,
  onOpenSession,
}: {
  child: ShownSubagent;
  onBack: (byKey: boolean) => void;
  onOpenFile: OpenFileFn;
  onOpenDiff: (path?: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const { id, environmentId, byKey } = child;
  const meta = useMetaById(id);
  const session = useSessionById(id, { opened: true });
  const actions = useSessionActions();
  const rootRef = useRef<HTMLDivElement>(null);
  const answered = session?.loaded === true || session?.load?.phase === "loaded";
  const loading = !meta || !session || (session.blocks.length === 0 && !answered);
  const block = useEnvironmentBlock(environmentId);
  // A board-type subagent's own header takes Back (viewBack.tsx), and this head steps aside.
  const [claimed, setClaimed] = useState(false);
  const back = useMemo(() => ({ onBack: () => onBack(false), claim: setClaimed }), [onBack]);

  // Opened by a press, the column holds the focus, so Escape goes back; by a key, the composer takes it once it mounts.
  useEffect(() => {
    if (!byKey || loading) rootRef.current?.focus({ preventScroll: true });
  }, [id, byKey, loading]);

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    const composer = target.closest?.("[data-composer-box]");
    const escape = e.key === "Escape" && !target.closest?.("[data-board]") && (!composer || !composer.querySelector("[data-composer-input]")?.textContent?.trim());
    if (!escape && !(e.key === "Enter" && modKey(e) && !composer)) return;
    e.preventDefault();
    e.stopPropagation();
    onBack(true);
  };

  // A thread of the same id on another host is not this one.
  if (meta && meta.environmentId !== environmentId) return null;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKey}
      data-watch-column={id}
      data-child-host={environmentId}
      className={`flex min-h-0 min-w-0 flex-1 flex-col outline-none ${byKey ? "" : "z-fade-in"}`}
    >
      {claimed ? null : <WatchHead title={meta?.title || "Untitled"} onBack={onBack} />}
      {loading ? (
        <div className="flex min-h-0 flex-1 flex-col" data-transcript-loading={session?.load?.phase ?? "loading"}>
          {session?.load ? <LoadLine name={block.name} load={session.load} onRetry={() => sessionStore.retryLoad(id)} /> : null}
          <div className="min-h-0 flex-1">
            <SurfaceSkeleton kind="transcript" label="Loading thread" />
          </div>
        </div>
      ) : (
        <ViewBackContext.Provider value={back}>
          <ChildThread session={session} actions={actions} focusComposer={byKey} rootRef={rootRef} onOpenFile={onOpenFile} onOpenDiff={onOpenDiff} onOpenSession={onOpenSession} />
        </ViewBackContext.Provider>
      )}
    </div>
  );
}

/** The column's head, 32px, level with the kind's bar: Back (yielding to the tab row's under `NARROW_FOLD`), then the title at 13px medium. */
export function WatchHead({ title, onBack }: { title: string; onBack: (byKey: boolean) => void }) {
  return (
    <div data-watch-head className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border bg-background pr-3 pl-1.5">
      <WatchBack onBack={onBack} className="@max-[680px]/split:hidden" />
      <span data-watch-title className="min-w-0 truncate text-[13px] font-medium text-foreground">
        {title}
      </span>
    </div>
  );
}

/** The subagent's own view over the chat a tab would build for it: its own canvas stays the thread's (`seat={false}`). */
function ChildThread({
  session,
  actions,
  focusComposer,
  rootRef,
  onOpenFile,
  onOpenDiff,
  onOpenSession,
}: {
  session: Session;
  actions: SessionActions;
  focusComposer: boolean;
  rootRef: React.RefObject<HTMLDivElement | null>;
  onOpenFile: OpenFileFn;
  onOpenDiff: (path?: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const chat = useThreadChat({
    session,
    actions,
    visible: true,
    // The thread's own composer is out of sight while the subagent shows: this one owns the model picker's shortcuts.
    focused: true,
    composerFocused: focusComposer,
    rootRef,
    onFocusPane: NOOP,
    onOpenFile,
    onOpenDiff,
    onOpenSession,
  });
  return (
    <ThreadView
      session={session}
      renderChat={chat.renderChat}
      renderSlots={chat.renderSlots}
      composing={chat.newPassArmed}
      onArmNewPass={chat.armNewPass}
      onOpenFile={onOpenFile}
      onOpenDiff={onOpenDiff}
      onOpenSession={onOpenSession}
      bare
      seat={false}
    />
  );
}

const NOOP = () => {};
