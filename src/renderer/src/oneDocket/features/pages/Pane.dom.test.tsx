// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { newTab } from "../../../lib/layout";
import { newSession } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import { openWorkView, workSwitch } from "../../../lib/workSwitch";
import { initialWorkspaceTabsState, workspaceTabsStore } from "../../../stores/workspace";
import OneApp from "../../root/OneApp";
import { pageSpace, sharePage } from "./beside";

vi.mock("../../frame/Frame", () => ({ default: () => null }));
vi.mock("../../../surfaces/SessionPane", () => ({ SessionPane: () => <textarea defaultValue="Draft" /> }));
vi.mock("../../../lib/native", async (original) => ({
  ...await original<typeof import("../../../lib/native")>(),
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
  tray: { onOpen: vi.fn(), onOpenFile: vi.fn() },
  invoke: async () => {},
  listen: async () => () => {},
  listenForReveal: () => () => {},
}));

afterEach(() => {
  cleanup();
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true);
  workSwitch.reset();
  sessionStore.reset();
});

it("finds the real parked AppShell tab and shares the existing PaneTree leaf until return", async () => {
  const session = newSession("local");
  sessionStore.mutate([session]);
  const tab = newTab(session.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const view = render(<OneApp />);
  const draft = await view.findByDisplayValue("Draft");
  expect(pageSpace(session.id)).toBeUndefined();
  act(() => openWorkView({ workspaceId: "job", view: "files" }));
  await waitFor(() => expect(pageSpace(session.id)).toBeDefined());
  const space = pageSpace(session.id)!;
  expect(space.pane.contains(draft)).toBe(true);
  const release = sharePage(space);
  expect(space.pane.hasAttribute("data-parked")).toBe(false);
  release();
  expect(space.pane.dataset.parked).toBe("true");
  act(() => openWorkView(null));
  expect(pageSpace(session.id)).toBeUndefined();
  expect(view.getByDisplayValue("Draft")).toBe(draft);
});
