import { AWAY_HISTORY_FEATURE, AwayHistoryPage, type AwayCursor, type AwayHistoryRow } from "@shared/contract-awayHistory";
import { registry, WEB_ENVIRONMENT_ID } from "../../../lib/connection/registry";
import type { EnvLink } from "../../../lib/connection/link";
import { hostIdOfLink } from "../../../work/shell/actions";

type State = "loading" | "online" | "offline" | "unsupported" | "denied" | "failed";
type Source = { host: string; environmentId: string; name: string };
export type RecordRow = AwayHistoryRow & Source & { key: string };
export type History = { rows: RecordRow[]; hosts: (Source & { state: State })[] };

function follow(link: EnvLink, publish: () => void) {
  const environmentId = link.environmentId;
  let source: Source = {
    environmentId,
    host: "",
    name: registry.environments().find((e) => e.id === environmentId)?.name || environmentId,
  };
  let state: State = "offline";
  let rows: RecordRow[] = [];
  let generation = 0;
  let disposed = false;
  let reading = false;
  let dirty = false;

  function clear(next: State) {
    generation++;
    reading = dirty = false;
    state = next;
    rows = [];
    publish();
  }

  async function load(update = false) {
    if (disposed) return;
    const hello = link.transport?.hello;
    if (registry.statusOf(environmentId).transport === "unauthorized") return clear("denied");
    if (!link.connected || !hello) return clear("offline");
    const host = hello.environmentId;
    if (!host || host === "local" || host === "web" || (environmentId !== WEB_ENVIRONMENT_ID && hostIdOfLink(environmentId, host) !== host))
      return clear("denied");
    source = { environmentId, host, name: hello.name || source.name };
    if (!hello.features?.includes(AWAY_HISTORY_FEATURE)) return clear("unsupported");
    reading = true;
    if (!update) {
      state = "loading";
      publish();
    }
    const mine = ++generation;
    const found = new Map<string, RecordRow>();
    let before: AwayCursor | undefined;
    try {
      do {
        const result = await link.request(AWAY_HISTORY_FEATURE, before ? { before } : {}, { retry: false, timeoutMs: 60000 });
        if (mine !== generation) return;
        const page = AwayHistoryPage.parse(result);
        if (page.host !== host) return clear("denied");
        const size = found.size;
        for (const row of page.rows) {
          const key = JSON.stringify([host, row.sessionId, row.seq]);
          found.set(key, { ...row, ...source, key });
        }
        // An Away push appends notices. Stop once the page overlaps the
        // previous head. Moves, removals and reconnects do a full read.
        if (update && rows.length && found.has(rows[0].key)) {
          for (const row of rows) if (!found.has(row.key)) found.set(row.key, row);
          break;
        }
        if (page.next && size === found.size) throw Error("History page did not advance");
        before = page.next ?? undefined;
        if (!update && !size && before) {
          rows = [...found.values()];
          publish();
        }
      } while (before);
      rows = [...found.values()];
      reading = false;
      state = "online";
      publish();
    } catch (error) {
      if (mine === generation) clear(/forbidden|unauthorized/i.test(String(error)) ? "denied" : "failed");
    }
    if (dirty && mine === generation) {
      dirty = false;
      void load(true);
    }
  }

  const off = [
    link.onOpen(() => {
      clear("loading");
      void load();
    }),
    link.onClose(() => clear("offline")),
    link.onPush((push) => {
      if (push.push === "session-removed" || push.push === "session-moved" || push.push === "resync") {
        clear("loading");
        void load();
      } else if (push.push === "away") {
        if (reading) dirty = true;
        else if (state === "online") void load(true);
      }
    }),
  ];
  void load();
  return {
    current: () => ({ ...source, state, rows }),
    revoke: () => clear("denied"),
    dispose() {
      disposed = true;
      generation++;
      for (const stop of off) stop();
    },
  };
}

// Only while the history view is open. A replaced link loses its rows and
// cannot publish a late response, even if a new client reuses its name.
export function watchHistory(show: (history: History) => void) {
  const links = new Map<string, ReturnType<typeof follow>>();
  function publish() {
    const hosts = [...links.values()].map((link) => link.current());
    const unique = new Map(hosts.flatMap((h) => h.rows.map((r) => [r.key, r] as const)));
    show({
      hosts,
      rows: [...unique.values()].sort((a, b) => b.ts - a.ts || b.seq - a.seq || a.key.localeCompare(b.key)),
    });
  }
  const stop = registry.onLink((link, event) => {
    const id = link.environmentId;
    links.get(id)?.dispose();
    links.delete(id);
    if (event === "added") links.set(id, follow(link, publish));
    publish();
  });
  const status = registry.subscribe(() => {
    for (const [id, link] of links) if (registry.statusOf(id).transport === "unauthorized") link.revoke();
  });
  publish();
  return () => {
    stop();
    status();
    for (const link of links.values()) link.dispose();
    links.clear();
  };
}
