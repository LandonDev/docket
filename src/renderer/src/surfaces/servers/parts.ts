import type { ReactNode } from "react";
import type { ServersAnswer, ServersMethod, ServersParams, ServersState } from "@shared/contract-servers";
import { defineChunk, type Chunk } from "../../lib/lazyChunk";

/**
 * The bodies the Servers page is made of (docs/agents/servers.md "6. Servers page"), each a file of the thread that
 * builds it, so several are built at once and none edits the page. The page decides where each stands: this list says
 * nothing of tabs, order or words. A body draws from its props alone, so a preview and a test give it the fake
 * service's state (shared/servers/fake.ts) and need no host.
 */
export interface ServersPartProps {
  /** the host that is home: the box, or this computer with no box */
  env: string;
  state: ServersState;
  /** Rejects with the host's line: `serversErrorOf` reads its code and words. */
  call<M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>>;
  /** the server he is on, for a body about one; null for all of them */
  serverId: string | null;
  /** goes to a server, or back to the list */
  onServer(serverId: string | null): void;
  /** the tab this body stands in: the files screen keeps its folders and an unsaved file by it. Absent: one a server */
  seat?: string;
  /** the folder the files screen starts in ("Files here" of a terminal: its row's `folder`); absent, where it last was, else the server's `startIn` */
  folder?: string | null;
  /** "Open a terminal here": the page opens a tab with a terminal in that folder. Absent: the files screen offers none */
  onTerminal?(serverId: string, folder: string): void;
}
export interface ServersPartModule {
  Body(props: ServersPartProps): ReactNode;
}

const part = (name: string, load: () => Promise<ServersPartModule>): Chunk<ServersPartModule> => defineChunk(`servers-${name}`, load);
export const SERVERS_PARTS = {
  /** the list, groups, a server's own facts and edit form */
  list: part("list", () => import("./parts/List")),
  keys: part("keys", () => import("./parts/Keys")),
  access: part("access", () => import("./parts/Access")),
  pairs: part("pairs", () => import("./parts/Pairs")),
  terminals: part("terminals", () => import("./parts/Terminals")),
  files: part("files", () => import("./parts/Files")),
  transfers: part("transfers", () => import("./parts/Transfers")),
  web: part("web", () => import("./parts/Web")),
  importing: part("import", () => import("./parts/Import")),
  record: part("record", () => import("./parts/Record")),
  /** what agents ask for now, over whatever is open; nothing while nothing waits */
  waits: part("waits", () => import("./parts/Waits")),
} as const;
export type ServersPartId = keyof typeof SERVERS_PARTS;
