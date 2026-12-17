// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const restart = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../lib/native", async (original) => ({
  ...(await original<typeof import("../../lib/native")>()),
  layoutLaunch: () => "preview",
  restartApp: restart,
}));
vi.mock("../../lib/sounds", async (original) => ({ ...(await original<typeof import("../../lib/sounds")>()), playCue: vi.fn() }));

import { LayoutSetting } from "./General";
import { bootChoice, runningLayout } from "../../root/choice";

afterEach(cleanup);

it("lets the user change or undo the next layout and restart explicitly", async () => {
  expect(bootChoice()).toBe(false);
  render(<LayoutSetting />);
  const toggle = screen.getByRole("switch", { name: "One Docket" });
  expect(toggle.closest("[data-wide-control]")).toBeTruthy();
  fireEvent.click(toggle);
  expect(screen.getByText("Restart to apply")).toBeTruthy();
  expect(runningLayout()).toBe(false);
  expect(restart).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(screen.queryByText("Restart to apply")).toBeNull();
  expect(screen.queryByRole("button", { name: "Restart" })).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Restart" }));
  await waitFor(() => expect(restart).toHaveBeenCalledOnce());
});
