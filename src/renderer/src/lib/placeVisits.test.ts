import { describe, expect, it } from "vitest";
import {
  beginStep,
  canStep,
  emptyPlaceVisits,
  endStep,
  MAX_PLACE_VISITS,
  prunePlaceVisits,
  recordPlace,
  samePlace,
  viewPlace,
  type Place,
  type PlaceVisits,
} from "./placeVisits";
import type { OpenWorkView } from "./workSwitch";

const tab = (tabId: string): Place => ({ kind: "tab", tabId });
const page = (id: string): Place => ({ kind: "page", page: id });
const view = (v: string, extra: Partial<Record<"mail" | "event" | "person", string>> = {}, workspaceId = "w1"): Place => ({
  kind: "view",
  view: { workspaceId, view: v, ...extra },
});
const all = () => true;

function trail(...places: Place[]): PlaceVisits {
  return places.reduce(recordPlace, emptyPlaceVisits());
}

/** A step that lands at once. */
function step(visits: PlaceVisits, direction: "back" | "forward", alive: (place: Place) => boolean = all, token = 1) {
  const begun = beginStep(visits, direction, alive, token);
  if (!begun) return null;
  return { place: begun.place, visits: endStep(begun.visits, token, true) };
}

describe("placeVisits", () => {
  it("records one entry a committed choice and drops the forward entries on a new one", () => {
    let v = trail(view("mail", { mail: "m1" }), tab("t1"), page("today"));
    expect(v.entries).toHaveLength(3);
    expect(v.cursor).toBe(2);
    expect(recordPlace(v, page("today"))).toBe(v);
    expect(recordPlace(v, null)).toBe(v);
    v = step(v, "back")!.visits;
    v = recordPlace(v, page("review"));
    expect(v.entries).toEqual([view("mail", { mail: "m1" }), tab("t1"), page("review")]);
    expect(canStep(v, "forward")).toBe(false);
  });

  it("keeps a view's thing when the view lets go of it, and takes another thing as another place", () => {
    const opened = view("mail", { mail: "m1" });
    expect(samePlace(opened, view("mail"))).toBe(true);
    expect(samePlace(opened, view("mail", { mail: "m2" }))).toBe(false);
    expect(samePlace(opened, view("mail", {}, "w2"))).toBe(false);
    expect(samePlace(tab("a"), page("a"))).toBe(false);
    const empty = { kind: "workspace", workspaceId: "w1", environmentId: "box" } as const;
    expect(samePlace(empty, { ...empty })).toBe(true);
    expect(samePlace(empty, { ...empty, environmentId: "local" })).toBe(false);
    expect(samePlace(empty, { ...empty, workspaceId: "w2" })).toBe(false);
    const v = recordPlace(trail(opened), view("mail"));
    expect(v.entries).toEqual([opened]);
  });

  it("keeps a view's durable thing and nothing taken once", () => {
    const open: OpenWorkView = { workspaceId: "w", view: "prep", event: "e1", doc: { id: "d", title: "D" } };
    expect(viewPlace(open)).toEqual({ workspaceId: "w", view: "prep", event: "e1" });
  });

  it("walks back and forward: Mail, a thread, Today", () => {
    const mail = view("mail", { mail: "m1" });
    let v = trail(mail, tab("t1"), page("today"));
    let s = step(v, "back")!;
    expect(s.place).toEqual(tab("t1"));
    s = step(s.visits, "back")!;
    expect(s.place).toEqual(mail);
    expect(step(s.visits, "back")).toBeNull();
    v = s.visits;
    s = step(v, "forward")!;
    expect(s.place).toEqual(tab("t1"));
    s = step(s.visits, "forward")!;
    expect(s.place).toEqual(page("today"));
    expect(canStep(s.visits, "forward")).toBe(false);
  });

  it("records nothing while a step is under way, and moves the cursor only when it lands", () => {
    const v = trail(tab("a"), tab("b"));
    const begun = beginStep(v, "back", all, 7)!;
    expect(recordPlace(begun.visits, tab("a"))).toBe(begun.visits);
    expect(begun.visits.cursor).toBe(1);
    const failed = endStep(begun.visits, 7, false);
    expect(failed.cursor).toBe(1);
    expect(failed.restoring).toBeNull();
    expect(endStep(begun.visits, 7, true).cursor).toBe(0);
  });

  it("lets a newer step win: the older one's end changes nothing, and the newer counts from it", () => {
    const v = trail(tab("a"), tab("b"), tab("c"));
    const first = beginStep(v, "back", all, 1)!;
    const second = beginStep(first.visits, "back", all, 2)!;
    expect(second.place).toEqual(tab("a"));
    expect(endStep(second.visits, 1, true)).toBe(second.visits);
    expect(endStep(second.visits, 2, true).cursor).toBe(0);
    expect(canStep(first.visits, "back")).toBe(true);
    expect(canStep(second.visits, "back")).toBe(false);
  });

  it("skips an entry that is gone, either way", () => {
    const v = trail(tab("a"), view("mail", {}, "gone"), tab("c"));
    const alive = (place: Place) => !(place.kind === "view" && place.view.workspaceId === "gone");
    const back = step(v, "back", alive)!;
    expect(back.place).toEqual(tab("a"));
    expect(step(back.visits, "forward", alive)!.place).toEqual(tab("c"));
    expect(beginStep(trail(view("x", {}, "gone"), tab("c")), "back", alive, 1)).toBeNull();
  });

  it("drops a closed tab's and a removed workspace's entries, folding the twins they leave", () => {
    const v = trail(tab("a"), view("mail", {}, "w2"), tab("a"), page("today"), tab("b"));
    const pruned = prunePlaceVisits(v, (place) => !(place.kind === "view" && place.view.workspaceId === "w2"));
    expect(pruned.entries).toEqual([tab("a"), page("today"), tab("b")]);
    expect(pruned.cursor).toBe(2);
    expect(prunePlaceVisits(pruned, all)).toBe(pruned);
    // The cursor's own entry gone: the one before it stands in.
    const closed = prunePlaceVisits(pruned, (place) => !(place.kind === "tab" && place.tabId === "b"));
    expect(closed.cursor).toBe(1);
    expect(prunePlaceVisits(trail(tab("x"), tab("y")), (place) => place.kind === "tab" && place.tabId === "y").cursor).toBe(0);
  });

  it("ends a step whose entry went, and keeps one whose entry stayed", () => {
    const v = trail(tab("a"), tab("b"), tab("c"));
    const begun = beginStep(v, "back", all, 3)!;
    expect(prunePlaceVisits(begun.visits, (place) => !(place.kind === "tab" && place.tabId === "b")).restoring).toBeNull();
    expect(prunePlaceVisits(begun.visits, (place) => !(place.kind === "tab" && place.tabId === "a")).restoring).toEqual({ token: 3, index: 0 });
  });

  it("holds 50 entries", () => {
    const v = trail(...Array.from({ length: MAX_PLACE_VISITS + 10 }, (_, i) => tab(`t${i}`)));
    expect(v.entries).toHaveLength(MAX_PLACE_VISITS);
    expect(v.entries[0]).toEqual(tab("t10"));
    expect(v.cursor).toBe(MAX_PLACE_VISITS - 1);
  });
});
