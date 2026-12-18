import { useStore } from "zustand";
import type { HostMark } from "@shared/hostOrder";
import { useEnvironmentStatus } from "./connection/status";
import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import { hostFactsStore, hisMarks } from "./hostFacts";
import { PROJECT_MASCOTS } from "./projectMascots";
import { TAB_GROUP_COLORS } from "./tabGroups";

/**
 * A computer's mark where a thread shows the computer it runs on (docs/agents/several-computers.md "Marks"): his
 * colour and symbol for it, kept with his order of computers on the box (`hosts.set`, shared/hostOrder.ts), else the
 * default. The colour is one of the group palette's, the one Customize offers a workspace; the symbol a mascot's
 * name, or none for the icon of the computer's platform. The default colour is hashed from the computer's own
 * environment id over the palette's colours (never its grey), so three Macs differ before he picks; the default
 * symbol is the platform's icon.
 */
export type HostMarkLook = {
  /** The colour drawn; null while the computer's own id is not known yet (this window's own, before its hello). */
  color: string | null;
  /** The palette colour, or null for a custom one. */
  colorIndex: number | null;
  customColor: string | null;
  /** A mascot's name; null: the platform's icon. */
  symbol: string | null;
};

/** The palette colour a computer takes until he picks one: never the first, the grey. */
export function defaultColorIndex(environmentId: string): number {
  let hash = 0;
  for (let i = 0; i < environmentId.length; i++) hash = (hash * 31 + environmentId.charCodeAt(i)) >>> 0;
  return (hash % (TAB_GROUP_COLORS.length - 1)) + 1;
}

/** A computer's mark resolved: his parts where set, the default for the rest. `environmentId` is its own id, or null
 *  while that is not known (then no colour, the platform's icon). */
export function hostMarkLook(environmentId: string | null, mark: HostMark | undefined): HostMarkLook {
  const symbol = mark?.symbol && PROJECT_MASCOTS.some((m) => m.name === mark.symbol) ? mark.symbol : null;
  const picked = mark?.color;
  if (typeof picked === "string") return { color: picked, colorIndex: null, customColor: picked, symbol };
  if (typeof picked === "number" && picked < TAB_GROUP_COLORS.length) {
    return { color: TAB_GROUP_COLORS[picked], colorIndex: picked, customColor: null, symbol };
  }
  if (!environmentId) return { color: null, colorIndex: null, customColor: null, symbol };
  const index = defaultColorIndex(environmentId);
  return { color: TAB_GROUP_COLORS[index], colorIndex: index, customColor: null, symbol };
}

const isOwnId = (id: string): boolean => id !== LOCAL_ENVIRONMENT_ID && id !== "web";

/** A computer's own environment id, for a window's link id: the link's hello says it ("local" is this computer's). */
export function useOwnEnvironmentId(linkId: string | null | undefined): string | null {
  const hello = useEnvironmentStatus(linkId ?? LOCAL_ENVIRONMENT_ID).lastHello?.environmentId;
  const fed = useStore(hostFactsStore, (s) => (linkId ? s.ids[linkId] : undefined));
  if (!linkId) return null;
  return fed ?? hello ?? (isOwnId(linkId) ? linkId : null);
}

/** The mark of the computer a link or environment id names, as every computer shows it. */
export function useHostMark(linkId: string | null | undefined): HostMarkLook {
  const id = useOwnEnvironmentId(linkId);
  const mark = useStore(hostFactsStore, (s) => (id ? hisMarks(s.marks)[id] : undefined));
  return hostMarkLook(id, mark);
}

/** The marks as the window holds them, by own environment id (the picker reads the set it writes back). */
export function useHisMarks(): Readonly<Record<string, HostMark>> {
  return useStore(hostFactsStore, (s) => hisMarks(s.marks));
}
