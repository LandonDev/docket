// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { WorkspaceServers } from "./WorkspaceServers";

// The kit mounts a tooltip only on hover. Capture its label without opening the portal.
vi.mock("../../../components/tip", async (original) => ({
  ...await original<typeof import("../../../components/tip")>(),
  Tip: ({ label, children }: { label: string; children: React.ReactNode }) => <div data-tip={label}>{children}</div>,
}));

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
function mount(request: ReturnType<typeof vi.fn>, sector = "cosmic") {
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<WorkspaceServers environmentId="home" workspaceId="ws" sector={sector} name="School" />);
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
  expect(screen.getByText("Send message").closest("[data-tip]")?.getAttribute("data-tip")).toBe("send");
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
  expect(screen.getByText("Lookup 39").closest("[data-tip]")?.getAttribute("data-tip")).toBe("find_39");
  expect(screen.queryByText("Lookup 38")).toBeNull();
  expect(screen.queryByText("find_39")).toBeNull();
});

it("retries a failed list read and shows an empty answer", async () => {
  mount(vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ servers: [] }));
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText(/Add a server/);
});

it("lists his own servers beside the add-ons, on unless he switched one off, and sets one by its name", async () => {
  const own = [
    { name: "cosmic-admin", apps: ["claude", "codex"], on: true, held: null, signIn: null },
    { name: "mobbin", on: true, held: null, signIn: "all" },
    { name: "node_repl", on: true, held: "missing", signIn: null },
    { name: "heroui", on: true, held: "settings", signIn: null },
    { name: "convex", on: true, held: "computer", signIn: null },
    { name: "reui", on: true, held: null, signIn: "codex" },
    { name: "zeta", apps: ["claude", "codex"], on: true, held: null, signIn: "codex-here" },
    { name: "zulu", apps: ["codex"], on: true, held: null, signIn: null },
  ];
  const request = vi.fn(async (method: string, params: { own?: { name: string; on: boolean } }) => {
    if (method === "work.addons.list") return { servers: [{ ...server, granted: true }], own, fenced: false };
    if (method === "work.addons.set") return { own: own.map((s) => (s.name === params.own?.name ? { ...s, on: params.own.on } : s)), fenced: false };
    throw new Error(method);
  });
  mount(request as never);
  const toggle = await screen.findByRole("switch", { name: "Allow Cosmic Admin" });
  // one list, by name: his servers and the add-on, each with its one line
  expect(screen.getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual([
    "Allow Convex", "Allow Cosmic Admin", "Allow HeroUI", "Allow Mobbin", "Allow Node REPL", "Allow Notes", "Allow ReUI", "Allow Zeta", "Allow Zulu", "Hold sends from your MCP servers", "Fence this workspace’s threads",
  ]);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  // which threads load his own servers, and how they run, is said once under the list; a server's row speaks only of what stands in its way
  expect(screen.getAllByText("Your MCP servers load with the thread’s access. Muse Code and Antigravity take sign-ins from Settings → Add-ons and can’t use some servers.")).toHaveLength(1);
  expect(screen.queryByText(/Runs with/)).toBeNull();
  // each of the workspace's two switches says what holds now, in the sheet's own row
  expect(screen.getByText("Sends go out like any other call")).toBeTruthy();
  expect(screen.getByText("Servers load unless switched off")).toBeTruthy();
  expect(document.querySelector('[data-setting="job.holdOwnSends"]')).toBeTruthy();
  expect(document.querySelector('[data-setting="job.fenceServers"]')).toBeTruthy();
  expect(screen.getByText("Needs sign-in")).toBeTruthy();
  // signed in for one app and not the other: the row names the one that asks
  expect(screen.getByText("Needs sign-in in Codex")).toBeTruthy();
  // signed in, but a workspace's Codex threads run without his sign-ins: the row says that, not that he must sign in
  expect(screen.getByText("Signed out in Codex threads here")).toBeTruthy();
  // set up in one app alone: the row says whose threads have it, and a row both apps name (or an older home's, with no apps) says nothing
  expect(screen.getAllByText("Not in Claude Code threads")).toHaveLength(1);
  expect(screen.queryByText("Not in Codex threads")).toBeNull();
  // true from any computer he looks from: the line speaks of the workspace's home, not of the window's
  expect(screen.getByText("Not installed where this workspace lives")).toBeTruthy();
  expect(screen.getByText("Not set to start where this workspace lives")).toBeTruthy();
  // an older home does not say which of the two stands in the way
  expect(screen.getByText("Doesn’t start where this workspace lives")).toBeTruthy();
  // the line is the home's alone: the switch still decides for the workspace's threads on his other computers
  for (const name of ["Allow Node REPL", "Allow HeroUI", "Allow Convex"]) {
    const held = screen.getByRole("switch", { name });
    expect([held.getAttribute("aria-checked"), held.hasAttribute("disabled") || held.getAttribute("aria-disabled") === "true" || held.hasAttribute("data-disabled")]).toEqual(["true", false]);
  }
  // his own server has no tools to class here: the row opens nothing
  expect(screen.queryByRole("button", { name: /Cosmic Admin tools/ })).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(request).toHaveBeenCalledWith("work.addons.set", { workspaceId: "ws", own: { name: "cosmic-admin", on: false } }, { retry: false });
});

it("names the programs that wait for his sign-in in one line, and an add-on that is off for them", async () => {
  const at = { apps: ["claude", "codex"], on: true, held: null, signIn: null };
  const own = [
    { ...at, name: "one", relay: "sign-in" },
    { ...at, name: "two", signIn: "claude", relay: "sign-in" },
    { ...at, name: "three", signIn: "all", relay: "sign-in" },
    { ...at, name: "four", relay: "off" },
    { ...at, name: "five", relay: null },
  ];
  mount(vi.fn().mockResolvedValue({ servers: [], own, fenced: false, hold: false }) as never);
  const line = async (title: string) => (await screen.findByRole("switch", { name: "Allow " + title })).getAttribute("aria-describedby");
  const said = async (title: string) => document.getElementById((await line(title)) ?? "")?.textContent ?? null;
  expect(await said("One")).toBe("Needs sign-in in Muse Code and Antigravity");
  expect(await said("Two")).toBe("Needs sign-in in Claude Code, Muse Code and Antigravity");
  expect(await said("Three")).toBe("Needs sign-in");
  expect(await said("Four")).toBe("Not in Muse Code or Antigravity while its add-on is off");
  expect(await line("Five")).toBeNull();
});

it("fences the workspace with one switch, off until he turns it on, and reads the list again", async () => {
  let fenced = false;
  let hold = false;
  const own = [{ name: "docs", on: true, held: null, signIn: null }, { name: "yarn", apps: ["claude"], on: true, held: null, signIn: null }, { name: "zulu", apps: ["codex"], on: true, held: null, signIn: "codex-here" }];
  const request = vi.fn(async (method: string, params: { fence?: boolean; hold?: boolean }) => {
    if (method === "work.addons.list") return { servers: [{ ...server, granted: !fenced }], own, fenced, hold };
    if (method === "work.addons.set" && params.hold !== undefined) return { own, fenced, hold: (hold = params.hold) };
    if (method === "work.addons.set") return { own, fenced: (fenced = params.fence === true), hold };
    throw new Error(method);
  });
  mount(request as never);
  const fence = await screen.findByRole("switch", { name: "Fence this workspace’s threads" });
  expect(fence.getAttribute("aria-checked")).toBe("false");
  // his hold on sends through his own servers: off until he turns it on, one press
  const holdSwitch = screen.getByRole("switch", { name: "Hold sends from your MCP servers" });
  expect(screen.getByText("Not in Codex threads")).toBeTruthy();
  expect(holdSwitch.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(holdSwitch);
  await waitFor(() => expect(holdSwitch.getAttribute("aria-checked")).toBe("true"));
  expect(request).toHaveBeenCalledWith("work.addons.set", { workspaceId: "ws", hold: true }, { retry: false });
  // the hold on: a Codex thread loads none of his servers, so the line under the list leaves it out
  await screen.findByText("Each send waits for a press");
  // and one Codex's file alone names is then in no thread at all
  expect(screen.getByText("In no thread while sends are held")).toBeTruthy();
  // the line under the list has said Codex loads none: no row says it again, nor how it stands there
  expect(screen.queryByText("Not in Codex threads")).toBeNull();
  expect(screen.queryByText("Signed out in Codex threads here")).toBeNull();
  expect(screen.getByText(/^Your MCP servers load with the thread’s access, but not in Codex\. Muse Code/)).toBeTruthy();
  expect(screen.queryByText(/thread’s access\. Muse/)).toBeNull();
  fireEvent.click(fence);
  await waitFor(() => expect(fence.getAttribute("aria-checked")).toBe("true"));
  expect(request).toHaveBeenCalledWith("work.addons.set", { workspaceId: "ws", fence: true }, { retry: false });
  // fenced: none of his own servers load, so the line that says where they load is gone, and the hold says so and waits
  await waitFor(() => expect(screen.queryByText(/Your MCP servers load/)).toBeNull());
  expect(screen.getByText("None of them load here")).toBeTruthy();
  expect(screen.queryByText("Not in Codex threads")).toBeNull();
  expect(screen.getByText("Only add-ons switched on here load")).toBeTruthy();
  expect(holdSwitch.hasAttribute("disabled") || holdSwitch.getAttribute("aria-disabled") === "true" || holdSwitch.hasAttribute("data-disabled")).toBe(true);
  // fenced: his own servers are off and held there, and the add-on shows what he granted
  const docs = screen.getByRole("switch", { name: "Allow Docs" });
  await waitFor(() => expect(docs.getAttribute("aria-checked")).toBe("false"));
  expect(docs.hasAttribute("disabled") || docs.getAttribute("aria-disabled") === "true" || docs.hasAttribute("data-disabled")).toBe(true);
  await waitFor(() => expect(screen.getByRole("switch", { name: "Allow Notes" }).getAttribute("aria-checked")).toBe("false"));
});

it("tells an add-on from his own server of the same name, says a failed one is not responding, and waits on an add-on turned off in Settings", async () => {
  const servers = [
    { ...server, addonId: "s", name: "slack", granted: true, forWork: true },
    { ...server, addonId: "o", name: "weather", granted: true, enabled: false, state: "off" },
  ];
  const own = [
    { name: "slack", apps: ["claude", "codex"], on: true, held: null, signIn: null },
    { name: "tracker", apps: ["claude", "codex"], on: true, held: null, signIn: null, failed: true },
  ];
  let fenced = false;
  const request = vi.fn(async (method: string, params: { fence?: boolean }) => {
    if (method === "work.addons.list") return { servers, own, fenced, hold: false };
    if (method === "work.addons.set") return { own, fenced: (fenced = params.fence === true), hold: false };
    throw new Error(method);
  });
  mount(request as never);
  await screen.findByRole("switch", { name: "Allow Tracker" });
  // two rows named Slack: the one that is his own server says so
  expect(screen.getAllByRole("switch", { name: "Allow Slack" })).toHaveLength(2);
  expect(screen.getAllByText("Your MCP server")).toHaveLength(1);
  expect(screen.getByText("Not responding")).toBeTruthy();
  // marked for every job, yet its switch here decides: "All jobs" is not said until the workspace is fenced
  expect(screen.queryByText(/All jobs/)).toBeNull();
  // turned off in Settings: off here and not his to press, in either direction
  const weather = screen.getByRole("switch", { name: "Allow Weather" });
  expect(weather.getAttribute("aria-checked")).toBe("false");
  expect(weather.hasAttribute("disabled") || weather.getAttribute("aria-disabled") === "true" || weather.hasAttribute("data-disabled")).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "Fence this workspace’s threads" }));
  await screen.findByText(/All jobs/);
  // and his switch for this workspace is still his to press
  const slack = screen.getAllByRole("switch", { name: "Allow Slack" })[0];
  expect(slack.hasAttribute("disabled") || slack.getAttribute("aria-disabled") === "true" || slack.hasAttribute("data-disabled")).toBe(false);
});

it("asks once before it opens the fence of a job with its own rules", async () => {
  let fenced = true;
  const request = vi.fn(async (method: string, params: { fence?: boolean }) => {
    if (method === "work.addons.list") return { servers: [{ ...server, granted: false }], own: [], fenced, hold: false };
    if (method === "work.addons.set") return { own: [], fenced: (fenced = params.fence === true), hold: false };
    throw new Error(method);
  });
  mount(request as never, "purdue");
  const fence = await screen.findByRole("switch", { name: "Fence this workspace’s threads" });
  expect(fence.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(fence);
  const ask = await screen.findByRole("alertdialog", { name: "Turn off Fence this workspace’s threads?" });
  expect(ask.textContent).toContain("Your MCP servers, add-ons and agent settings then load in School’s threads. Sends from your servers go out without a press.");
  fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(fence);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("work.addons.set", { workspaceId: "ws", fence: false }, { retry: false }));
  await waitFor(() => expect(fence.getAttribute("aria-checked")).toBe("false"));
  // turned on again, nothing is opened: no question
  fireEvent.click(fence);
  await waitFor(() => expect(fence.getAttribute("aria-checked")).toBe("true"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("opens the fence of any other job with one press, and leaves the sends out of the question while they are held", async () => {
  const answers = (hold: boolean) => vi.fn(async (method: string, params: { fence?: boolean }) =>
    method === "work.addons.list" ? { servers: [], own: [], fenced: true, hold } : { own: [], fenced: params.fence === true, hold });
  const request = answers(false);
  mount(request as never);
  fireEvent.click(await screen.findByRole("switch", { name: "Fence this workspace’s threads" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("work.addons.set", { workspaceId: "ws", fence: false }, { retry: false }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  cleanup();
  mount(answers(true) as never, "purdue");
  fireEvent.click(await screen.findByRole("switch", { name: "Fence this workspace’s threads" }));
  expect((await screen.findByRole("alertdialog")).textContent).not.toContain("without a press");
});
