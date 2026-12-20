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
  state: "ready",
  waiting: 0,
  sharedWith: [],
  name: "notes",
  granted: false,
  tools: [
    { tool: "dev_update", words: "Update preview", rule: null, effective: "held", suggested: "held" },
    { tool: "send", words: "Send message", rule: "off", effective: "off", suggested: "held" },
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
  await screen.findByText("Saved");
  expect(screen.getByText("2 tools")).toBeTruthy();
  expect(toggle.getAttribute("aria-checked")).toBe("true");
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
  fireEvent.click(await screen.findByRole("button", { name: /^Notes tools, / }));
  fireEvent.click(await screen.findByRole("button", { name: "Suggest from last 60 days" }));
  fireEvent.click(await screen.findByText("Use suggestions"));
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("Save rules"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("work.outbox.setRules", { addonId: "a", rules: { dev_update: "runs" } }, { retry: false }),
  );
});

it("keeps focus and other controls available and rolls back only the refused row", async () => {
  const write = Promise.withResolvers<void>();
  const request = vi
    .fn()
    .mockResolvedValueOnce({ servers: [server, { ...server, name: "team", addonId: "b" }] })
    .mockReturnValueOnce(write.promise);
  mount(request);
  const [toggle, other] = await screen.findAllByRole("switch");
  toggle.focus();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(toggle.getAttribute("aria-busy")).toBe("true");
  expect(document.activeElement).toBe(toggle);
  expect(other.hasAttribute("disabled")).toBe(false);
  expect(screen.queryByLabelText("Saving")).toBeNull();
  await screen.findByLabelText("Saving");
  fireEvent.click(toggle);
  write.reject(new Error("refused: home offline"));
  await screen.findByText("Home offline");
  expect(toggle.closest("li")?.contains(screen.getByRole("alert"))).toBe(true);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(request).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(toggle);
});

it("names the other jobs, flags a changed tool and shows pending calls and server health", async () => {
  const tools = [{ ...server.tools[1], changed: true, rule: null }];
  mount(
    vi.fn().mockResolvedValue({
      servers: [
        { ...server, sharedWith: ["Other job"], tools, waiting: 1, state: "failed" },
        { ...server, name: "slack", addonId: "b", enabled: false },
        { ...server, name: "third", addonId: "c", tools: [] },
      ],
    }),
  );
  const detail = "Not responding · Changed · 1 call waiting";
  await screen.findByText(detail);
  expect(screen.getByRole("switch", { name: "Allow Notes", description: detail })).toBeTruthy();
  expect(screen.getByText("Off")).toBeTruthy();
  expect(screen.getByText("No tools listed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Notes tools, " + detail }));
  await screen.findByText(/also apply to Other job/);
  expect(screen.getByText("Changed · Off until reviewed")).toBeTruthy();
  expect(screen.getByTitle("send").textContent).toBe("Send message");
  expect(screen.queryByText("send")).toBeNull();
});

it("keeps an unsaved draft when the owner returns to editing", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ servers: [server] })
    .mockResolvedValueOnce({ proposals: [{ tool: "dev_update", calls: 1, proposed: "runs" }] });
  mount(request);
  fireEvent.click(await screen.findByRole("button", { name: /^Notes tools, / }));
  fireEvent.click(await screen.findByText("Suggest"));
  fireEvent.click(await screen.findByText("Use suggestions"));
  const editor = screen.getByRole("dialog");
  fireEvent.click(screen.getByText("Cancel"));
  const keep = await screen.findByText("Keep editing");
  expect(editor.isConnected).toBe(true);
  fireEvent.click(keep);
  await waitFor(() => expect(screen.getByRole("dialog")).toBe(editor));
  expect(screen.getByText("Save rules").closest("button")?.disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(editor.isConnected).toBe(false));
  expect(request).toHaveBeenCalledTimes(2);
});

it("finds one of forty tools by raw name without showing it twice", async () => {
  const tools = Array.from({ length: 40 }, (_, i) => ({ ...server.tools[0], words: "Lookup " + i, tool: "find_" + i }));
  mount(vi.fn().mockResolvedValue({ servers: [{ ...server, tools }] }));
  fireEvent.click(await screen.findByRole("button", { name: /^Notes tools, / }));
  const filter = await screen.findByRole("searchbox");
  expect(filter.closest(".shrink-0")).toBeTruthy();
  fireEvent.change(filter, { target: { value: "find_39" } });
  expect(screen.getByTitle("find_39").textContent).toBe("Lookup 39");
  expect(screen.queryByTitle("find_38")).toBeNull();
});

it("retries a failed list read and shows an empty answer", async () => {
  mount(vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ servers: [] }));
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText(/Add a server/);
});
