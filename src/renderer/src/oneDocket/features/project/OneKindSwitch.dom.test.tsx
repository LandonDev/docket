// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { OneKindSwitch } from "./OneKindSwitch";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const settings = (oneKind?: boolean) => ({ mayUseDesktop: [], voice: false, windowsVm: true, ...(oneKind === undefined ? {} : { oneKind }) });
function mount(request: ReturnType<typeof vi.fn>) {
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<OneKindSwitch environmentId="home" workspaceId="ws" />);
  return link;
}

it("reads the flip off at the job's home and sets it there, his press alone", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings(true));
  const link = mount(request);
  const toggle = await screen.findByRole("switch", { name: "One kind of thread" });
  expect(link).toHaveBeenCalledWith("home");
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(toggle);
  await screen.findByText("Saved");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(request).toHaveBeenCalledWith("work.workspace.set", { workspaceId: "ws", patch: { oneKind: true } }, { retry: false });
});

it("goes back and says why when the home refuses", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings(false)).mockRejectedValueOnce(new Error("forbidden: only the owner decides"));
  mount(request);
  const toggle = await screen.findByRole("switch", { name: "One kind of thread" });
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(await screen.findByRole("alert")).toBeTruthy();
});

it("a read that fails offers Retry, and a retry reads again", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(settings(true));
  mount(request);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  const toggle = await screen.findByRole("switch", { name: "One kind of thread" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});
