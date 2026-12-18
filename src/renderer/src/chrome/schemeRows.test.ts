import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ choice: "light" as string | undefined, editable: true, set: [] as [string, string][] }));
vi.mock("../lib/workspaceScheme", () => ({
  workspaceChoice: () => state.choice,
  schemeEditable: () => state.editable,
  setWorkspaceScheme: (key: string, value: string) => void state.set.push([key, value]),
}));
import { pickScheme, schemeRows } from "./schemeRows";

beforeEach(() => {
  state.choice = "light";
  state.editable = true;
  state.set = [];
});

describe("a workspace menu's Appearance row", () => {
  it("is one submenu of Light, Dark and System, the choice picked", () => {
    const [row, ...rest] = schemeRows("job:purdue");
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ kind: "sub", label: "Appearance" });
    if (row.kind !== "sub") throw new Error("not a submenu");
    expect(row.items.map((item) => ("label" in item ? item.label : ""))).toEqual(["", "Light", "Dark", "System"]);
    expect(row.items[0]).toMatchObject({ kind: "label", radio: "scheme:light" });
  });

  it("is absent with no workspace, before the record is read, and where this computer follows", () => {
    expect(schemeRows(null)).toEqual([]);
    state.choice = undefined;
    expect(schemeRows("job:purdue")).toEqual([]);
    state.choice = "dark";
    state.editable = false;
    expect(schemeRows("job:purdue")).toEqual([]);
  });

  it("sets the workspace's choice on a pick, and leaves every other row to its menu", () => {
    expect(pickScheme("scheme:dark", "code:repo")).toBe(true);
    expect(state.set).toEqual([["code:repo", "dark"]]);
    expect(pickScheme("rename", "code:repo")).toBe(false);
    expect(pickScheme("scheme:sepia", "code:repo")).toBe(true);
    expect(state.set).toHaveLength(1);
  });
});
