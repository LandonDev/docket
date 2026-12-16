import { z } from "zod";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import type { CatalogHost, LifeosProject } from "./types";

const list = z
  .array(
    z.object({
      _id: z.string().min(1).max(200),
      name: z.string(),
      sector: z.string().optional(),
    }),
  )
  .max(10000);

type Feed = { dispose?: () => void; ownerId?: string; rows: z.infer<typeof list> };
const scope = (w: WorkspaceMeta): string => JSON.stringify([w.environmentId, w.sector]);

/** Reuse the job's sector session. Never use the all-sectors Work Chats
 * client or the column cache keyed by a bare workspace ID. */
export function lifeosFeeds(changed: () => void): {
  read(hosts: readonly CatalogHost[], workspaces: readonly WorkspaceMeta[]): LifeosProject[];
  dispose(): void;
} {
  const feeds = new Map<string, Feed>();
  function watch(environmentId: string, sector: string, key: string): void {
    const feed: Feed = { rows: [] };
    feeds.set(key, feed);
    void import("../../../work/shell/lifeos")
      .then(({ observeSectorProjects }) => {
        if (feeds.get(key) !== feed) return;
        feed.dispose = observeSectorProjects(environmentId, sector, (ownerId, value) => {
          if (feeds.get(key) !== feed) return;
          const result = list.safeParse(value);
          feed.ownerId = ownerId ?? undefined;
          feed.rows = result.success ? result.data.filter((row) => row.sector === undefined || row.sector === sector) : [];
          changed();
        });
      })
      .catch(() => {
        /* Native mirrors remain usable when Work is unavailable. */
      });
  }
  return {
    read(hosts: readonly CatalogHost[], workspaces: readonly WorkspaceMeta[]): LifeosProject[] {
      const byEnv = new Map(hosts.map((h) => [h.environmentId, h]));
      const active = new Set<string>();
      const projects: LifeosProject[] = [];
      for (const w of workspaces) {
        const host = byEnv.get(w.environmentId);
        if (!host?.workEnabled || host.denied || host.provisional || w.kind !== "work" || !w.sector) continue;
        const key = scope(w);
        active.add(key);
        if (!feeds.has(key)) watch(w.environmentId, w.sector, key);
        const feed = feeds.get(key);
        if (!feed?.ownerId) continue;
        for (const row of feed.rows) {
          projects.push({ host: host.host, workspaceId: w.id, ownerId: feed.ownerId, sector: w.sector, id: row._id, name: row.name });
        }
      }
      for (const [key, feed] of feeds) {
        if (active.has(key)) continue;
        feeds.delete(key);
        feed.dispose?.();
      }
      return projects;
    },
    dispose() {
      for (const feed of feeds.values()) feed.dispose?.();
      feeds.clear();
    },
  };
}
