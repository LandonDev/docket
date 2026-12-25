import { useCallback, useEffect, useRef, type ReactNode } from "react";
import type { ServersState } from "@shared/contract-servers";
import { confirmAction } from "../../chrome/confirmQueue";
import { Columns2, FolderOpen, MoreHorizontal, PictureInPicture, Server as ServerGlyph } from "../../chrome/icons";
import { RowsMenu } from "../../chrome/menuRows";
import { OverlayNav } from "../../chrome/TitleBar";
import { WindowControls } from "../../chrome/WindowControls";
import { Region } from "../../components/bones";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Spinner } from "../../components/ui/spinner";
import { chordKey } from "../../lib/keys";
import { usePageEscape } from "../../lib/pageEscape";
import { IS_MAC } from "../../lib/platform";
import { servers, useServers, type ServersKept } from "../../lib/servers";
import { serversPort } from "../../lib/serversPort";
import { mayPopOut } from "../../lib/serverWindows";
import { shortcutFor } from "../../lib/settings";
import { SERVER_DRAG, ServerList } from "./parts/List";
import { TerminalPanes } from "./parts/Terminals";
import { TerminalVerb } from "./ServerTerminal";
import { Asked } from "./Asked";
import { activeTab, focusedPane, panesOf, serverOf, shownTabs } from "./layout";
import { isBuilt, type ServersPartProps } from "./parts";
import { SAMPLE } from "./sample";
import { failed } from "./say";
import { Seat } from "./Seat";
import { Strip, pickTerminal, terminalRows } from "./Strip";
import { page, takeCommand, usePage } from "./tabs";

/**
 * The Servers page (docs/agents/servers.md "6. Servers page"): his machines in one list, and beside it whatever he has
 * opened from it, in tabs. The list, the terminals and the dialogs are this page's; the keys, the files and the rest are
 * bodies of their own threads, each in the seat it is given here. No motion on open: a key opens it many times a day.
 */
type Frame = { besideRail?: boolean; onClose: () => void; onToggleSidebar: () => void };

function Header({ besideRail, onClose, onToggleSidebar, children }: Frame & { children?: ReactNode }) {
  return (
    <div className="flex h-10 shrink-0 items-center border-b border-border select-none" data-tauri-drag-region="deep">
      {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
      {besideRail ? null : <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />}
      <h1 className="m-0 flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px] font-medium">
        <ServerGlyph aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">Servers</span>
      </h1>
      {children ? <div className="flex shrink-0 items-center pe-2">{children}</div> : null}
      {IS_MAC ? null : <WindowControls />}
    </div>
  );
}

const Tool = ({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) => (
  <Tip label={label}>
    <Button variant="ghost" size="icon-sm" aria-label={label} className="shrink-0 text-muted-foreground" onClick={onClick}>
      {children}
    </Button>
  </Tip>
);

const restart = (): Promise<unknown> => servers.call("servers.service.restart", {});

/** The one thing that stands in the way of the whole page, over it; nothing while all is well. */
function Notice({ kept }: { kept: ServersKept }) {
  const { state, linked } = kept;
  const service = state?.service;
  const open = state?.terminals.filter((t) => t.state === "open").length ?? 0;
  const update = (): void =>
    void confirmAction({
      title: "Update Servers now?",
      body: open ? `${open === 1 ? "The open terminal ends" : `The ${open} open terminals end`}, and so does any copy on its way.` : "It takes a few seconds.",
      action: "Update",
      danger: open > 0,
      run: async () => void (await restart()),
    });
  const line = !linked
    ? { words: "The computer that keeps your servers is out of reach.", act: null }
    : service?.state === "away" || service?.state === "starting"
      ? { words: service.why ?? "Servers is starting.", act: null }
      : service?.state === "old"
        ? { words: service.why ?? "Servers is running an older version.", act: update }
        : service?.updateWaits
          ? { words: "An update waits until nothing is open.", act: update }
          : null;
  if (!line) return null;
  return (
    <div role="status" className="flex min-h-9 shrink-0 items-center gap-3 border-b border-border ps-3 pe-2 text-[13px] leading-5 text-foreground">
      {line.act ? null : <Spinner aria-hidden className="size-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 text-pretty">{line.words}</span>
      {line.act ? (
        <Button size="xs" variant="secondary" onClick={line.act}>
          Update now…
        </Button>
      ) : null}
    </div>
  );
}

function Alone({ title, line, children }: { title: string; line?: string; children?: ReactNode }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {line ? <EmptyDescription>{line}</EmptyDescription> : null}
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

/** The service cannot be asked at all: it is not there, or not on this computer. */
function NoService({ state }: { state: ServersState }) {
  const { why } = state.service;
  // the host starts it itself on a Mac and a PC; on the box root sets it up once (docs/agents/servers.md)
  const elsewhere = !!why && /^Servers is kept on /.test(why);
  return (
    <Alone title={why?.replace(/\.$/, "") ?? "Servers is not set up on this computer"}>
      {elsewhere ? null : (
        <Button size="sm" variant="secondary" onClick={() => void restart().catch(failed("Couldn't start Servers"))}>
          Try again
        </Button>
      )}
    </Alone>
  );
}

export interface ServersPageProps extends Frame {
  kept: ServersKept;
  call: ServersPartProps["call"];
}

/** The page over a state it is given: the live one, or a preview's. */
export function ServersPage({ kept, call, ...frame }: ServersPageProps) {
  const { env, state } = kept;
  const layout = usePage((s) => s.layout);
  const cast = usePage((s) => s.cast);
  const field = useRef<HTMLInputElement>(null);
  const close = useRef(frame.onClose);
  useEffect(() => {
    close.current = frame.onClose;
  });
  // a dialog over the page takes its own Escape, even with the focus on nothing
  const over = usePage((s) => !!s.asked);
  usePageEscape(
    useCallback(() => close.current(), []),
    { enabled: !over, fields: "blur" },
  );
  useEffect(() => {
    const slash = (event: KeyboardEvent): void => {
      if (event.key !== "/" || chordKey(event) || (event.target as HTMLElement).closest("input, textarea, [contenteditable='true'], [role=dialog]")) return;
      event.preventDefault();
      field.current?.focus();
    };
    window.addEventListener("keydown", slash);
    return () => window.removeEventListener("keydown", slash);
  }, []);

  const tabs = shownTabs(layout);
  const tab = activeTab(layout);
  const current = serverOf(tab);
  const usable = state && state.service.state !== "absent";
  const seat = (serverId: string | null, onNull: () => void): ServersPartProps | null => (state ? { env, state, call, serverId, onServer: (id) => (id ? page.open(id) : onNull()) } : null);

  const head = (
    <Header {...frame}>
      {usable ? (
        <>
          {isBuilt("record") ? (
            <Button size="sm" variant="ghost" onClick={() => page.record(null)}>
              Record
            </Button>
          ) : null}
          {isBuilt("keys") ? (
            <Button size="sm" variant="ghost" onClick={page.keys}>
              Keys
            </Button>
          ) : null}
          {state.servers.length ? (
            <Button size="sm" variant="ghost" onClick={() => page.ask({ is: "add" })}>
              Add…
            </Button>
          ) : null}
        </>
      ) : null}
    </Header>
  );
  const place = (body: ReactNode) => (
    <div role="region" aria-label="Servers" data-servers-place className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
      {head}
      {body}
      {state ? <Asked env={env} state={state} call={call} /> : null}
    </div>
  );

  if (!state && kept.refused)
    return place(
      <Alone title="Couldn't load your servers" line={kept.refused}>
        <Button size="sm" variant="secondary" onClick={servers.again}>
          Retry
        </Button>
      </Alone>,
    );
  if (state && !usable) return place(<NoService state={state} />);
  if (state && !state.servers.length && !state.groups.length && !tabs.length)
    return place(
      <>
        <Notice kept={kept} />
        <Alone title="No servers yet" line={isBuilt("importing") ? "Add one by its address, or bring in the ones in your SSH config." : "Add one by its address."}>
          <Button size="sm" onClick={() => page.ask({ is: "add" })}>
            Add servers…
          </Button>
        </Alone>
      </>,
    );

  const pane = focusedPane(tab);
  const several = !!tab && panesOf(tab).length > 1;
  const popOut = (tabId: string): void => page.popOut({ tabId });
  return place(
    <>
      {state ? <Notice kept={kept} /> : null}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-e border-border bg-sidebar max-[52rem]:w-56">
          <Region fill loading={!state} label="Loading servers" bones={() => <ServerList state={SAMPLE} current={null} field={{ current: null }} />}>
            {state ? <ServerList state={state} current={current} field={field} /> : null}
          </Region>
        </aside>
        <section
          aria-label="Open"
          className="relative flex min-h-0 min-w-0 flex-1 flex-col"
          // with a terminal on screen its panes take the drop; anywhere else a server opens as its own press would
          onDragOver={(event) => event.dataTransfer.types.includes(SERVER_DRAG) && event.preventDefault()}
          onDrop={(event) => {
            const id = event.dataTransfer.getData(SERVER_DRAG);
            if (id && !event.defaultPrevented) page.open(id);
          }}
        >
          {state && isBuilt("waits") && state.waits.length ? <Seat id="waits" {...seat(null, () => {})!} /> : null}
          {state && tabs.length ? (
            <Strip state={state} tabs={tabs} active={tab?.id ?? null} cast={!!cast} onSplitOut={popOut}>
              {tab?.kind === "terminal" && pane ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  {!several && pane.terminalId ? <TerminalVerb env={env} terminalId={pane.terminalId} agent={!!state.terminals.find((t) => t.id === pane.terminalId)?.sessionId} /> : null}
                  {isBuilt("files") ? (
                    <Tool label={`Files on ${state.servers.find((s) => s.id === pane.serverId)?.name ?? "it"}`} onClick={() => page.files(pane.serverId)}>
                      <FolderOpen />
                    </Tool>
                  ) : null}
                  <RowsMenu
                    label="Split"
                    tip={{ label: "Split" }}
                    align="end"
                    rows={[
                      { kind: "item", id: "right", label: "Split right", shortcut: shortcutFor("Tabs", "Split right") },
                      { kind: "item", id: "down", label: "Split down", shortcut: shortcutFor("Tabs", "Split down") },
                    ]}
                    onPick={(id) => page.split(id as "right" | "down")}
                    trigger={
                      <Button variant="ghost" size="icon-sm" aria-label="Split" className="shrink-0 text-muted-foreground">
                        <Columns2 />
                      </Button>
                    }
                  />
                  {!mayPopOut() ? null : (
                    <Tool label="Open in a new window" onClick={() => page.popOut({ paneId: pane.id })}>
                      <PictureInPicture />
                    </Tool>
                  )}
                  <RowsMenu
                    label="Terminal"
                    tip={{ label: "More" }}
                    align="end"
                    rows={() => terminalRows(tab, cast === tab.id, true)}
                    onPick={(id) => pickTerminal(state, tab, id, cast === tab.id)}
                    trigger={
                      <Button variant="ghost" size="icon-sm" aria-label="More" className="shrink-0 text-muted-foreground">
                        <MoreHorizontal />
                      </Button>
                    }
                  />
                </div>
              ) : null}
            </Strip>
          ) : null}
          {/* Every tab of terminals stays mounted, so its screen is there at once. */}
          {state ? tabs.map((each) => (each.kind === "terminal" ? <TerminalPanes key={each.id} env={env} state={state} tab={each} shown={each.id === tab?.id} caret /> : null)) : null}
          {state && tab?.kind === "files" ? (
            <div key={tab.id} className="flex min-h-0 flex-1 flex-col">
              <Seat id="files" {...seat(tab.serverId, () => page.close(tab.id))!} seat={tab.id} folder={tab.folder} onTerminal={page.newTerminal} />
              {isBuilt("transfers") ? <Seat id="transfers" {...seat(tab.serverId, () => {})!} /> : null}
            </div>
          ) : null}
          {state && (tab?.kind === "keys" || tab?.kind === "record") ? <Seat key={tab.id} id={tab.kind} {...seat(tab.kind === "record" ? tab.serverId : null, () => page.close(tab.id))!} /> : null}
          {state && !tab ? <Alone title="Nothing open" line="Press a server to open its terminal." /> : null}
        </section>
      </div>
    </>,
  );
}

export function ServersPlace(frame: Frame) {
  const kept = useServers((s) => s);
  const ready = kept.state !== null;
  useEffect(() => {
    serversPort.set(takeCommand);
    return () => {
      serversPort.set(null);
      page.cast(false);
      page.ask(null);
    };
  }, []);
  // A server asked for from elsewhere in the app opens once the page has the list.
  useEffect(() => {
    if (!ready) return;
    const take = (): void => {
      const asked = serversPort.takeAsk();
      if (asked?.terminalId) page.showTerminal(asked.terminalId);
      else if (asked) page.open(asked.serverId);
    };
    take();
    return serversPort.onAsk(take);
  }, [ready]);
  return <ServersPage {...frame} kept={kept} call={servers.call} />;
}
