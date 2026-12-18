import { useStore } from "zustand";
import type { HostMark } from "@shared/hostOrder";
import { useEnvironmentStatus } from "./connection/status";
import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import { hostFactsStore, hisMarks, hisOrder } from "./hostFacts";
import { PROJECT_MASCOTS } from "./projectMascots";
import { TAB_GROUP_COLORS } from "./tabGroups";

/**
 * A computer's mark where a thread shows the computer it runs on (docs/agents/several-computers.md "Marks"): his
 * colour and symbol for it, kept with his order of computers on the box (`hosts.set`, shared/hostOrder.ts), else the
 * default. The colour is one of the group palette's, the one Customize offers a workspace; the symbol a mascot's
 * name, or none for the icon of the computer's platform. The default symbol is the platform's icon; the default colour
 * is one of the palette's colours (never its grey) that no other computer the window knows holds (`defaultColors`),
 * so up to eight computers differ by colour before he picks a symbol.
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

const SLOTS = TAB_GROUP_COLORS.length - 1;

/** The palette colour a computer would take alone: hashed from its own id, never the first, the grey. */
export function hashedColorIndex(environmentId: string): number {
  let hash = 0;
  for (let i = 0; i < environmentId.length; i++) hash = (hash * 31 + environmentId.charCodeAt(i)) >>> 0;
  return (hash % SLOTS) + 1;
}

/**
 * Each known computer's default colour: its hashed one unless a computer before it in `roster` (his order, then the
 * rest by id) holds it, then the next free one, so no two of up to eight share a colour and a computer joining moves
 * only one that met it. Past eight the colours repeat.
 */
export function defaultColors(roster: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  const taken = new Set<number>();
  for (const id of roster) {
    let index = hashedColorIndex(id);
    for (let step = 0; step < SLOTS && taken.has(index); step++) index = (index % SLOTS) + 1;
    out.set(id, index);
    taken.add(index);
    if (taken.size === SLOTS) taken.clear();
  }
  return out;
}

/** His computers as this window knows them, in his order and then by id: what `defaultColors` deals over. */
export function rosterOf(s: Pick<ReturnType<typeof hostFactsStore.getState>, "orders" | "ids" | "rows">): string[] {
  const order = hisOrder(s.orders);
  const known = new Set([...Object.values(s.ids), ...Object.values(s.rows).flatMap((rows) => Object.keys(rows))]);
  const rest = [...known].filter((id) => !order.includes(id)).sort();
  return [...order.filter((id) => known.has(id)), ...rest];
}

/** A computer's default colour among those the window knows; one it does not know yet takes its hashed one. */
export function defaultColorIndex(environmentId: string, roster: readonly string[] = []): number {
  return defaultColors(roster).get(environmentId) ?? hashedColorIndex(environmentId);
}

type Dealt = { orders: unknown; ids: unknown; rows: unknown; colors: Map<string, number> };
let dealt: Dealt | null = null;

/** The window's dealt colours, dealt again only when the order or the computers it knows moved: every row's glyph
 *  asks on every push. */
function dealtColors(s: Parameters<typeof rosterOf>[0]): Map<string, number> {
  if (dealt && dealt.orders === s.orders && dealt.ids === s.ids && dealt.rows === s.rows) return dealt.colors;
  dealt = { orders: s.orders, ids: s.ids, rows: s.rows, colors: defaultColors(rosterOf(s)) };
  return dealt.colors;
}

const dealtIndex = (s: Parameters<typeof rosterOf>[0], id: string): number => dealtColors(s).get(id) ?? hashedColorIndex(id);

/** A computer's mark resolved: his parts where set, the default for the rest. `environmentId` is its own id, or null
 *  while that is not known (then no colour, the platform's icon). */
export function hostMarkLook(environmentId: string | null, mark: HostMark | undefined, fallback?: number): HostMarkLook {
  const symbol = mark?.symbol && PROJECT_MASCOTS.some((m) => m.name === mark.symbol) ? mark.symbol : null;
  const picked = mark?.color;
  if (typeof picked === "string") return { color: picked, colorIndex: null, customColor: picked, symbol };
  if (typeof picked === "number" && picked < TAB_GROUP_COLORS.length) {
    return { color: TAB_GROUP_COLORS[picked], colorIndex: picked, customColor: null, symbol };
  }
  if (!environmentId) return { color: null, colorIndex: null, customColor: null, symbol };
  const index = fallback ?? hashedColorIndex(environmentId);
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
  // A number from the selector: a push that moved nothing for this computer re-renders nothing.
  const fallback = useStore(hostFactsStore, (s) => (id ? dealtIndex(s, id) : 0));
  return hostMarkLook(id, mark, fallback || undefined);
}

/** A computer's default colour as this window deals them (the picker keeps a pick equal to it as no pick). */
export function useDefaultColorIndex(environmentId: string | null): number | null {
  return useStore(hostFactsStore, (s) => (environmentId ? dealtIndex(s, environmentId) : null));
}
