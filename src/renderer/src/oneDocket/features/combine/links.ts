import type { LinksAnswer, WorkspaceLink } from "@shared/contract-work-links";
import type { Link } from "../../../lib/connection";

export type ReadState = "loading" | "ready" | "failed" | "offline";
export type Read = { state: ReadState; rows: WorkspaceLink[] };
export type Change = {
  workWorkspaceId: string;
  code: { host: string; workspaceId: string; linkId: string | null; name: string };
  linked: boolean;
};

/** One subscription per job home, even when several jobs share it. A push
 * replaces the whole list and wins over an older read or write reply. */
export function watchHome(link: Link, host: string, publish: (read: Read) => void) {
  let revision = 0;
  let rows: WorkspaceLink[] = [];
  function accept(answer: LinksAnswer) {
    revision++;
    rows = answer.links;
    publish({ state: "ready", rows });
  }
  function read() {
    const ticket = ++revision;
    publish({ state: "loading", rows });
    void link.request<LinksAnswer>("work.links.list", {}).then(
      (answer) => { if (ticket === revision) accept(answer); },
      () => { if (ticket === revision) publish({ state: "failed", rows }); },
    );
  }
  function offline() {
    revision++;
    publish({ state: "offline", rows });
  }
  const detach = [
    link.onPush((push) => { if (push.push === "work.links") accept(push); }),
    link.onOpen(read),
    link.onClose(offline),
  ];
  if (link.connected) read();
  else offline();

  return {
    link, host, read,
    get rows() { return rows; },
    async set(change: Change) {
      const ticket = revision;
      const answer = await link.request<LinksAnswer>("work.links.set", change);
      if (ticket === revision) accept(answer);
      return { confirmed: answer.links, latest: rows };
    },
    dispose() {
      revision++;
      for (const off of detach) off();
    },
  };
}
