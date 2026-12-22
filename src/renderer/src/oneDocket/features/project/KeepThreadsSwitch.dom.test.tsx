// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { KeepThreadsSwitch } from "./KeepThreadsSwitch";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const settings = (keepThreads?: boolean) => ({ mayUseDesktop: [], voice: false, windowsVm: true, ...(keepThreads === undefined ? {} : { keepThreads }) });
const mount = (sector: string, request: ReturnType<typeof vi.fn>) => {
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<KeepThreadsSwitch environmentId="home" workspaceId="ws" sector={sector} />);
  return screen.findByRole("switch", { name: "Keep threads to this job" });
};

it("starts off, and his press is set on the job's home", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings(true));
  const toggle = await mount("cosmic", request);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(toggle);
  await screen.findByText("Saved");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(request).toHaveBeenLastCalledWith("work.workspace.set", { workspaceId: "ws", patch: { keepThreads: true } }, { retry: false });
});

it("starts on for Purdue, and he may turn it off", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings(false));
  const toggle = await mount("purdue", request);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await screen.findByText("Saved");
  expect(toggle.getAttribute("aria-checked")).toBe("false");
});

it("goes back when a home on an older version answers without it", async () => {
  const toggle = await mount("cosmic", vi.fn().mockResolvedValue(settings()));
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-busy")).not.toBe("true"));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
});
