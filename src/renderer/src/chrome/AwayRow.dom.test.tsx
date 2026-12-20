// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { awayStateFrom, type AwayState } from "@server/shared/away";
import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { awayStore, resetAwayForTest } from "../lib/away";
import { showAwayPlaces } from "../lib/awayPlace";
import { registry } from "../lib/connection/registry";
import { clockTime } from "../lib/duration";
import { setWorkOn } from "../lib/workSwitch";
import { AwayRow, awayLabel, awayMenuRows, awayTooltip, pickAway } from "./AwayRow";
import { RailFoot } from "./ProjectRail";

const toast = vi.hoisted(() => ({ error: vi.fn(), call: vi.fn() }));
vi.mock("../components/ui/toaster", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/ui/toaster")>()),
  loadToast: () => Promise.resolve(Object.assign(toast.call, { error: toast.error })),
}));
vi.mock("./UsageMeter", () => ({ UsageMeter: () => null }));
vi.mock("./UpdateRow", () => ({ UpdateRow: () => null, useUpdateRowState: () => null }));
vi.mock("./SignInRow", () => ({ SignInRow: () => null, useSignInTarget: () => null }));
const REPO = "code:link-a";
const OTHER = "job:studio";
const SPACES = [{ key: "chats", label: "Chats" }, { key: REPO, label: "Atlas" }, { key: OTHER, label: "Studio" }, { key: "workChats", label: "Work Chats" }];
const ALL = { code: true, work: true };

/** A state with these workspaces' own switches over the kinds'. */
const spaces = (own: Record<string, boolean>, all: { code?: boolean; work?: boolean } = {}, at = 1_000): AwayState =>
  awayStateFrom({
    all: { code: { on: !!all.code, at: 1, by: "env_mac" }, work: { on: !!all.work, at: 1, by: "env_mac" } },
    spaces: Object.fromEntries(Object.entries(own).map(([key, on]) => [key, { on, at, by: "env_mac" }])),
  });

/** A primary link that answers `away.set` as `answer` says. */
function primaryLink(answer: (params: { space?: { key: string; on: boolean }; enabled?: boolean; code?: boolean }) => Promise<unknown>) {
  const request = vi.fn((method: string, params: Parameters<typeof answer>[0]) => (method === "away.set" ? answer(params) : Promise.reject(new Error("no"))));
  vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
  return request;
}

const host = (state: AwayState) => ({ [registry.primaryEnvironmentId]: { state, decided: { since: 1_000, threads: [] } } });

const switchRow = () => screen.getByRole("switch", { name: "Away from computer" });
const track = () => document.querySelector<HTMLElement>("[data-slot=away-track]")!;
const glyph = () => switchRow().querySelector<HTMLElement>("svg")!.parentElement!;

beforeEach(() => {
  setWorkOn(registry.primaryEnvironmentId, true);
  resetAwayForTest();
  vi.spyOn(registry, "onLink").mockReturnValue(() => {});
  showAwayPlaces({ front: { key: REPO, label: "Atlas" }, spaces: SPACES });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toast.error.mockReset();
  resetAwayForTest();
  setWorkOn(registry.primaryEnvironmentId, false);
});

describe("AwayRow", () => {
  it("is one native switch named Away from computer, drawn as Away, off until every workspace is away", () => {
    render(<AwayRow />);
    const row = switchRow();
    // A native button: Space and Enter press it as a click does.
    expect(row.tagName).toBe("BUTTON");
    expect(row.getAttribute("type")).toBe("button");
    expect(row.getAttribute("aria-checked")).toBe("false");
    // The whole name is cut at the rail's default 200px, so the row draws the short word.
    expect(row.textContent).toBe("Away");
    expect(row.getAttribute("aria-label")).toBe("Away from computer");
    act(() => awayStore.setState({ hosts: host(spaces({}, ALL)) }));
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    expect(switchRow().textContent).toBe("Away");
  });

  it("with only some workspaces away reads Some away with the track off, whichever workspace is in front", () => {
    render(<AwayRow />);
    act(() => awayStore.setState({ hosts: host(spaces({ [OTHER]: true })) }));
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    expect(track().dataset.on).toBe("false");
    expect(switchRow().textContent).toBe("Some away");
    // Its name stays the switch's own (council 5 F1.1): the words say the state, not what the switch flips.
    expect(switchRow().getAttribute("aria-label")).toBe("Away from computer");
    // The workspace that is away comes in front: the foot is every workspace, so it reads the same.
    act(() => showAwayPlaces({ front: { key: OTHER, label: "Studio" }, spaces: SPACES }));
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    expect(switchRow().textContent).toBe("Some away");
    // One workspace off under all: some, not all.
    act(() => awayStore.setState({ hosts: host(spaces({ [REPO]: false }, ALL, 5_000)) }));
    expect(switchRow().textContent).toBe("Some away");
  });

  it("has two labels and no third, each drawn whole at the rail's default width", () => {
    expect(awayLabel({ any: false, all: false })).toBe("Away");
    expect(awayLabel({ any: true, all: true })).toBe("Away");
    expect(awayLabel({ any: true, all: false })).toBe("Some away");
    // none is longer than the 13 characters that fit at 200px
    expect("Some away".length).toBeLessThanOrEqual(13);
  });

  it("takes the warning tone on the moon while any workspace is away, on the track only while all are", () => {
    render(<AwayRow />);
    expect(track().dataset.on).toBe("false");
    expect(track().className).toContain("data-[on=true]:bg-warning");
    expect(glyph().className).not.toContain("text-warning");
    act(() => awayStore.setState({ hosts: host(spaces({ [OTHER]: true })) }));
    expect(track().dataset.on).toBe("false");
    expect(glyph().className).toContain("text-warning");
    act(() => awayStore.setState({ hosts: host(spaces({}, ALL)) }));
    expect(track().dataset.on).toBe("true");
    expect(glyph().className).toContain("text-warning");
    expect(switchRow().closest("[data-rail-row]")!.className).toContain("text-foreground");
  });

  it("one press turns every workspace on, from none or from some; the next turns every one off", async () => {
    const request = primaryLink(async (p) => ({ state: spaces({}, { code: !!p.enabled, work: !!p.enabled }, Date.now() + 5) }));
    render(<AwayRow />);
    fireEvent.keyDown(switchRow(), { key: " " });
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    expect(request).toHaveBeenCalledWith("away.set", { enabled: true });
    await act(async () => {});
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(switchRow(), { key: "Enter" });
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    expect(request).toHaveBeenLastCalledWith("away.set", { enabled: false });
    await act(async () => {});
    // from "some": the press is all ON, never a silent off of the ones he left away
    act(() => awayStore.setState({ hosts: host(spaces({ [OTHER]: true }, {}, Date.now() + 10)) }));
    fireEvent.click(switchRow());
    expect(request).toHaveBeenLastCalledWith("away.set", { enabled: true });
    await act(async () => {});
    // while no computer has Work the press is Code's alone: it never speaks for a Work thread
    setWorkOn(registry.primaryEnvironmentId, false);
    fireEvent.click(switchRow());
    expect(request.mock.calls.at(-1)![1]).toHaveProperty("code");
    await act(async () => {});
  });

  it("is never held: it needs no workspace in front", () => {
    act(() => showAwayPlaces({ front: null, spaces: [] }));
    render(<AwayRow />);
    expect((switchRow() as HTMLButtonElement).disabled).toBe(false);
  });

  it("rolls back with a toast when the host refuses", async () => {
    primaryLink(() => Promise.reject(new Error("forbidden: needs approve")));
    render(<AwayRow />);
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't change Away"));
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    act(() => awayStore.setState({ hosts: host(spaces({}, ALL)) }));
    fireEvent.click(switchRow());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
  });

  it("says what it does while off, which workspaces while some are away, and since when while all are, in a tooltip, never a title", () => {
    expect(awayTooltip({ all: false, at: 0, away: [] })).toBe("Away from computer: when on, threads decide without asking you");
    const at = new Date(2026, 10, 5, 14, 14).getTime();
    expect(awayTooltip({ all: true, at, away: SPACES })).toBe(`Away since ${clockTime(at)}`);
    expect(awayTooltip({ all: false, at: 0, away: SPACES.slice(1, 3) })).toBe("Away in Atlas and Studio");
    expect(awayTooltip({ all: false, at: 0, away: SPACES.slice(1, 2) })).toBe("Away in Atlas");
    expect(awayTooltip({ all: false, at: 0, away: SPACES })).toBe("Away in 4 workspaces");
    render(
      <TooltipProvider>
        <AwayRow />
      </TooltipProvider>,
    );
    expect(switchRow().getAttribute("title")).toBeNull();
  });

  it("its menu lists the workspaces that are away, each ticked, and a pick turns that one off and no other", async () => {
    expect(awayMenuRows({ away: [], held: false })).toEqual([]);
    expect(awayMenuRows({ away: SPACES.slice(1, 3), held: false })).toEqual([
      { kind: "item", id: REPO, label: "Atlas", checked: true },
      { kind: "item", id: OTHER, label: "Studio", checked: true },
    ]);
    const request = primaryLink(async () => ({ state: spaces({ [REPO]: true }, {}, 2_000) }));
    pickAway(OTHER);
    expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: OTHER, on: false } });
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => {});
    // one of a workspace the window lists no more is turned off the same way
    pickAway("job:gone");
    expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: "job:gone", on: false } });
    await act(async () => {});
  });

  it("while the host holds one-workspace presses, lists each workspace away as not available, with the reason, and sends nothing", () => {
    expect(awayMenuRows({ away: SPACES.slice(1, 3), held: true })).toEqual([
      { kind: "item", id: REPO, label: "Atlas", checked: true, disabled: true, reason: AWAY_SPACE_HELD },
      { kind: "item", id: OTHER, label: "Studio", checked: true, disabled: true, reason: AWAY_SPACE_HELD },
    ]);
    // the foot's own press is all workspaces, which the host still takes
    const request = primaryLink(async () => ({ state: spaces({}, ALL, Date.now() + 5) }));
    awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state: spaces({ [OTHER]: true }), decided: { since: 1_000, threads: [] }, spacesHeld: true } } });
    render(<AwayRow />);
    expect((switchRow() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(switchRow());
    expect(request).toHaveBeenCalledWith("away.set", { enabled: true });
  });

  it("has no menu while it can list no workspace: none away, or away only where the window can name none", () => {
    const { rerender } = render(<AwayRow />);
    const opens = () => fireEvent.contextMenu(switchRow());
    // RowsContextMenu draws its child bare while disabled: no context-menu trigger wraps the row.
    expect(document.querySelector("[data-menu-id=away]")!.parentElement!.hasAttribute("data-slot")).toBe(false);
    opens();
    expect(document.querySelector("[role=menu]")).toBeNull();
    act(() => showAwayPlaces({ front: null, spaces: [] }));
    act(() => awayStore.setState({ hosts: host(spaces({}, { code: true })) }));
    rerender(<AwayRow />);
    opens();
    expect(document.querySelector("[role=menu]")).toBeNull();
  });

  it("sits right above Settings in the foot, the collapsed column's foot included", () => {
    render(<RailFoot onAddWorkspace={() => {}} />);
    const rows = [...document.querySelectorAll("[data-rail-row] button")].map((b) => b.textContent);
    expect(rows.slice(-2)).toEqual(["Away", "Settings"]);
  });

  it("draws its track from switch-track.ts, with no Base UI switch", () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    for (const source of [read("./AwayRow.tsx"), read("../components/ui/switch-track.ts"), read("../components/ui/switch.tsx")]) {
      expect(source).not.toMatch(/@base-ui\/react\/switch/);
    }
    expect(read("./AwayRow.tsx")).toContain("components/ui/switch-track");
    expect(read("../components/ui/switch.tsx")).toContain("./switch-track");
  });
});
