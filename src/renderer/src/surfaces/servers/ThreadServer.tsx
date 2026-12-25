import { useState, type ReactNode } from "react";
import type { ServersMethod, ServersParams } from "@shared/contract-servers";
import { FolderOpen, Globe } from "../../chrome/icons";
import { Modal } from "../../chrome/Modal";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { loadToast } from "../../components/ui/toaster";
import { Toggle } from "../../components/ui/toggle";
import { requestAddToChat } from "../../lib/quoteDraft";
import { servers, useServers, wordsOf, type ServersKept } from "../../lib/servers";
import { keyAtHome, newTerminal, RUNS, setPlace, shownView, terminalLabel, useServerPlace, useThreadKeys, viewsOf, type ServerViews, type ThreadKeys } from "../../lib/serverBeside";
import { SelectionBar } from "../../work/canvas/SelectionBar";
import { EmptyState } from "../SurfaceSkeleton";
import { LentTo } from "./LentTo";
import { isBuilt, SERVERS_PARTS } from "./parts";
import { RunsConsole } from "./RunsConsole";
import { ServerTerminal, TerminalVerb } from "./ServerTerminal";
import { SignInCards, signInsOf } from "./SignInCard";
import { quoteOf, type TerminalSelection } from "./terminalQuote";

/**
 * One server beside a thread, whichever pane holds it (docs/agents/servers.md "9. Terminals in threads"): the commands
 * the thread ran there and each of its terminals, one shown at a time and the newest until he picks; or its files.
 * `ServerTools` are its presses, for the row that holds its tab.
 */
export function useThreadServer(rootId: string, serverId: string): { feed: ServersKept; views: ServerViews; keys: ThreadKeys; shown: string | null } {
  const feed = useServers((kept) => kept);
  const keys = useThreadKeys(rootId, feed.env);
  const place = useServerPlace(rootId, serverId);
  const views = feed.state ? viewsOf(feed.state, serverId, keys.titles) : NO_VIEWS;
  return { feed, views, keys, shown: shownView(views, place.view) };
}
const NO_VIEWS: ServerViews = { runs: [], terminals: [] };

export const sayFailed = (title: string, err: unknown): void => void loadToast().then((toast) => toast.error(title, { description: wordsOf(err) }));

const Ports = SERVERS_PARTS.webPorts.surface("Body", <Wait label="Loading the ports" />);
const Files = SERVERS_PARTS.files.surface("Body", <Wait label="Loading the files" />);

export function ServerBody({ rootId, serverId }: { rootId: string; serverId: string }) {
  const { feed, views, keys, shown } = useThreadServer(rootId, serverId);
  const { files, folder, run, caret } = useServerPlace(rootId, serverId);
  const [selection, setSelection] = useState<TerminalSelection | null>(null);
  const [opening, setOpening] = useState(false);
  const { state, env, refused } = feed;
  if (!state) return refused ? <EmptyState title="Couldn't reach your servers" line={refused} action={{ label: "Retry", onClick: servers.again }} /> : <Wait label="Loading the server" />;
  const server = state.servers.find((s) => s.id === serverId) ?? null;
  const several = views.terminals.length + (views.runs.length ? 1 : 0) > 1;
  const open = (at?: string): void => {
    setOpening(true);
    newTerminal(rootId, serverId, at)
      .catch((err: unknown) => sayFailed("Couldn't open a terminal", err))
      .finally(() => setOpening(false));
  };
  // what he opens here himself may ask him; what the thread's act brings on is asked for above its composer
  const signIn =
    (opening || files) && signInsOf(state.live, serverId).length ? (
      <div className="flex shrink-0 flex-col gap-3 border-b border-border px-4 py-3">
        <SignInCards env={env} state={state} call={servers.call} serverId={serverId} />
      </div>
    ) : null;
  if (files && server && isBuilt("files"))
    return (
      <>
        {signIn}
        <Files
          env={env}
          state={state}
          call={<M extends ServersMethod>(method: M, params: ServersParams<M>) => servers.call(method, params)}
          serverId={serverId}
          seat={`${rootId}:${serverId}`}
          folder={folder}
          onServer={(id) => id !== serverId && setPlace(rootId, serverId, { files: false })}
          onTerminal={(_, at) => open(at)}
        />
      </>
    );
  const terminal = views.terminals.find((t) => t.id === shown);
  if (!shown) {
    if (state.service.state === "starting") return <Wait label="Loading the server" />;
    if (state.service.state !== "ready") return <EmptyState title="Servers does not answer" line={state.service.why ?? undefined} action={{ label: "Retry", onClick: servers.again }} />;
    return server ? (
      <>
        {signIn}
        <EmptyState title="No terminal is open" action={{ label: "Open a terminal", onClick: () => open(), busy: opening }} />
      </>
    ) : (
      <EmptyState title="This server was removed" />
    );
  }
  const name = server?.name ?? "The server";
  return (
    <>
      {signIn}
      {several ? (
        <div role="tablist" aria-label={`On ${name}`} className="scrollbar-none flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5">
          {views.runs.length ? (
            <ViewTab selected={shown === RUNS} onPick={() => setPlace(rootId, serverId, { view: RUNS })}>
              Commands
            </ViewTab>
          ) : null}
          {views.terminals.map((t) => (
            <ViewTab key={t.id} selected={t.id === shown} onPick={() => setPlace(rootId, serverId, { view: t.id })}>
              {terminalLabel(t, keys)}
            </ViewTab>
          ))}
        </div>
      ) : null}
      {terminal?.state === "open" ? <LentTo state={state} lends={terminal.lends} /> : null}
      {terminal ? (
        <ServerTerminal
          key={terminal.id}
          env={env}
          terminalId={terminal.id}
          drive={terminal.openedBy.who === "owner"}
          focus={caret === terminal.id}
          onFocus={() => caret && setPlace(rootId, serverId, { caret: null })}
          label={`${terminalLabel(terminal, keys)} on ${name}`}
          onSelect={setSelection}
          after={
            server ? (
              <Button variant="secondary" size="xs" disabled={opening} onClick={() => open()}>
                <BusyLabel busy={opening} label="New terminal" />
              </Button>
            ) : null
          }
        />
      ) : (
        <RunsConsole runs={views.runs} server={server} goto={run} label={`Commands on ${name}`} onSelect={setSelection} />
      )}
      <SelectionBar
        selection={selection ? { rect: selection.rect, chip: { kind: "selection", ref: { at: "server", serverId }, label: name, quote: selection.text } } : null}
        onAsk={() => {
          if (selection) requestAddToChat(quoteOf(name, selection.text), "plain");
          setSelection(null);
        }}
        onDismiss={() => setSelection(null)}
      />
    </>
  );
}

function ViewTab({ selected, onPick, children }: { selected: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <Button role="tab" aria-selected={selected} variant="ghost" size="xs" onClick={onPick} className="max-w-48 shrink-0 font-normal text-muted-foreground aria-selected:bg-muted aria-selected:text-foreground">
      <span className="truncate">{children}</span>
    </Button>
  );
}

function Wait({ label }: { label: string }) {
  return (
    <div role="status" className="grid min-h-0 flex-1 place-items-center text-muted-foreground">
      <Spinner aria-label={label} />
    </div>
  );
}

/** The presses of the server on top: its ports, its files, and Take over, Hand back or Stop for what is shown. */
export function ServerTools({ rootId, serverId }: { rootId: string; serverId: string }) {
  const { feed, views, shown } = useThreadServer(rootId, serverId);
  const files = useServerPlace(rootId, serverId).files && isBuilt("files");
  const [stopping, setStopping] = useState(false);
  const [ports, setPorts] = useState(false);
  const server = feed.state?.servers.find((s) => s.id === serverId);
  if (!server || !feed.state) return null;
  const terminal = views.terminals.find((t) => t.id === shown);
  const going = shown === RUNS ? views.runs.findLast((r) => r.state === "running") : undefined;
  const stop = (runId: string): void => {
    setStopping(true);
    servers
      .call("servers.run.stop", { runId })
      .catch((err: unknown) => sayFailed("Couldn't stop it", err))
      .finally(() => setStopping(false));
  };
  return (
    <>
      <Tip label="Open a port…">
        <Button variant="ghost" size="icon-sm" aria-label="Open a port…" className="text-muted-foreground" onClick={() => setPorts(true)}>
          <Globe />
        </Button>
      </Tip>
      {ports ? (
        <Modal title={`Open a port on ${server.name}`} size="md" onClose={() => setPorts(false)}>
          <Ports env={feed.env} state={feed.state} call={servers.call} serverId={serverId} thread={{ id: rootId, key: keyAtHome(rootId) }} onServer={() => setPorts(false)} />
        </Modal>
      ) : null}
      {isBuilt("files") ? (
        <Tip label="Files">
          <Toggle size="sm" pressed={files} aria-label="Files" onPressedChange={(on) => setPlace(rootId, serverId, { files: on, folder: null })}>
            <FolderOpen />
          </Toggle>
        </Tip>
      ) : null}
      {files ? null : terminal ? (
        <TerminalVerb env={feed.env} terminalId={terminal.id} agent={terminal.sessionId !== null} />
      ) : going ? (
        <Button variant="secondary" size="xs" disabled={stopping} onClick={() => stop(going.id)}>
          <BusyLabel busy={stopping} label="Stop" />
        </Button>
      ) : null}
    </>
  );
}
