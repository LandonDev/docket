// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { layoutSwitchAvailable } from "../../../main/windowFrame";
import { RootBoundary } from "../chrome/RootBoundary";

const app = vi.hoisted(() => ({ launch: null as string | null, restart: vi.fn(async () => true) }));
vi.mock("../lib/native", () => ({ layoutLaunch: () => app.launch, restartApp: app.restart }));

async function launch(id: string) {
  // registerWindows passes a launch ID through preload only when the switch is available.
  app.launch = layoutSwitchAvailable(true, {}, "/installed", "/installed") ? id : null;
  vi.resetModules();
  return import("./choice");
}

function FailedRoot(): never {
  throw new Error("Root failed");
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

it("defaults a package to Classic, opts in on restart and recovers through RootBoundary", async () => {
  localStorage.clear();
  const first = await launch("first");
  expect(first.bootChoice()).toBe(false);
  expect(first.setNext(true)).toBe(true);
  expect((await launch("first")).bootChoice()).toBe(false);

  const second = await launch("second");
  expect(second.bootChoice()).toBe(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(<RootBoundary restartClassic={second.restartClassic}><FailedRoot /></RootBoundary>);
  fireEvent.click(screen.getByRole("button", { name: "Restart in the old layout" }));
  await waitFor(() => expect(app.restart).toHaveBeenCalledOnce());
  expect(second.runningLayout()).toBe(true);
  expect((await launch("third")).bootChoice()).toBe(false);
});
