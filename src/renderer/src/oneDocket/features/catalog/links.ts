import { z } from "zod";
import { WorkspaceLinkSchema, type LinksAnswer } from "@shared/contract-work-links";
import type { Link } from "../../../lib/connection";
import type { CatalogHost, CatalogLink, HostState } from "./types";

const answerSchema = z.object({
  links: z.array(WorkspaceLinkSchema).max(10000),
  unreached: z
    .array(z.object({ host: z.string().min(1).max(200) }))
    .max(1000)
    .optional(),
});

export interface LinkSource {
  answer?: Pick<LinksAnswer, "links">;
  unreached: Set<string>;
  state: HostState;
  asOf: number | null;
  dispose(): void;
}

/** One read per open. An intervening push, route swap or disposal invalidates
 * the outstanding read, including a late answer to a previous connection. */
export function watchLinks(link: Link, changed: () => void): LinkSource {
  let version = 0;
  const source: LinkSource = {
    state: "offline",
    asOf: null,
    unreached: new Set(),
    dispose() {
      version++;
      for (const off of detach) off();
    },
  };
  function accept(value: unknown): void {
    const parsed = answerSchema.safeParse(value);
    if (parsed.success) {
      source.answer = { links: parsed.data.links };
      source.unreached = new Set(parsed.data.unreached?.map((u) => u.host));
      source.asOf = Date.now();
      source.state = "online";
    } else {
      source.state = "unsupported";
    }
    changed();
  }
  function read(): void {
    const current = ++version;
    source.state = "stale";
    void link.request("work.links.list", {}).then(
      (value) => {
        if (current === version) accept(value);
      },
      (error) => {
        if (current !== version) return;
        source.state = /unknown method|bad request|invalid request|not supported|forbidden/i.test(String(error)) ? "unsupported" : "stale";
        changed();
      },
    );
  }
  const detach = [
    link.onPush((push) => {
      if (push.push !== "work.links") return;
      version++;
      accept(push);
    }),
    link.onClose(() => {
      version++;
      source.state = "offline";
      changed();
    }),
    link.onOpen(() => {
      read();
      changed();
    }),
  ];
  if (link.connected) read();
  return source;
}

export function currentLinks(hosts: readonly CatalogHost[], sources: Map<string, LinkSource>): CatalogLink[] {
  // Even an empty list from the job host supersedes every cached copy, also
  // while the job host is reconnecting. A copy alone is never current proof.
  const owners = new Set(hosts.filter((h) => !h.provisional && sources.get(h.environmentId)?.answer).map((h) => h.host));
  const rows: CatalogLink[] = [];
  for (const h of hosts) {
    const source = sources.get(h.environmentId);
    if (h.provisional || h.denied || !source?.answer) continue;
    for (const link of source.answer.links) {
      const own = link.workHost === h.host;
      if (!own && (owners.has(link.workHost) || link.codeHost !== h.host)) continue;
      const state = !own || source.unreached.has(link.workHost) ? "stale" : h.state === "online" ? source.state : h.state;
      rows.push({ ...link, sourceHost: h.host, state, asOf: source.asOf });
    }
  }
  return rows;
}
