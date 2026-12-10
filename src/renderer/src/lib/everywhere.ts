import { registry, useEnvironmentStatuses, type Link } from "./connection";
import type { EnvironmentStatus } from "./connection/types";

/**
 * The computer an Everywhere page of the store reads (docs/agents/several-computers.md "A managed computer"): this
 * window's own, unless the box's host list marks this computer managed. Nothing of his is copied to a managed
 * computer, so there the box's link answers, as it holds the one copy. The box is the link whose hello names this
 * computer's kind.
 */
export function everywhereEnvironment(primaryId: string, statuses: ReadonlyMap<string, EnvironmentStatus>): string {
  for (const [id, status] of statuses) {
    if (id !== primaryId && status.lastHello?.kinds?.[primaryId]?.kind === "managed") return id;
  }
  return primaryId;
}

export function useEverywhereLink(): Link {
  const primary = registry.primary();
  const id = everywhereEnvironment(primary.environmentId, useEnvironmentStatuses());
  return id === primary.environmentId ? primary : (registry.link(id) ?? primary);
}
