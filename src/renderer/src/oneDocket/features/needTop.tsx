import { useLayoutEffect, useState } from "react";
import { StatusMark } from "../../components/ui/status";
import type { Session } from "../../lib/session";
import { useSessionIfLoaded } from "../../lib/threads/agents";
import { needTop } from "../../lib/threads/needLinePort";
import { heldDetail } from "../../surfaces/threads/WorkingStrip";
import { HeldNeedSheet, stripStatusOf, useThreadNeed } from "../../surfaces/threads/threadNeed";

/**
 * The open thread's own need, said first at the top of its pane, above the bars that name other threads
 * (chrome/ThreadBanners.tsx; docs/agents/one-docket.md "A thread's need at the top"). Its words, its one act and
 * its Clear are the composer line's (`useThreadNeed`), and while this holds the thread that line says none of it
 * (`needTop`): a need is said once. A stop's Resume stays with the composer; here it is the words and Clear.
 */
export function NeedTop({ sessionId, onOpen }: { sessionId: string; onOpen: (sessionId: string) => void }) {
  const session = useSessionIfLoaded(sessionId);
  return session ? <Rows session={session} onOpen={onOpen} /> : null;
}

const ROW = "flex h-8 min-w-0 items-center gap-1 border-b border-border px-3 text-xs";

/** The pane on screen that draws this thread: a Show from the top finds its card there. */
function paneOf(sessionId: string): HTMLElement | null {
  const panes = document.querySelectorAll<HTMLElement>(`[data-session-drop="${CSS.escape(sessionId)}"]`);
  return [...panes].find((pane) => pane.checkVisibility?.() ?? true) ?? null;
}

function Rows({ session, onOpen }: { session: Session; onOpen: (sessionId: string) => void }) {
  const { id } = session;
  useLayoutEffect(() => needTop.hold(id), [id]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const { shown } = stripStatusOf(session);
  const need = useThreadNeed({
    session,
    state: shown.state,
    detail: shown.detail,
    on: true,
    bare: !session.blocks?.length,
    axis: "",
    onOpenSession: onOpen,
    onOpenSends: setOpenKey,
    at: (from) => paneOf(id) ?? from,
  });
  const stopped = need.own === "stopped";
  const other = need.signIn || need.own === "asks" || need.own === "failed" || !!need.ask || need.sends;
  if (!stopped && !other) return null;
  return (
    <>
      {stopped ? (
        <div data-need-top="stopped" className={ROW}>
          <StatusMark state="stopped" detail={heldDetail(shown, Math.max(0, session.frozenActiveElapsed ?? 0))} className="min-w-0" />
          <span className="ml-auto flex shrink-0 items-center">{need.clearOf(need.mine)}</span>
        </div>
      ) : null}
      {other ? (
        // Empty while the line's part loads, or where a Work thread's head rows say its sends: no row then.
        <div data-need-top="" className={`${ROW} empty:hidden`}>
          {need.line(false, [])}
        </div>
      ) : null}
      {need.sends ? <HeldNeedSheet sessionId={id} openKey={openKey} onClose={() => setOpenKey(null)} /> : null}
    </>
  );
}
