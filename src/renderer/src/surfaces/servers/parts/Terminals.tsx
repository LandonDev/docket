import { memo, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { ServersState } from "@shared/contract-servers";
import { X } from "../../../chrome/icons";
import { TruncateTip, Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/cn";
import { serverTerminals } from "../../../lib/serverTerminals";
import { shortcutFor } from "../../../lib/settings";
import { SERVER_DRAG } from "../../../lib/threadServers";
import { Sash } from "../../paneChrome";
import { LentTo } from "../LentTo";
import { ServerTerminal, TerminalVerb } from "../ServerTerminal";
import { placesOf, panesOf, tabOf, type Pane, type Rect, type Side, type TerminalTab } from "../layout";
import { page, pageStore, usePage } from "../tabs";
import { castTo, isTyping } from "../typing";
import { Connecting, Trouble } from "./States";

/**
 * A tab of terminals: its panes where the layout puts them, each on its own shell, the lines between them to drag. Every
 * pane is a child of the one box, whatever column it is in, so a split or a close moves none of the others' screens.
 */

const pct = (n: number): string => `${n * 100}%`;
const boxOf = (r: Rect) => ({ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) });

/** What a pane is called: its terminal's own name, or its server's while there is none. */
export const paneName = (state: Pick<ServersState, "terminals" | "servers">, pane: Pane): string =>
  state.terminals.find((t) => t.id === pane.terminalId)?.title ?? state.servers.find((s) => s.id === pane.serverId)?.name ?? "Terminal";

const PaneBody = memo(function PaneBody({ env, state, pane, shown, focus, cast }: { env: string; state: ServersState; pane: Pane; shown: boolean; focus: boolean; cast: boolean }) {
  const trouble = usePage((s) => s.trouble[pane.id]);
  const looks = usePage((s) => (focus ? s.looks : 0));
  const server = state.servers.find((s) => s.id === pane.serverId);
  const name = paneName(state, pane);
  const close = (): void => page.closePane(pane.id);
  const again = (): void => page.again(pane.id);
  if (!server) return null;
  if (!pane.terminalId) return trouble ? <Trouble server={server} state={state} {...trouble} onAgain={again} onClose={close} /> : <Connecting name={server.name} onCancel={close} />;
  return (
    <ServerTerminal
      key={pane.terminalId}
      env={env}
      terminalId={pane.terminalId}
      shown={shown}
      focus={focus}
      looks={looks}
      label={name}
      onFocus={() => page.focus(pane.id)}
      onType={cast ? (data) => castFrom(env, pane.id, data) : undefined}
      after={
        <>
          <Button size="xs" variant="secondary" onClick={again}>
            Open again
          </Button>
          <Button size="xs" variant="ghost" onClick={() => void page.end(pane.id).catch(close)}>
            Close
          </Button>
        </>
      }
    />
  );
});

/** What he typed in one pane, to the tab's others that this window types in. */
export function castFrom(env: string, paneId: string, data: string | Uint8Array): void {
  const tab = tabOf(pageStore.getState().layout, paneId);
  if (!tab || pageStore.getState().cast !== tab.id || !isTyping(data)) return;
  castTo.typed();
  for (const p of panesOf(tab)) if (p.id !== paneId && p.terminalId) serverTerminals.of(env, p.terminalId)?.type(data);
}

export function TerminalPanes({ env, state, tab, shown, caret }: { env: string; state: ServersState; tab: TerminalTab; shown: boolean; /** the focused pane has the caret as it shows */ caret: boolean }) {
  const { panes, lines } = placesOf(tab);
  const cast = usePage((s) => s.cast === tab.id);
  const box = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ paneId: string; side: Side; rect: Rect } | null>(null);
  const several = panes.length > 1;

  const over = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes(SERVER_DRAG) || !box.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const room = box.current.getBoundingClientRect();
    const x = (event.clientX - room.left) / room.width;
    const y = (event.clientY - room.top) / room.height;
    const at = panes.find(({ rect: r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (!at) return;
    const { rect: r, pane } = at;
    // under it only from its lower third: beside is what he wants more often
    const side: Side = (y - r.y) / r.h > 2 / 3 && (x - r.x) / r.w < 2 / 3 ? "down" : "right";
    if (drop?.paneId === pane.id && drop.side === side) return;
    setDrop({ paneId: pane.id, side, rect: side === "right" ? { ...r, x: r.x + r.w / 2, w: r.w / 2 } : { ...r, y: r.y + r.h / 2, h: r.h / 2 } });
  };
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !shown && "hidden")}>
      {cast ? <CastBar env={env} tab={tab} /> : null}
      <div
        ref={box}
        className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
        onDragOver={over}
        onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setDrop(null)}
        onDrop={(event) => {
          const where = drop;
          setDrop(null);
          const id = event.dataTransfer.getData(SERVER_DRAG);
          if (!where || !id) return;
          event.preventDefault();
          page.split(where.side, id, where.paneId);
        }}
      >
        {panes.map(({ pane, rect }) => {
          const focused = pane.id === tab.focus;
          const name = paneName(state, pane);
          const row = state.terminals.find((t) => t.id === pane.terminalId);
          const agent = !!row?.sessionId;
          return (
            <section key={pane.id} aria-label={name} data-pane={pane.id} className="absolute flex min-h-0 min-w-0 flex-col" style={boxOf(rect)} onPointerDown={() => page.focus(pane.id)}>
              {several ? (
                <div className="flex h-7 shrink-0 items-center gap-1 ps-3 pe-1">
                  <TruncateTip text={name}>
                    <span className={cn("min-w-0 flex-1 truncate text-xs font-medium", focused ? "text-foreground" : "text-muted-foreground")}>{name}</span>
                  </TruncateTip>
                  {pane.terminalId ? <TerminalVerb env={env} terminalId={pane.terminalId} agent={agent} /> : null}
                  <Tip label="Close" shortcut={focused ? shortcutFor("Panes", "Close") : undefined}>
                    <Button variant="ghost" size="icon-xs" aria-label={`Close ${name}`} className="text-muted-foreground" onClick={() => page.closePane(pane.id)}>
                      <X />
                    </Button>
                  </Tip>
                </div>
              ) : null}
              {row?.state === "open" ? <LentTo state={state} lends={row.lends} /> : null}
              <PaneBody env={env} state={state} pane={pane} shown={shown} focus={shown && focused && caret} cast={cast} />
            </section>
          );
        })}
        {lines.map((line) => (
          <Sash
            key={`${line.dir}${line.column}.${line.index}`}
            sash={{ ...line, splitId: tab.id }}
            containerRef={box}
            onPreview={(to) => page.resize(tab.id, line, to)}
            onCommit={(to) => page.resize(tab.id, line, to)}
            onCancel={() => page.resize(tab.id, line, line.sizes.slice(0, line.index + 1).reduce((a, b) => a + b, 0))}
            onEqualize={() => page.resize(tab.id, line, null)}
          />
        ))}
        {drop ? <div aria-hidden className="pointer-events-none absolute z-10 bg-accent/8" style={boxOf(drop.rect)} /> : null}
      </div>
    </div>
  );
}

/** Over the panes while they all take what he types: how many do, and the way out. It ends by itself after a pause. */
function CastBar({ env, tab }: { env: string; tab: TerminalTab }): ReactNode {
  const ids = panesOf(tab).flatMap((p) => p.terminalId ?? []);
  const count = (): number => ids.filter((id) => serverTerminals.of(env, id)?.read().mine).length;
  const [taking, setTaking] = useState(count);
  const key = ids.join();
  useEffect(() => {
    const read = (): void => setTaking(count());
    read();
    const offs: (() => void)[] = [];
    const listen = (): void => {
      for (const off of offs.splice(0)) off();
      for (const id of ids) {
        const stream = serverTerminals.of(env, id);
        if (stream) offs.push(stream.subscribe(read));
      }
      read();
    };
    const off = serverTerminals.subscribe(listen);
    listen();
    return () => {
      off();
      for (const each of offs) each();
    };
  }, [env, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => castTo.watch(() => page.cast(false)), []);
  return (
    <div role="status" className="flex h-9 shrink-0 items-center gap-3 border-b border-border bg-warning/10 ps-3 pe-1.5 text-[13px] leading-5 text-foreground">
      <span className="min-w-0 flex-1 truncate">
        What you type goes to {taking === ids.length ? (taking === 2 ? "both" : `all ${ids.length}`) : `${taking} of ${ids.length}`} terminals
      </span>
      <Button size="xs" variant="secondary" onClick={() => page.cast(false)}>
        Stop
      </Button>
    </div>
  );
}
