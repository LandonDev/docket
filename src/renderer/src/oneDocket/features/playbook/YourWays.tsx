import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PlaybookLine } from "@shared/playbook/page";
import { useEnvironments } from "../../../lib/connection";
import { coverFrame, frameCovered } from "../../../lib/paneCover";
import { sessionStore } from "../../../lib/tcserver/store";
import { choose } from "../../../lib/workSwitch";
import { canEscape } from "../../frame/Frame";
import type { FramePorts } from "../../ports";
import { onYourWaysDoor } from "../../../lib/yourWaysPort";
import { useWays } from "./useWays";
import { WaysFrame } from "./WaysPage";
import "./ways.css";

/** The page, open. Mounted only while open, so a closed page reads nothing. */
function WaysView({ ports, workspaceKey, close }: { ports: FramePorts; workspaceKey: string | null; close: () => void }) {
  const { identity } = ports;
  const tab = (workspaceKey && identity.tabs.find((one) => one.key === workspaceKey)) || null;
  const ways = useWays(identity, tab);
  const environments = useEnvironments();
  const home = ways.levels[0].environmentId;
  const computer = environments.find((env) => env.id === home)?.name || "this computer";
  const openMessage = (from: NonNullable<PlaybookLine["from"]>): void => {
    const environmentId = sessionStore.environmentOf(from.sessionId);
    if (!environmentId) return;
    close();
    ports.openThread({ host: identity.wireHost(environmentId), sessionId: from.sessionId }, from.seq);
  };
  return <WaysFrame ways={ways} computer={computer} close={close} onOpenMessage={openMessage} />;
}

/**
 * Pages and Settings open this page (door.ts). It covers the frame's content rows, as Away history does, so the pane
 * under it keeps its thread, drafts and scroll. Back, Escape with nothing above it, and a press in the top row close it.
 */
export function YourWays({ ports }: { ports: FramePorts }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<{ root: HTMLElement; workspaceKey: string | null } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      onYourWaysDoor((workspaceKey) => {
        const root = anchor.current?.closest<HTMLElement>(".one-window");
        if (!root) return;
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        choose();
        setShown({ root, workspaceKey });
      }),
    [],
  );
  const root = shown?.root ?? null;
  function close() {
    setShown(null);
    // Focus goes back to what opened it while that still stands, else to the Pages door, whose list or menu held the row.
    const from = opener.current?.isConnected ? opener.current : root?.querySelector<HTMLElement>(".one-pages");
    from?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    root.setAttribute("data-show-ways", "");
    const uncover = frameCovered() ? undefined : coverFrame(() => setShown(null));
    const escape = (event: KeyboardEvent) => {
      // A dialog, a menu or a select above the page takes the key first: each is drawn outside the page.
      if (!canEscape(event) || !(event.target instanceof Element && event.target.closest("[data-your-ways]"))) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) setShown(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-ways");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root]);
  return (
    <>
      <span ref={anchor} hidden />
      {shown ? createPortal(<WaysView ports={ports} workspaceKey={shown.workspaceKey} close={close} />, shown.root) : null}
    </>
  );
}
