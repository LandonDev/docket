import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PictureInPicture } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { TooltipContainerProvider } from "../../components/ui/tooltip";
import { cn } from "../../lib/cn";
import { mirrorDocument } from "../../lib/mirrorDocument";
import { IS_MAC } from "../../lib/platform";
import { useServers } from "../../lib/servers";
import { serversPort } from "../../lib/serversPort";
import { SERVER_FRAME, serverWindows, useServerWindows } from "../../lib/serverWindows";
import { focusedPane, panesOf, type TerminalTab } from "./layout";
import { TerminalPanes } from "./parts/Terminals";
import { TerminalVerb } from "./ServerTerminal";
import { tabName } from "./Strip";
import { page, pageStore, takeWindowCommand, usePage } from "./tabs";

/**
 * Terminals in windows of their own (docs/agents/servers.md "6. Servers page"): each a tab of the page, its splits with
 * it, drawn by this page in an empty child window (src/main/serverWindow.ts). It wears the main window's styles and
 * theme and follows a change. The shell never moves: its stream is this window's before, during and after
 * (lib/serverTerminals.ts). Closing one leaves its shells running, as closing a tab does.
 */
const KEPT = "docket.servers.window";
const sizeKept = (): string => {
  try {
    return localStorage.getItem(KEPT) ?? "";
  } catch {
    return "";
  }
};

export function ServerWindows({ onBack }: { onBack: () => void }) {
  const ids = useServerWindows();
  const tabs = usePage((s) => s.layout.tabs);
  // a dialog asked for in one of them stands on the page
  useEffect(() => pageStore.subscribe((now, was) => void (now.asked && !was.asked && serverWindows.focused() && onBack())), [onBack]);
  useEffect(() => {
    serversPort.setWindows((cmd) => {
      if (takeWindowCommand(cmd)) return true;
      // what the app does with it shows in the app's window
      if (serverWindows.focused()) window.focus();
      return false;
    });
    return () => serversPort.setWindows(null);
  }, []);
  return ids.map((id) => {
    const tab = tabs.find((t) => t.id === id);
    return tab?.kind === "terminal" ? <OneWindow key={id} tab={tab} onBack={onBack} /> : null;
  });
}

function OneWindow({ tab, onBack }: { tab: TerminalTab; onBack: () => void }) {
  const [child, setChild] = useState<Window | null>(null);
  const { id } = tab;
  useEffect(() => {
    const w = window.open("about:blank", SERVER_FRAME + id, sizeKept());
    if (!w) return page.putBack(id);
    const unmirror = mirrorDocument(document, w.document);
    const gone = (): void => page.close(id);
    const sized = (): void => {
      try {
        localStorage.setItem(KEPT, `width=${w.innerWidth},height=${w.innerHeight}`);
      } catch {
        // the next one opens at the usual size
      }
    };
    // this page goes, by a reload or its window's close: the tab stays, and is the page's own when it is back
    const leave = (): void => {
      w.removeEventListener("pagehide", gone);
      w.close();
    };
    w.addEventListener("pagehide", gone);
    w.addEventListener("resize", sized);
    window.addEventListener("pagehide", leave);
    const unhold = serverWindows.hold(id, w);
    setChild(w);
    return () => {
      window.removeEventListener("pagehide", leave);
      w.removeEventListener("resize", sized);
      unhold();
      unmirror();
      setChild(null);
      leave();
    };
  }, [id]);
  if (!child) return null;
  return createPortal(
    <TooltipContainerProvider value={child.document.body}>
      <Body tab={tab} own={child.document} onBack={onBack} />
    </TooltipContainerProvider>,
    child.document.body,
  );
}

const rename = (doc: Document, name: string): void => {
  doc.title = name;
};

function Body({ tab, own, onBack }: { tab: TerminalTab; own: Document; onBack: () => void }) {
  const { env, state } = useServers((s) => s);
  const name = state ? tabName(state, tab) : "";
  useEffect(() => rename(own, name), [name, own]);
  if (!state) return null;
  const pane = focusedPane(tab);
  const alone = panesOf(tab).length === 1;
  return (
    <div data-servers-window={tab.id} className="flex h-screen w-screen flex-col overflow-hidden bg-background font-sans text-foreground">
      <header data-tauri-drag-region="deep" className={cn("flex h-10 shrink-0 items-center gap-1 border-b border-border pe-2 select-none", IS_MAC ? "ps-[84px]" : "ps-3")}>
        <h1 className="m-0 min-w-0 flex-1 truncate text-[13px] leading-5 font-medium">{name}</h1>
        {alone && pane?.terminalId ? <TerminalVerb env={env} terminalId={pane.terminalId} agent={!!state.terminals.find((t) => t.id === pane.terminalId)?.sessionId} /> : null}
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => {
            page.putBack(tab.id);
            onBack();
          }}
        >
          <PictureInPicture aria-hidden />
          Put back
        </Button>
      </header>
      <TerminalPanes env={env} state={state} tab={tab} shown caret />
    </div>
  );
}
