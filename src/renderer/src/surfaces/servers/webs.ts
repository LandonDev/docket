import { useState } from "react";
import type { ServersState, ServerWeb } from "@shared/contract-servers";
import { seatOf, webAddress } from "@shared/servers/web";
import { loadToast } from "../../components/ui/toaster";
import { browserPanePort } from "../../lib/browserPanePort";
import { COPIED_MS, copyText } from "../../lib/clipboard";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../lib/connection/registry";
import { openUrl } from "../../lib/devPorts";
import type { ServersPartProps } from "./parts";
import { codeOf, lineOf } from "./said";

/** His open of a web app or a port on a server, the same from its settings, its menu, the list of ports and a thread (docs/agents/servers.md "12. Web apps through a server"). */
export interface WebAsk {
  serverId: string;
  port: number;
  host?: string;
  name?: string | null;
}
type At = Pick<ServersPartProps, "state" | "call">;

/** Those he opened on a server. One a thread opened for its own checks is that thread's. */
export const hisWebs = (state: Pick<ServersState, "web">, serverId: string): ServerWeb[] => state.web.filter((w) => w.serverId === serverId && w.openedBy.who !== "agent");

export const own = (host?: string): boolean => !host || host === "127.0.0.1" || host === "::1" || host === "localhost";
/** "Port 3000", or "10.0.0.5:9200" for a machine the server reaches. */
export const portWords = ({ host, port }: { host?: string; port: number }): string => (own(host) ? `Port ${port}` : `${host!.includes(":") ? `[${host}]` : host}:${port}`);
export const webName = (w: Pick<ServerWeb, "name" | "host" | "port">): string => w.name ?? portWords(w);
/** Its name with its port, where two may be called the same: a program is named by what it is, and a server runs several. */
export const fullName = (w: Pick<ServerWeb, "name" | "host" | "port">): string => (w.name && w.name !== portWords(w) ? `${w.name}, ${portWords(w)}` : portWords(w));

/** The computer he sits at, by the id its host has; null in a browser, which has none. */
const here = (): string | null => registry.statusOf(LOCAL_ENVIRONMENT_ID).lastHello?.environmentId ?? null;
/** Where one answers on this computer; null while it does not. */
export const seatHere = (w: ServerWeb): ServerWeb["at"][number] | null => seatOf(w, here());
/** What he gives another program: a page's own address, or a database's. */
export const addressHere = (w: ServerWeb, port: number, servers: ServersState["servers"]): string => (w.scheme === null ? `127.0.0.1:${port}` : webAddress(w, port, servers));

/**
 * Opens it on the computer he sits at. A page goes to Docket's browser beside `thread` (`id` in this window, `key` at
 * home) where the layout has one, else to his own; a port with no page, a database say, has its address copied.
 */
export async function openWeb({ state, call }: At, { serverId, port, host, name }: WebAsk, thread?: { id: string; key: string | null } | null): Promise<"page" | "copied"> {
  const on = here();
  if (!on) throw new Error("Open it in Docket on your Mac or PC");
  const params = { serverId, port, ...(host ? { host } : {}), ...(name ? { name } : {}), on };
  let beside = thread?.key && browserPanePort.openPort ? thread : null;
  const web = await call("servers.web.open", beside ? { ...params, sessionId: beside.key! } : params).catch((err: unknown) => {
    // Off for that thread: it is still his to see, in his own browser
    if (!beside || codeOf(err) !== "refused") throw err;
    beside = null;
    return call("servers.web.open", params);
  });
  const seat = seatOf(web, on);
  if (!seat?.port) throw new Error(seat?.error ?? "This computer did not get a port for it");
  if (web.scheme === null) {
    await copyText(addressHere(web, seat.port, state.servers));
    return "copied";
  }
  if (!beside || !browserPanePort.openPort?.(beside.id, seat.port)) openUrl(webAddress(web, seat.port, state.servers));
  return "page";
}

/** The same from a menu, which is gone by the time it opens: a toast stands in for its row. */
export async function openWebFromMenu(at: At, web: ServerWeb): Promise<void> {
  const toast = await loadToast();
  const waiting = toast.loading(`Opening ${webName(web)}`);
  try {
    if ((await openWeb(at, web)) === "copied") toast.success("Address copied");
  } catch (err) {
    toast.error(`Couldn't open ${webName(web)}`, { description: lineOf(err) });
  } finally {
    toast.dismiss(waiting);
  }
}

/** The row being opened, what came of it, and the press. */
export function useWebOpen(at: At, thread?: Parameters<typeof openWeb>[2]) {
  const [now, setNow] = useState<{ key: string; is: "opening" | "copied" | "failed"; line?: string } | null>(null);
  // `then`, since the React Compiler refuses a branch inside a try
  const open = (key: string, ask: WebAsk): Promise<"page" | "copied" | null> => {
    setNow({ key, is: "opening" });
    return openWeb(at, ask, thread).then(
      (did) => {
        setNow(did === "copied" ? { key, is: "copied" } : null);
        if (did === "copied") setTimeout(() => setNow((was) => (was?.key === key && was.is === "copied" ? null : was)), COPIED_MS);
        return did;
      },
      (err: unknown) => {
        setNow({ key, is: "failed", line: lineOf(err) });
        return null;
      },
    );
  };
  return {
    open,
    is: (key: string) => (now?.key === key ? now.is : null),
    error: (key: string): string | null => (now?.key === key ? (now.line ?? null) : null),
    busy: now?.is === "opening",
  };
}
