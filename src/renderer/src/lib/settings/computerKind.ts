import { kindWords, type HostKind } from "@shared/computerKind";
import { useEnvironmentStatuses } from "../connection";
import type { EnvironmentStatus } from "../connection/types";

/** A computer's kind in words, as the box's host list says it (any link's hello `kinds`), or null when no link says one
 *  (docs/agents/several-computers.md "Kinds of computer"). Only the giver sets a kind; this reads it. */
export function kindLine(statuses: ReadonlyMap<string, EnvironmentStatus>, environmentId: string): string | null {
  for (const status of statuses.values()) {
    const said = status.lastHello?.kinds?.[environmentId];
    if (said) return kindWords(said.kind, said.managed);
  }
  return null;
}

/** A computer's kind as the box's host list says it, or undefined when no link says one. */
export function kindOf(statuses: ReadonlyMap<string, EnvironmentStatus>, environmentId: string): HostKind | undefined {
  for (const status of statuses.values()) {
    const said = status.lastHello?.kinds?.[environmentId];
    if (said) return said.kind;
  }
  return undefined;
}

export function useKindLine(environmentId: string): string | null {
  return kindLine(useEnvironmentStatuses(), environmentId);
}

/** The kind itself, as the box's host list says it, or null: the giver offers a full key's computer the swap. */
export function hostKindOf(statuses: ReadonlyMap<string, EnvironmentStatus>, environmentId: string): HostKind | null {
  for (const status of statuses.values()) {
    const said = status.lastHello?.kinds?.[environmentId];
    if (said) return said.kind;
  }
  return null;
}

export function useHostKind(environmentId: string): HostKind | null {
  return hostKindOf(useEnvironmentStatuses(), environmentId);
}
