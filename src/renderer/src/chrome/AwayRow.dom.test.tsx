// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { awayStateFrom, type AwayState } from "@server/shared/away";
import { awayStore, resetAwayForTest } from "../lib/away";
import { showAwayPlace } from "../lib/awayPlace";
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
  showAwayPlace({ key: REPO, label: "Atlas" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toast.error.mockReset();
  resetAwayForTest();
  setWorkOn(registry.primaryEnvironmentId, false);
});

describe("AwayRow", () => {
  it("is one native switch named Away from computer, drawn as Away, off until the host says this workspace is on", () => {
    render(<AwayRow />);
    const row = switchRow();
    // A native button: Space and Enter press it as a click does.
    expect(row.tagName).toBe("BUTTON");
    expect(row.getAttribute("type")).toBe("button");
    expect(row.getAttribute("aria-checked")).toBe("false");
    // The whole name is cut at the rail's default 200px, so the row draws the short word.
    expect(row.textContent).toBe("Away");
    expect(row.getAttribute("aria-label")).toBe("Away from computer");
    act(() => awayStore.setState({ hosts: host(spaces({ [REPO]: true })) }));
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    expect(switchRow().textContent).toBe("Away");
  });

  it("is the switch of the workspace in front alone: another's leaves the track off and says elsewhere", () => {
    render(<AwayRow />);
    act(() => awayStore.setState({ hosts: host(spaces({ [OTHER]: true })) }));
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    expect(track().dataset.on).toBe("false");
    expect(switchRow().textContent).toBe("Others away");
    // Its name stays the switch's own (council 5 F1.1): the words say where, not what the switch flips.
    expect(switchRow().getAttribute("aria-label")).toBe("Away from computer");
    // the other workspace comes in front: the same state, its track on
    act(() => showAwayPlace({ key: OTHER, label: "Studio" }));
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    expect(switchRow().textContent).toBe("Away");
  });

  it("says where Away is on in words: here by the track, elsewhere, or everywhere", () => {
    expect(awayLabel({ here: false, any: false, all: false })).toBe("Away");
    expect(awayLabel({ here: true, any: true, all: false })).toBe("Away");
    expect(awayLabel({ here: false, any: true, all: false })).toBe("Others away");
    expect(awayLabel({ here: true, any: true, all: true })).toBe("All away");
    // Each is drawn whole at the rail's default 200px: none is longer than the 13 characters that fit there.
    for (const view of [{ here: false, any: true, all: false }, { here: true, any: true, all: true }, { here: false, any: false, all: false }])
      expect(awayLabel(view).length).toBeLessThanOrEqual(13);
    render(<AwayRow />);
    act(() => awayStore.setState({ hosts: host(spaces({}, { code: true, work: true })) }));
    expect(switchRow().textContent).toBe("All away");
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
  });

  it("takes the warning tone on the moon while Away is on anywhere, on the track only for this workspace", () => {
    render(<AwayRow />);
    expect(track().dataset.on).toBe("false");
    expect(track().className).toContain("data-[on=true]:bg-warning");
    expect(glyph().className).not.toContain("text-warning");
    act(() => awayStore.setState({ hosts: host(spaces({ [OTHER]: true })) }));
    expect(track().dataset.on).toBe("false");
    expect(glyph().className).toContain("text-warning");
    act(() => awayStore.setState({ hosts: host(spaces({ [REPO]: true })) }));
    expect(track().dataset.on).toBe("true");
    expect(glyph().className).toContain("text-warning");
    expect(switchRow().closest("[data-rail-row]")!.className).toContain("text-foreground");
  });

  it("flips this workspace at once on a press, Space or Enter, by its key and nothing else", async () => {
    const request = primaryLink(async (p) => ({ state: spaces({ [p.space!.key]: p.space!.on }, {}, 2_000) }));
    render(<AwayRow />);
    fireEvent.keyDown(switchRow(), { key: " " });
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    expect(request).toHaveBeenCalledWith("away.set", { space: { key: REPO, on: true } });
    await act(async () => {});
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(switchRow(), { key: "Enter" });
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: REPO, on: false } });
    await act(async () => {});
  });

  it("is held while the window cannot name the workspace: no press sets anything", () => {
    const request = primaryLink(async () => ({ state: spaces({}) }));
    act(() => showAwayPlace({ key: null, label: "Atlas" }));
    render(<AwayRow />);
    expect((switchRow() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(switchRow());
    expect(request).not.toHaveBeenCalled();
    expect(awayTooltip({ key: null, label: "Atlas", here: false, at: 0 })).toBe("Atlas is out of reach");
    expect(awayTooltip({ key: null, label: "", here: false, at: 0 })).toBeUndefined();
  });

  it("rolls back with a toast when the host refuses", async () => {
    primaryLink(() => Promise.reject(new Error("forbidden: needs approve")));
    render(<AwayRow />);
    fireEvent.click(switchRow());
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't change Away"));
    expect(switchRow().getAttribute("aria-checked")).toBe("false");
    act(() => awayStore.setState({ hosts: host(spaces({ [REPO]: true })) }));
    fireEvent.click(switchRow());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(switchRow().getAttribute("aria-checked")).toBe("true");
  });

  it("says what it does to this workspace while off and since when while on, in a tooltip, never a title", () => {
    expect(awayTooltip({ key: REPO, label: "Atlas", here: false, at: 0 })).toBe("Away from computer: when on, threads in Atlas decide without asking you");
    const at = new Date(2026, 10, 5, 14, 14).getTime();
    expect(awayTooltip({ key: REPO, label: "Atlas", here: true, at })).toBe(`Atlas away since ${clockTime(at)}`);
    render(
      <TooltipProvider>
        <AwayRow />
      </TooltipProvider>,
    );
    expect(switchRow().getAttribute("title")).toBeNull();
  });

  it("its menu sets every workspace at once, on or off, each row held once it would change nothing", async () => {
    expect(awayMenuRows({ any: false, all: false })).toEqual([
      { kind: "item", id: "all", label: "On in all workspaces", disabled: false },
      { kind: "item", id: "none", label: "Off in all workspaces", disabled: true },
    ]);
    expect(awayMenuRows({ any: true, all: true }).map((row) => row.kind === "item" && row.disabled)).toEqual([true, false]);
    expect(awayMenuRows({ any: true, all: false }).map((row) => row.kind === "item" && row.disabled)).toEqual([false, false]);
    const request = primaryLink(async (p) => ({ state: spaces({}, { code: !!p.enabled, work: !!p.enabled }, 2_000) }));
    pickAway("all");
    expect(request).toHaveBeenLastCalledWith("away.set", { enabled: true });
    await act(async () => {});
    pickAway("none");
    expect(request).toHaveBeenLastCalledWith("away.set", { enabled: false });
    await act(async () => {});
    // while no computer has Work the press is Code's alone: it never speaks for a Work thread
    setWorkOn(registry.primaryEnvironmentId, false);
    pickAway("all");
    expect(request).toHaveBeenLastCalledWith("away.set", { code: true });
    await act(async () => {});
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
