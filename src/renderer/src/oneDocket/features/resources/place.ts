import type { TabKey } from "../../navigation/routes";
import type { FramePorts } from "../../ports";

/**
 * Where the Resources page stands (docs/agents/resources.md "Where it opens"): a tab's, over the pane until he goes
 * elsewhere. It belongs to the route it was opened on, as a repo page does
 * (doors/useRepoPage.tsx): any move of the route takes it away. A master's Resources is its page's third face.
 */
export type ResourcesPlace = { tab: TabKey; owner: string };

let place: ResourcesPlace | null = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());

export const subscribePlace = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));
export const placeNow = (): ResourcesPlace | null => place;

/** Show a tab's Resources over the route in front. */
export function openResources(ports: Pick<FramePorts, "getRoute">, tab: TabKey): void {
  place = { tab, owner: JSON.stringify(ports.getRoute()) };
  emit();
}

export function closeResources(): void {
  if (!place) return;
  place = null;
  emit();
}

/**
 * The frame's ports, for a master's face, which the master page draws with no ports of its own. The Resources
 * slot holds them while One Docket's frame is up.
 */
let held: FramePorts | null = null;
const holders = new Set<() => void>();
export const holdPorts = (ports: FramePorts | null): void => {
  if (held === ports) return;
  held = ports;
  holders.forEach((f) => f());
};
export const heldPorts = (): FramePorts | null => held;
/** For `useSyncExternalStore`: a face drawn before the slot held them, or while it is away, redraws when they come. */
export const subscribeHeld = (f: () => void): (() => void) => (holders.add(f), () => void holders.delete(f));
