// @vitest-environment jsdom
/** New threads' one row to "Your ways": drawn while One Docket has the page mounted, absent in the old layout. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../root/choice", () => ({ layoutAvailable: true }));
vi.mock("../../lib/sounds", () => ({ playCue: () => {} }));

import { settingEntry } from "../../lib/settings/map";
import { settingsList } from "../../lib/settings/list";
import { searchSettings } from "../../lib/settings/search";
import { onYourWaysDoor } from "../../lib/yourWaysPort";
import { WaysSection } from "./Ways";

afterEach(cleanup);

describe("Settings' row to Your ways", () => {
  it("is on the map as a row that opens, on New threads, for One Docket alone", () => {
    expect(settingEntry("defaults.ways")).toMatchObject({ page: "defaults", section: "Masters", title: "Your ways", kind: "open", needs: ["oneDocket"] });
  });

  it("draws nothing while no page is mounted to answer it", () => {
    const { container } = render(<WaysSection />);
    expect(container.textContent).toBe("");
  });

  it("opens the page from its row", () => {
    const opened: (string | null)[] = [];
    const off = onYourWaysDoor((key) => void opened.push(key));
    render(<WaysSection />);
    expect(screen.getByRole("heading", { name: "Masters" })).toBeTruthy();
    expect(document.querySelector('[data-setting="defaults.ways"]')!.textContent).toContain("Your ways");
    fireEvent.click(screen.getByRole("button", { name: "Your ways" }));
    expect(opened).toEqual([null]);
    off();
  });

  it("is found by Settings' search only in One Docket", () => {
    const list = settingsList({ web: false, platform: "darwin", work: false, has: {}, computers: [], jobs: [], workspaces: [] } as never);
    const ids = (oneDocket: boolean) => searchSettings("your ways", list, {}, [], { oneDocket }).map((result) => result.row);
    expect(ids(true)).toContain("defaults.ways");
    expect(ids(false)).not.toContain("defaults.ways");
  });
});
