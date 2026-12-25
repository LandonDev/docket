import type { ReactNode } from "react";
import type { ServersAnswer, ServersMethod, ServersParams, ServersState } from "@shared/contract-servers";
import { defineChunk, type Chunk } from "../../lib/lazyChunk";

/**
 * The bodies the Servers page is made of (docs/agents/servers.md "6. Servers page"), each a file of the thread that
 * builds it, so several are built at once and none edits the page. The page decides where each stands (`Seat.tsx`): this
 * list says nothing of tabs, order or words. A body draws from its props alone, so a preview and a test give it the fake
 * service's state (shared/servers/fake.ts) and need no host. What it opens on the page it asks of `page` (tabs.ts).
 */
export interface ServersPartProps {
  /** the host that is home: the box, or this computer with no box */
  env: string;
  state: ServersState;
  /** Rejects with the host's line: `serversErrorOf` reads its code and words. */
  call<M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>>;
  /** the server he is on, for a body about one; null for all of them */
  serverId: string | null;
  /** goes to a server's terminal; null closes what the body stands in */
  onServer(serverId: string | null): void;
  /** the tab this body stands in: the files screen keeps its folders and an unsaved file by it. Absent: one a server */
  seat?: string;
  /** the folder the files screen starts in ("Files here" of a terminal: its row's `folder`); absent, where it last was, else the server's `startIn` */
  folder?: string | null;
  /** "Open a terminal here": the page opens a tab with a terminal in that folder. Absent: the files screen offers none */
  onTerminal?(serverId: string, folder: string): void;
  /** the thread the body stands beside, by its id in this window and at home: a web app's page opens beside it */
  thread?: { id: string; key: string | null };
}
export interface ServersPartModule {
  Body(props: ServersPartProps): ReactNode;
}

/** A stub draws nothing, so the page shows no door to it: its thread takes the word out as it lands. */
const stubs = new Set<string>();
const part = (name: string, load: () => Promise<ServersPartModule>, stub?: "stub"): Chunk<ServersPartModule> => {
  const chunk = defineChunk(`servers-${name}`, load);
  if (stub) stubs.add(chunk.name);
  return chunk;
};
export const SERVERS_PARTS = {
  /** every key, in a tab of the page; those on `serverId`, in its settings */
  keys: part("keys", () => import("./parts/Keys")),
  /** what agents may do on `serverId`, in its settings */
  access: part("access", () => import("./parts/Access")),
  /** the servers `serverId` can sign in to and those it lets in, in its settings */
  pairs: part("pairs", () => import("./parts/Pairs")),
  /** who did what where, on `serverId` or on all, in a tab */
  record: part("record", () => import("./parts/Record")),
  /** what agents ask for now, over whatever is open; nothing while nothing waits */
  waits: part("waits", () => import("./parts/Waits")),

  /** the files of `serverId`, in a tab, the copies under them */
  files: part("files", () => import("./parts/Files")),
  /** the copies, on their way and done; nothing while there are none */
  transfers: part("transfers", () => import("./parts/Transfers")),

  /** the web apps of `serverId`, in its settings */
  web: part("web", () => import("./parts/Web")),
  /** what listens on `serverId`, to open: a dialog's body */
  webPorts: part("web-ports", () => import("./parts/WebPorts")),

  /** what a computer's own ssh config names, opened from Add */
  importing: part("import", () => import("./parts/Import"), "stub"),
} as const;
export type ServersPartId = keyof typeof SERVERS_PARTS;
export const isBuilt = (id: ServersPartId): boolean => !stubs.has(SERVERS_PARTS[id].name);
