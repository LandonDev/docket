// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { WorkspaceServers } from "./WorkspaceServers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const server = {
  addonId: "a",
  enabled: true,
  name: "notes",
  granted: false,
  tools: [
    { tool: "dev_update", words: "Update preview", rule: null, suggested: "held" },
    { tool: "send", words: "Send message", rule: "off", suggested: "held" },
  ],
};
function mount(request: ReturnType<typeof vi.fn>) {
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<WorkspaceServers environmentId="home" workspaceId="ws" />);
  return link;
}

it("reads and changes just this workspace at its home", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ servers: [server] })
    .mockResolvedValueOnce({ granted: true })
    .mockResolvedValueOnce({ granted: false });
  const link = mount(request);
  const toggle = await screen.findByRole("switch", { name: "Allow Notes" });
  expect(link).toHaveBeenCalledWith("home");
  expect(request).toHaveBeenCalledWith("work.addons.list", { workspaceId: "ws" }, { retry: false });
  fireEvent.click(toggle);
  await screen.findByText("Held");
  expect(screen.getByText("Off")).toBeTruthy();
  expect(request).toHaveBeenCalledWith("work.addons.grant", { workspaceId: "ws", addonId: "a" }, { retry: false });
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(request).toHaveBeenCalledWith("work.addons.revoke", { workspaceId: "ws", addonId: "a" }, { retry: false });
});

it("previews suggestions without applying them and protects existing rules", async () => {
  const request = vi
    .fn()
    .mockResolvedValue({ servers: [server] })
    .mockResolvedValueOnce({ servers: [server] })
    .mockResolvedValueOnce({
      proposals: [
        { tool: "dev_update", calls: 5, proposed: "runs" },
        { tool: "send", calls: 1, proposed: "held" },
      ],
    });
  mount(request);
  fireEvent.click(await screen.findByRole("button", { name: "Notes tools" }));
  fireEvent.click(await screen.findByText("Suggest from last 60 days"));
  fireEvent.click(await screen.findByText("Use suggestions"));
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("Save rules"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("work.outbox.setRules", { addonId: "a", rules: { dev_update: "runs" } }, { retry: false }),
  );
});

it("offers a fresh read after a failed change and never retries the write", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ servers: [server] })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ servers: [] });
  mount(request);
  fireEvent.click(await screen.findByRole("switch"));
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText(/Add a server/);
  expect(request.mock.calls.map((c) => c[0])).toEqual(["work.addons.list", "work.addons.grant", "work.addons.list"]);
});
