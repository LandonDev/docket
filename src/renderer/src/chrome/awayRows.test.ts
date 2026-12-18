import { afterEach, describe, expect, it, vi } from "vitest";
import { awayStateFrom } from "@server/shared/away";
import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { awayStore, resetAwayForTest } from "../lib/away";
import { showAwayPlaces } from "../lib/awayPlace";
import { registry } from "../lib/connection/registry";
import { awayRows, pickAwayRow } from "./awayRows";
import { Moon } from "./icons";
import { workspaceMenuRows } from "./WorkspaceMenu";

const JOB = "job:studio";
const state = (own: Record<string, boolean>) =>
  awayStateFrom({ all: { code: { on: false, at: 1, by: "m" }, work: { on: false, at: 1, by: "m" } }, spaces: Object.fromEntries(Object.entries(own).map(([key, on]) => [key, { on, at: 2, by: "m" }])) });
const hold = (own: Record<string, boolean>) => awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state: state(own), decided: { since: 0, threads: [] } } } });

afterEach(() => {
  vi.restoreAllMocks();
  resetAwayForTest();
});

describe("a workspace's own Away row, in its menu", () => {
  it("is one ticked row with the moon, reading that workspace's switch and no other's", () => {
    hold({ [JOB]: true });
    expect(awayRows(JOB)).toEqual([{ kind: "item", id: "away", label: "Away", icon: Moon, checked: true }]);
    expect(awayRows("code:link-a")).toEqual([{ kind: "item", id: "away", label: "Away", icon: Moon, checked: false }]);
  });

  it("names the workspace the key names when that is another one: a repo linked to a job reads Away in the job", () => {
    hold({ [JOB]: true });
    expect(awayRows(JOB, "Studio")).toEqual([{ kind: "item", id: "away", label: "Away in Studio", icon: Moon, checked: true }]);
    expect(awayRows(JOB, null)[0]).toMatchObject({ label: "Away" });
    const rows = workspaceMenuRows({ dormant: () => ({ count: 0, groups: [] }), canNewProject: false, awayKey: JOB, awayName: "Studio" });
    expect(rows.find((row) => row.kind === "item" && row.id === "away")).toMatchObject({ label: "Away in Studio", checked: true });
  });

  it("is shown not available, with the reason, while the host holds one-workspace presses, and a pick sends nothing", () => {
    const request = vi.fn(async () => ({ state: state({}) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    showAwayPlaces({ front: null, spaces: [{ key: JOB, label: "Studio" }] });
    awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state: state({ [JOB]: true }), decided: { since: 0, threads: [] }, spacesHeld: true } } });
    expect(awayRows(JOB)).toEqual([{ kind: "item", id: "away", label: "Away", icon: Moon, checked: true, disabled: true, reason: AWAY_SPACE_HELD }]);
    expect(pickAwayRow("away", JOB)).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it("is absent where the workspace has no key a host knows it by", () => {
    for (const key of [null, undefined, "", "code:local:w1", "job:web:j1"]) expect(awayRows(key)).toEqual([]);
  });

  it("a pick flips that workspace alone by its key; any other row is not its pick; no key sends nothing", async () => {
    const request = vi.fn(async () => ({ state: state({ [JOB]: true }) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    showAwayPlaces({ front: null, spaces: [{ key: JOB, label: "Studio" }] });
    expect(pickAwayRow("rename", JOB)).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(pickAwayRow("away", JOB)).toBe(true);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("away.set", { space: { key: JOB, on: true } }));
    hold({ [JOB]: true });
    pickAwayRow("away", JOB);
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: JOB, on: false } }));
    request.mockClear();
    expect(pickAwayRow("away", null)).toBe(true);
    expect(pickAwayRow("away", "code:local:w1")).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it("sits in the original layout's workspace menu after Workspace settings, and is absent with no key", () => {
    const rows = (awayKey: string | null) => workspaceMenuRows({ dormant: () => ({ count: 0, groups: [] }), onWorkspaceSettings: () => {}, canNewProject: false, awayKey });
    const ids = (awayKey: string | null) => rows(awayKey).flatMap((row) => (row.kind === "item" ? [row.id] : []));
    expect(ids(JOB).slice(ids(JOB).indexOf("settings"))).toEqual(["settings", "away"]);
    expect(ids(null)).not.toContain("away");
  });
});
