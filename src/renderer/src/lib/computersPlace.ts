import { hostWords, nameInLine, takesWork, type HostState } from "@shared/hostState";

/**
 * The Computers place (docs/DESIGN.md "Computers"): one home for his machines, its views chosen at the header's start.
 * Overview is every computer, its state and its load; Screens is a list of every computer he may watch and every thing
 * an agent drives, beside one stage that shows the one he picked, live; Sync is every
 * computer by kind of state (surfaces/computers/SyncView.tsx); Updates is every computer by Docket and agent app version
 * (surfaces/computers/UpdatesView.tsx).
 */
export type ComputersViewId = "overview" | "screens" | "sync" | "updates";

export const COMPUTERS_VIEWS: readonly { value: ComputersViewId; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "screens", label: "Screens" },
  { value: "sync", label: "Sync" },
  { value: "updates", label: "Updates" },
];

const VIEW_KEY = "docket.computers.view";

/** The view he last used, kept in this window's storage; Overview before he has picked one. */
export function readComputersView(): ComputersViewId {
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    return kept === "screens" || kept === "sync" || kept === "updates" ? kept : "overview";
  } catch {
    return "overview";
  }
}

export function saveComputersView(view: ComputersViewId): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // a window without storage keeps the choice for its life alone
  }
}

/** The rail row's mark: amber while a driven screen's card needs him or the box cannot take work (everything hangs on
 *  it), the still dot while a screen is driven, else none. Never a count. */
export type ComputersMark = { state: "waiting" | "working"; about: "screens" | "box" } | null;

export function computersRailMark(screens: "waiting" | "working" | null, boxDown: boolean): ComputersMark {
  if (screens === "waiting") return { state: "waiting", about: "screens" };
  if (boxDown) return { state: "waiting", about: "box" };
  if (screens === "working") return { state: "working", about: "screens" };
  return null;
}

/** Where the rail row opens: the view its mark is about, else the one he last used. */
export function railComputersView(mark: ComputersMark, last: ComputersViewId): ComputersViewId {
  if (mark?.about === "screens") return "screens";
  if (mark?.about === "box") return "overview";
  return last;
}

/** The box, among the computers a window holds: the Linux host that is not this window's own. Its state past the
 *  link's grace says whether it can take work; a locked box does not exist, so `takesWork` is the whole rule. */
export function downBox<T extends Pick<HostState, "own" | "platform" | "link">>(states: readonly T[]): T | null {
  return states.find((state) => !state.own && state.platform === "linux" && !takesWork(state.link)) ?? null;
}

/** The row's words for a screen reader: with the box down, its one state's sentence ("Computers, the box is offline"). */
export function computersRailLabel(mark: ComputersMark, box?: Pick<HostState, "name" | "own" | "platform" | "link"> | null): string {
  if (!mark) return "Computers";
  if (mark.about === "box") return box ? `Computers, ${nameInLine(hostWords(box).sentence)}` : "Computers";
  return mark.state === "waiting" ? "Computers, one needs you" : "Computers, in use";
}
