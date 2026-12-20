// @vitest-environment jsdom
/** The page's door and cover: opened from Pages on the workspace in front, closed by Back, Escape or the top row. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceTab } from "../../identity";
import type { FramePorts } from "../../ports";

const h = vi.hoisted(() => ({ tabs: [] as unknown[], mayWrite: true }));
vi.mock("../../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../../lib/workSwitch", () => ({ choose: () => {} }));
vi.mock("../../frame/Frame", () => ({ canEscape: (event: KeyboardEvent) => event.key === "Escape" }));
vi.mock("../../../lib/connection", () => ({ useEnvironments: () => [{ id: "box", name: "Box" }] }));
vi.mock("../../../lib/tcserver/store", () => ({ sessionStore: { environmentOf: () => undefined }, useSessionMetaValue: () => undefined }));
vi.mock("./useWays", () => ({
  useWays: (_identity: unknown, tab: unknown) => {
    h.tabs.push(tab);
    return {
      levels: [{ id: "all", title: "Everywhere", environmentId: "box", workspaceId: null, work: false }],
      pages: { value: { all: null }, error: null, retry: async () => {}, set: () => {} },
      learned: null,
      mayWrite: h.mayWrite,
      now: () => ({ all: null }),
      write: async () => {},
      add: async () => {},
      decide: async () => {},
    };
  },
}));

import { onYourWaysDoor, openYourWays, yourWaysMounted } from "../../../lib/yourWaysPort";
import { YourWays } from "./YourWays";

const tab = { key: "code:wl_1", label: "Trail guide", job: null, code: [] } as unknown as WorkspaceTab;
const ports = { identity: { tabs: [tab], wireHost: (env: string) => env, boxHost: null }, openThread: vi.fn() } as unknown as FramePorts;
const show = () =>
  render(
    <div className="one-window">
      <div className="one-top">
        <button className="one-pages">Pages</button>
        <YourWays ports={ports} />
      </div>
    </div>,
  );
const page = () => screen.queryByRole("region", { name: "Your ways" });
const open = (key: string | null = "code:wl_1") => act(() => openYourWays(key));

beforeEach(() => {
  h.tabs = [];
  h.mayWrite = true;
});
afterEach(cleanup);

describe("Your ways", () => {
  it("answers its door only while mounted, and reads nothing until opened", () => {
    expect(yourWaysMounted()).toBe(false);
    const { unmount } = show();
    expect(yourWaysMounted()).toBe(true);
    expect(page()).toBeNull();
    expect(h.tabs).toEqual([]);
    unmount();
    expect(yourWaysMounted()).toBe(false);
  });

  it("opens over the frame on the workspace in front, and on everywhere alone with none", () => {
    show();
    open();
    expect(page()).not.toBeNull();
    expect(h.tabs.at(-1)).toBe(tab);
    expect(document.querySelector(".one-window")!.hasAttribute("data-show-ways")).toBe(true);
    // The cover is the window's child, beside what it covers, not inside the top row that holds its slot.
    expect(page()!.parentElement).toBe(document.querySelector(".one-window"));
    cleanup();
    show();
    open(null);
    expect(h.tabs.at(-1)).toBeNull();
  });

  it("closes on Back and gives focus back to what opened it", () => {
    show();
    const pages = screen.getByRole("button", { name: "Pages" });
    pages.focus();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Back from Your ways" }));
    expect(page()).toBeNull();
    expect(document.querySelector(".one-window")!.hasAttribute("data-show-ways")).toBe(false);
    expect(document.activeElement).toBe(pages);
  });

  it("closes on Escape pressed in the page, and on a press in the top row", () => {
    show();
    open();
    fireEvent.keyDown(screen.getByRole("button", { name: "Back from Your ways" }), { key: "Escape" });
    expect(page()).toBeNull();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Pages" }));
    expect(page()).toBeNull();
  });

  it("offers Add… on its title line to a window that may write, and opens the new line's dialog", () => {
    show();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add…" }));
    expect(screen.getByRole("dialog", { name: "New line" })).toBeTruthy();
    cleanup();
    h.mayWrite = false;
    show();
    open();
    expect(screen.queryByRole("button", { name: "Add…" })).toBeNull();
  });

  it("hears its door once per mounted page", () => {
    const heard: (string | null)[] = [];
    const off = onYourWaysDoor((key) => void heard.push(key));
    openYourWays("job:x");
    off();
    openYourWays("job:y");
    expect(heard).toEqual(["job:x"]);
  });
});
