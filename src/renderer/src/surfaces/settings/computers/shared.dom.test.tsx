// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AdmissionState } from "@server/shared/contract-admission";
import type { RemoteKey, RemoteStatus } from "@server/shared/contract-remote";
import type { Link } from "../../../lib/connection";

/**
 * The sections every computer's page shares (docs/agents/settings.md "The pages: computers"): each asks the computer
 * it is given and no other; a key that may only read sees words and who can; the acts that cut a link ask first.
 */

const confirms: { title: string; body?: string }[] = [];
let confirmAnswer = true;
vi.mock("../../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string; body?: string }) => {
    confirms.push(request);
    return confirmAnswer;
  },
  confirmChoice: async (request: { title: string; body?: string; other: string }) => {
    confirms.push(request);
    return confirmAnswer ? choiceAnswer : null;
  },
}));
let choiceAnswer: "action" | "other" = "action";
const opened: unknown[] = [];
vi.mock("../../../lib/settings/addComputer", () => ({ openAddComputer: (ask: unknown) => opened.push(ask) }));

const { ThreadsRows } = await import("./ThreadsRows");
const { AgentApps, versionWords } = await import("./AgentApps");
const { UserServers, ruleWith, ruleWords } = await import("./UserServers");
const { SignIns } = await import("./SignIns");
const { Advanced } = await import("./Advanced");
const { ComputerGate } = await import("./read");
import type { Host } from "../parts/hostRpc";

const admission = (over: Partial<AdmissionState> = {}): AdmissionState => ({
  cap: 120,
  pinned: null,
  default: 120,
  running: 118,
  queued: 7,
  memory: { budgetMB: 81920, reserveMB: 20480, perProcessMB: 331, freeMB: 9216, floorMB: 8192 },
  ...over,
});
const status = (over: Partial<RemoteStatus> = {}): RemoteStatus => ({
  environmentId: "env_box",
  name: "box",
  enabled: true,
  port: 7677,
  configuredPort: 7677,
  running: true,
  error: null,
  origin: "https://docket.landonhale.com",
  publicOrigin: "https://docket.landonhale.com",
  learnedOrigin: null,
  contract: 1,
  stuckMinutes: 10,
  ...over,
});
const key = (over: Partial<RemoteKey> & { id: string; name: string }): RemoteKey => ({
  audience: "client",
  caps: ["read", "operate"],
  kind: "bearer",
  createdAt: 1,
  lastUsedAt: null,
  revokedAt: null,
  createdBy: "local",
  webhookUrl: null,
  events: null,
  ...over,
});

const requests: { env: string; method: string; params: unknown }[] = [];
let answers: Record<string, unknown> = {};

/** A computer as a page sees it: its own link, answering from `answers`; `may` false for anything but reading. */
/** Whoever waits for a computer's link to open again: a test opens it by calling them. */
const openers = new Set<() => void>();

function hostOf(env: string, name: string, admin = true): Host {
  const request = <T,>(method: string, params: unknown = {}): Promise<T> => {
    requests.push({ env, method, params });
    const answer = answers[`${env}:${method}`] ?? answers[method];
    // A computer that does not drain before its updates answers the drain's read as a Docket from before it does.
    if (answer === undefined && method === "drain.settings") return Promise.reject(new Error(`unknown method: ${method}`));
    return answer === undefined ? Promise.reject(new Error(`no ${method}`)) : Promise.resolve((typeof answer === "function" ? answer(params) : answer) as T);
  };
  const onOpen = (listener: () => void): (() => void) => {
    openers.add(listener);
    return () => openers.delete(listener);
  };
  const link = { environmentId: env, connected: true, onOpen, onPush: () => () => {}, request } as unknown as Link;
  return {
    environmentId: env,
    link,
    connected: true,
    name: { name, own: env === "local" },
    may: (method) => admin || ["admission.get", "attachment.settings", "limits.settings", "doctor.get", "userServers.get"].includes(method),
    request,
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

afterEach(() => {
  cleanup();
  openers.clear();
  requests.length = 0;
  confirms.length = 0;
  opened.length = 0;
  confirmAnswer = true;
  answers = {};
});

describe("Before an update of a computer", () => {
  it("shows the two drain rows on a computer that drains, saves a change there, and none on one that does not", async () => {
    answers = {
      "admission.get": admission(),
      "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
      "drain.settings": { windowMinutes: 5, ceilingMinutes: 20, applies: true },
      "drain.settings.set": (params: { windowMinutes?: number }) => ({ windowMinutes: params.windowMinutes ?? 5, ceilingMinutes: 20, applies: true }),
    };
    const view = render(<ThreadsRows host={hostOf("env_box", "the box")} rows="pc" />);
    const window = await screen.findByLabelText("Let threads finish before an update");
    expect(screen.getByLabelText("Wait for a gate or a release before an update")).toBeTruthy();
    fireEvent.change(window, { target: { value: "0" } });
    fireEvent.blur(window);
    await waitFor(() => expect(requests.some((r) => r.method === "drain.settings.set" && (r.params as { windowMinutes?: number }).windowMinutes === 0)).toBe(true));
    view.unmount();
    answers["drain.settings"] = { windowMinutes: 5, ceilingMinutes: 20, applies: false };
    render(<ThreadsRows host={hostOf("env_mac", "Mac mini")} rows="pc" />);
    await screen.findByText(/Threads at once/);
    expect(screen.queryByLabelText("Let threads finish before an update")).toBeNull();
  });
});

describe("Threads on a computer", () => {
  it("asks that computer for the three rows and saves a change there", async () => {
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
      "admission.set": (params: { cap: number }) => admission({ pinned: params.cap, cap: params.cap }),
    };
    render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(screen.getByText("Threads on the box")).toBeTruthy();
    expect(screen.getByText("118 of 120 running, 7 waiting, the default")).toBeTruthy();
    expect((screen.getByLabelText("Minutes before a thread is stuck") as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Largest attachment in MB") as HTMLInputElement).value).toBe("200");
    const field = screen.getByLabelText("Threads at once") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "90" } });
    fireEvent.blur(field);
    await flush();
    expect(requests.filter((r) => r.method === "admission.set")).toEqual([{ env: "env_box", method: "admission.set", params: { cap: 90 } }]);
    expect(requests.every((r) => r.env === "env_box")).toBe(true);
    expect(screen.getByText("Saved")).toBeTruthy();
    // Pinned: Use default goes back to it.
    expect(screen.getByText("Use default")).toBeTruthy();
  });

  it("puts a refused value back and says why under the row", async () => {
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
      "remote.settings.set": () => {
        throw new Error("refused: stuckMinutes must be under a day");
      },
    };
    render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    const field = screen.getByLabelText("Minutes before a thread is stuck") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "30" } });
    fireEvent.blur(field);
    await flush();
    expect(field.value).toBe("10");
    expect(screen.getByText("StuckMinutes must be under a day")).toBeTruthy();
  });

  it("shows read-only values and who can change them, and leaves out the stuck time such a key cannot read", async () => {
    answers = { "admission.get": admission({ running: 2, cap: 6, queued: 0 }), "attachment.settings": { maxBytes: 200 * 1024 * 1024 } };
    const { container } = render(<ThreadsRows host={hostOf("env_pc", "PURDUE-LT", false)} rows="pc" />);
    await flush();
    expect(container.querySelector("input")).toBeNull();
    expect(screen.getByText("2 of 6 running, the default")).toBeTruthy();
    expect(screen.getByText("Changed from a computer that manages PURDUE-LT.")).toBeTruthy();
    expect(requests.some((r) => r.method === "remote.status")).toBe(false);
    expect(container.querySelector("[data-setting='pc.stuck']")).toBeNull();
    expect(container.textContent).not.toContain("Hidden");
  });

  it("draws the two usage-limit switches from that computer's own answer and saves a flip there", async () => {
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
      "limits.settings": { resume: true, fableFallback: true },
      "limits.settings.set": (params: { fableFallback?: boolean }) => ({ resume: true, fableFallback: params.fableFallback ?? true }),
    };
    const { container } = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(container.querySelector("[data-setting='pc.resume']")?.textContent).toContain("Up to 3 times in 12 hours");
    const resume = screen.getByLabelText("Resume after a usage limit or a dropped turn");
    const fallback = screen.getByLabelText("Switch to Opus 5.5 when Fable runs out");
    expect(resume.getAttribute("aria-checked")).toBe("true");
    expect(fallback.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(fallback);
    await flush();
    expect(requests.filter((r) => r.method === "limits.settings.set")).toEqual([{ env: "env_box", method: "limits.settings.set", params: { fableFallback: false } }]);
    expect(screen.getByLabelText("Switch to Opus 5.5 when Fable runs out").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("draws the switch back to Fable from a computer that knows it, and saves a flip there", async () => {
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
      "limits.settings": { resume: true, fableFallback: true, fableReturn: true },
      "limits.settings.set": (params: { fableReturn?: boolean }) => ({ resume: true, fableFallback: true, fableReturn: params.fableReturn ?? true }),
    };
    const { container, unmount } = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    const back = screen.getByLabelText("Switch back to Fable when it has room");
    expect(container.querySelector("[data-setting='pc.fableReturn']")).not.toBeNull();
    expect(back.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(back);
    await flush();
    expect(requests.filter((r) => r.method === "limits.settings.set")).toEqual([{ env: "env_box", method: "limits.settings.set", params: { fableReturn: false } }]);
    expect(screen.getByLabelText("Switch back to Fable when it has room").getAttribute("aria-checked")).toBe("false");
    unmount();
    // A computer on a Docket from before the switch sends none: no row.
    answers = { ...answers, "limits.settings": { resume: true, fableFallback: true } };
    const older = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(older.container.querySelector("[data-setting='pc.fableFallback']")).not.toBeNull();
    expect(older.container.querySelector("[data-setting='pc.fableReturn']")).toBeNull();
  });

  it("says On or Off to a key that may not change the switches, and leaves them out on a computer that cannot answer", async () => {
    answers = { "admission.get": admission({ running: 2, cap: 6, queued: 0 }), "attachment.settings": { maxBytes: 1 }, "limits.settings": { resume: true, fableFallback: false } };
    const first = render(<ThreadsRows host={hostOf("env_pc", "PURDUE-LT", false)} rows="pc" />);
    await flush();
    expect(first.container.querySelector("[data-setting='pc.resume']")?.textContent).toContain("On");
    expect(first.container.querySelector("[data-setting='pc.fableFallback']")?.textContent).toContain("Off");
    expect(first.container.querySelector("[role='switch']")).toBeNull();
    first.unmount();
    // A Docket from before these rows does not know the method.
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 1 },
      "limits.settings": () => Promise.reject(new Error("unknown method: limits.settings")),
    };
    const older = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(older.container.querySelector("[data-setting='pc.attachment']")).not.toBeNull();
    expect(older.container.querySelector("[data-setting='pc.resume']")).toBeNull();
    expect(older.container.querySelector("[data-setting='pc.fableFallback']")).toBeNull();
    expect(older.container.textContent).not.toContain("Retry");
  });

  it("says a failed read of the switches with Retry, never as a computer without them", async () => {
    answers = {
      "admission.get": admission(),
      "remote.status": status(),
      "attachment.settings": { maxBytes: 1 },
      "limits.settings": () => Promise.reject(new Error("request timed out")),
    };
    const { container } = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(container.querySelector("[data-setting='pc.resume']")).toBeNull();
    expect(screen.getByText("Retry")).toBeTruthy();
    answers = { ...answers, "limits.settings": { resume: true, fableFallback: true } };
    fireEvent.click(screen.getByText("Retry"));
    await flush();
    expect(container.querySelector("[data-setting='pc.resume']")).not.toBeNull();
  });

  it("ends the three number fields on one right edge: each has a 24px unit column after it, Threads at once's empty", async () => {
    answers = { "admission.get": admission(), "remote.status": status(), "attachment.settings": { maxBytes: 200 * 1024 * 1024 } };
    render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    for (const label of ["Threads at once", "Minutes before a thread is stuck", "Largest attachment in MB"]) {
      const after = screen.getByLabelText(label).nextElementSibling as HTMLElement;
      expect(after.hasAttribute("data-unit"), label).toBe(true);
      expect(after.className.split(" "), label).toEqual(expect.arrayContaining(["w-6", "shrink-0"]));
    }
    expect(screen.getByLabelText("Threads at once").nextElementSibling!.textContent).toBe("");
    expect(screen.getByLabelText("Minutes before a thread is stuck").nextElementSibling!.textContent).toBe("min");
  });

  it("waits in the fields' shape: each field's bone ends where the field lands, before its unit column", async () => {
    answers = { "admission.get": () => new Promise(() => {}), "remote.status": status(), "attachment.settings": { maxBytes: 1 } };
    const { container, unmount } = render(<ThreadsRows host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    const bones = [...container.querySelectorAll<HTMLElement>("[data-slot=page-row-skeleton] [data-skeleton-control]")];
    expect(bones).toHaveLength(3);
    for (const bone of bones) expect(bone.className.split(" ")).toEqual(expect.arrayContaining(["w-20", "me-8"]));
    unmount();
    // A key that may only read sees words on the column's edge: its bones end there.
    render(<ThreadsRows host={hostOf("env_pc", "PURDUE-LT", false)} rows="pc" />);
    await flush();
    for (const bone of document.querySelectorAll<HTMLElement>("[data-slot=page-row-skeleton] [data-skeleton-control]")) expect(bone.className).not.toContain("me-8");
  });

  it("says a read-only key's values in the one 12px form, numbers in tabular figures", async () => {
    answers = { "admission.get": admission({ running: 2, cap: 6, queued: 0 }), "attachment.settings": { maxBytes: 200 * 1024 * 1024 }, "limits.settings": { resume: true, fableFallback: false } };
    const { container } = render(<ThreadsRows host={hostOf("env_pc", "PURDUE-LT", false)} rows="pc" />);
    await flush();
    const words = [...container.querySelectorAll<HTMLElement>("[data-value-words]")];
    // Each ends on the column's edge: a number's unit is in its words, with no empty unit column after it.
    expect(words.map((w) => w.textContent)).toEqual(["6", "200 MB", "On", "Off"]);
    expect(container.querySelector("[data-unit]")).toBeNull();
    for (const w of words) expect(w.className).toContain("text-xs");
    expect(container.querySelector("[data-slot=item-actions] span.text-sm")).toBeNull();
    expect(words[0].className).toContain("tabular-nums");
  });

  it("is this Mac's page's first section under no heading", async () => {
    answers = { "admission.get": admission({ running: 2, cap: 8, queued: 0 }), "remote.status": status(), "attachment.settings": { maxBytes: 1 } };
    const { container } = render(<ThreadsRows host={hostOf("local", "MacBook Pro")} rows="here" />);
    await flush();
    expect(container.querySelector("[data-setting='here.atOnce']")).not.toBeNull();
    expect(screen.queryByText(/Threads on/)).toBeNull();
  });
});

describe("a page about one computer", () => {
  it("says once that the computer did not answer, with one Retry, and draws no section under it", async () => {
    answers = {};
    const { container } = render(
      <ComputerGate host={hostOf("env_box", "The box")}>
        <div data-section="" />
      </ComputerGate>,
    );
    await flush();
    expect(container.querySelectorAll("[data-read-failure]")).toHaveLength(1);
    expect(container.querySelector("[data-section]")).toBeNull();
  });

  it("draws its sections while its read is out and once it answers", async () => {
    answers = { "admission.get": admission() };
    const { container } = render(
      <ComputerGate host={hostOf("env_box", "The box")}>
        <div data-section="" />
      </ComputerGate>,
    );
    expect(container.querySelector("[data-section]")).not.toBeNull();
    await flush();
    expect(container.querySelector("[data-section]")).not.toBeNull();
  });
});

describe("His own MCP servers", () => {
  const WORKSPACES = [
    { id: "w1", name: "Docket" },
    { id: "w2", name: "LifeOS" },
  ];
  const servers = (rule: "all" | string[] = []) => ({
    servers: [
      { name: "convex", apps: ["claude", "codex"], missing: false, rule },
      { name: "node_repl", apps: ["claude"], missing: true, rule: [] },
    ],
    workspaces: WORKSPACES,
  });

  it("says where a server starts in one word or name", () => {
    expect(ruleWords("all", WORKSPACES)).toBe("Every workspace");
    expect(ruleWords([], WORKSPACES)).toBe("Off");
    expect(ruleWords(["w2"], WORKSPACES)).toBe("LifeOS");
    expect(ruleWords(["w1", "w2"], WORKSPACES)).toBe("2 workspaces");
  });

  it("ticks and clears one workspace, and clearing one under Every workspace names the rest", () => {
    expect(ruleWith([], WORKSPACES, "w2", true)).toEqual(["w2"]);
    expect(ruleWith(["w1", "w2"], WORKSPACES, "w1", false)).toEqual(["w2"]);
    expect(ruleWith("all", WORKSPACES, "w1", false)).toEqual(["w2"]);
  });

  it("lists that computer's servers, saves a workspace's tick there, and offers no choice for one whose program it lacks", async () => {
    answers = { "userServers.get": servers(), "userServers.set": (params: { rule: "all" | string[] }) => servers(params.rule) };
    const { container } = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(container.querySelector("[data-setting='pc.servers']")?.textContent).toContain("Your MCP servers");
    const convex = container.querySelector("[data-user-server=convex]")!;
    expect(convex.textContent).toContain("Claude Code and Codex");
    // An argument can hold a key: no command line is shown.
    expect(container.textContent).not.toContain("npx");
    expect(convex.querySelector("button")?.textContent).toBe("Off");
    const absent = container.querySelector("[data-user-server=node_repl]")!;
    expect(absent.textContent).toContain("Not on the box");
    // In the one 12px form every value said as words takes, under the row's 13px name.
    expect(absent.querySelector("[data-value-words]")?.className).toContain("text-xs");
    expect(absent.querySelector("button")).toBeNull();
    fireEvent.click(convex.querySelector("button")!);
    await flush();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "LifeOS" }));
    await flush();
    expect(requests.filter((r) => r.method === "userServers.set")).toEqual([{ env: "env_box", method: "userServers.set", params: { name: "convex", rule: ["w2"] } }]);
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("LifeOS");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Every workspace" }));
    await flush();
    expect(requests.at(-1)).toEqual({ env: "env_box", method: "userServers.set", params: { name: "convex", rule: "all" } });
  });

  it("builds a second tick on the first when the computer has not answered yet", async () => {
    const waiting: (() => void)[] = [];
    answers = {
      "userServers.get": servers(),
      "userServers.set": (params: { rule: "all" | string[] }) => new Promise((done) => waiting.push(() => done(servers(params.rule)))),
    };
    const { container } = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    fireEvent.click(container.querySelector("[data-user-server=convex] button")!);
    await flush();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Docket" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "LifeOS" }));
    await flush();
    expect(requests.filter((r) => r.method === "userServers.set").map((r) => (r.params as { rule: unknown }).rule)).toEqual([["w1"], ["w1", "w2"]]);
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("2 workspaces");
    for (const answer of waiting) answer();
    await flush();
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("2 workspaces");
  });

  it("keeps a first tick the computer confirmed when the second fails, and reads the computer again after a write whose answer was lost (C R5-S4)", async () => {
    const waiting: ((ok: boolean) => void)[] = [];
    let stored: "all" | string[] = [];
    answers = {
      "userServers.get": () => servers(stored),
      "userServers.set": (params: { rule: "all" | string[] }) =>
        new Promise((done, fail) =>
          waiting.push((ok) => {
            // The computer takes the write either way; only the answer is lost.
            stored = params.rule;
            if (ok) done(servers(params.rule));
            else fail(new Error("The link to The box dropped"));
          }),
        ),
    };
    const { container } = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    fireEvent.click(container.querySelector("[data-user-server=convex] button")!);
    await flush();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Docket" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "LifeOS" }));
    await flush();
    const reads = requests.filter((r) => r.method === "userServers.get").length;
    waiting[0](true);
    waiting[1](false);
    await flush();
    // Read again: the box holds the second write, so the row says so, not the rule from before either tick.
    expect(requests.filter((r) => r.method === "userServers.get").length).toBe(reads + 1);
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("2 workspaces");
  });

  it("keeps reading the computer after a lost write until a read answers, across a second drop (C R6-S3)", async () => {
    let stored: "all" | string[] = [];
    let readsFail = 0;
    answers = {
      "userServers.get": () => (readsFail-- > 0 ? Promise.reject(new Error("The link to The box dropped")) : servers(stored)),
      "userServers.set": (params: { rule: "all" | string[] }) => {
        stored = params.rule;
        return Promise.reject(new Error("The link to The box dropped"));
      },
    };
    const { container } = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    // The first read after the lost write fails too.
    readsFail = 1;
    fireEvent.click(container.querySelector("[data-user-server=convex] button")!);
    await flush();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Docket" }));
    await flush();
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("Off");
    // The link opens again: the computer is read again and the row says what it holds.
    for (const open of [...openers]) open();
    await flush();
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("Docket");
  });

  it("a first tick's answer does not end the doubt a lost second write began: only a read after it does (C R7-S2)", async () => {
    const waiting: ((ok: boolean) => void)[] = [];
    let stored: "all" | string[] = [];
    let readsFail = 0;
    answers = {
      "userServers.get": () => (readsFail-- > 0 ? Promise.reject(new Error("The link to The box dropped")) : servers(stored)),
      "userServers.set": (params: { rule: "all" | string[] }) =>
        new Promise((done, fail) =>
          waiting.push((ok) => {
            stored = params.rule;
            if (ok) done(servers(params.rule));
            else fail(new Error("The link to The box dropped"));
          }),
        ),
    };
    const { container } = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    fireEvent.click(container.querySelector("[data-user-server=convex] button")!);
    await flush();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Docket" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "LifeOS" }));
    await flush();
    // The first write's answer lands; the second write's answer is lost, and so is the read that follows it.
    waiting[0](true);
    await flush();
    readsFail = 1;
    waiting[1](false);
    await flush();
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("Docket");
    // The link opens again: the doubt still stands, so the computer is read and the row says what it holds.
    for (const open of [...openers]) open();
    await flush();
    expect(container.querySelector("[data-user-server=convex] button")?.textContent).toBe("2 workspaces");
  });

  it("is words for a key that may only read, and absent on a computer that does not know the method", async () => {
    answers = { "userServers.get": servers(["w1", "w2"]) };
    const { container } = render(<UserServers host={hostOf("env_box", "The box", false)} rows="pc" />);
    await flush();
    expect(container.querySelector("[data-user-server=convex]")?.textContent).toContain("2 workspaces");
    expect(container.querySelector("[data-user-server=convex] button")).toBeNull();
    expect(container.querySelector("[data-user-server=convex] [data-value-words]")?.textContent).toBe("2 workspaces");
    cleanup();
    answers = { "userServers.get": () => Promise.reject(new Error("unknown method: userServers.get")) };
    const old = render(<UserServers host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(old.container.querySelector("[data-setting]")).toBeNull();
  });

  it("says None on a computer whose setup names no such server", async () => {
    answers = { "userServers.get": { servers: [], workspaces: WORKSPACES } };
    const { container } = render(<UserServers host={hostOf("local", "MacBook Pro")} rows="here" />);
    await flush();
    expect(container.querySelector("[data-setting='here.servers']")?.textContent).toContain("None");
  });
});

describe("Agent apps", () => {
  it("says each app's version, and offers Update and Install from any window that may ask that computer (K2)", async () => {
    const plan = { installer: "npm", behind: true, newest: "0.171.0", canUpdate: true, command: "npm install -g x" } as const;
    answers = {
      "doctor.get": { claude: { found: true, version: "2.1.263 (Claude Code)", update: { ...plan, behind: false, newest: "2.1.263" } }, codex: { found: true, version: "codex-cli 0.162.1", update: plan } },
      "antigravity.path": { setting: null, using: { path: "/home/a/.local/bin/agy", version: "1.5.26" } },
      "providers.update": { found: true, version: "codex-cli 0.171.0", update: { ...plan, behind: false } },
      "providers.install": { found: true, version: "Muse Code 1.4.30" },
    };
    const { container } = render(<AgentApps host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(screen.getByText("2.1.263")).toBeTruthy();
    expect(screen.getByText("0.162.1 → 0.171.0")).toBeTruthy();
    // The box's page in another window updates it there.
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await flush();
    expect(requests.filter((r) => r.method === "providers.update")).toEqual([{ env: "env_box", method: "providers.update", params: { provider: "codex" } }]);
    expect(screen.getByText("0.171.0")).toBeTruthy();
    // The apps it lacks are one row; its sheet installs each one the host has an installer for.
    expect(container.querySelector("[data-agent-app=muse]")).toBeNull();
    expect(container.querySelector("[data-setting='pc.install']")?.textContent).toContain("7 more you can install");
    fireEvent.click(screen.getByRole("button", { name: "Agent apps you can install" }));
    await flush();
    const muse = document.querySelector("[data-install-sheet] [data-agent-app=muse]")!;
    expect(document.querySelector("[data-install-sheet]")?.textContent).not.toContain("curl");
    fireEvent.click(within(muse as HTMLElement).getByRole("button", { name: "Install" }));
    await flush();
    expect(requests.filter((r) => r.method === "providers.install")).toEqual([{ env: "env_box", method: "providers.install", params: { provider: "muse" } }]);
    // Installed, it leaves the sheet and has its row.
    expect(document.querySelector("[data-install-sheet] [data-agent-app=muse]")).toBeNull();
    expect(container.querySelector("[data-setting='pc.install']")?.textContent).toContain("6 more you can install");
  });

  it("puts the commands behind Copy where this window may not ask that computer", async () => {
    const plan = { installer: "npm", behind: true, newest: "0.171.0", canUpdate: true, command: "npm install -g @openai/codex@0.171.0" } as const;
    answers = { "doctor.get": { codex: { found: true, version: "codex-cli 0.162.1", update: plan } }, "antigravity.path": { setting: null } };
    render(<AgentApps host={hostOf("env_pc", "Purdue PC", false)} rows="pc" />);
    await flush();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(screen.getByLabelText("Copy the command that updates Codex")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Agent apps you can install" }));
    await flush();
    expect(document.querySelector("[data-install-sheet] [aria-label='Copy the command that installs Muse Code']")).not.toBeNull();
    expect(document.querySelector("[data-install-sheet] [data-agent-app=muse] button[aria-label]")?.textContent ?? "").not.toContain("Install");
  });

  it("on Windows says how many threads an update waits on, and Pause and update goes at once", async () => {
    const plan = { installer: "npm", behind: true, newest: "0.171.0", canUpdate: true, command: "npm install -g x", waitingOn: 2 } as const;
    answers = { "doctor.get": { codex: { found: true, version: "codex-cli 0.162.1", update: plan } }, "antigravity.path": { setting: null }, "providers.update": { found: true, version: "codex-cli 0.171.0", update: { ...plan, behind: false, waitingOn: undefined } } };
    render(<AgentApps host={hostOf("env_pc", "Gaming PC")} rows="pc" />);
    await flush();
    expect(screen.getByText("Updates when 2 threads finish")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause and update" }));
    await flush();
    expect(requests.filter((r) => r.method === "providers.update")).toEqual([{ env: "env_pc", method: "providers.update", params: { provider: "codex", when: "now" } }]);
    expect(screen.queryByText("Updates when 2 threads finish")).toBeNull();
  });

  it("lists Antigravity to install where agy is not found, with no app row of its own, and keeps the path agy is looked for at", async () => {
    let path: string | null = null;
    answers = {
      "doctor.get": { claude: { found: true, version: "2.1.263" }, antigravity: { found: false, error: "agy not found" } },
      "antigravity.path": () => ({ setting: path, ...(path ? { error: `agy not found at ${path}` } : {}) }),
      "antigravity.path.set": (params: { path: string | null }) => {
        path = params.path;
        return { setting: path, error: `agy not found at ${path}` };
      },
    };
    const { container } = render(<AgentApps host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    // Not offered there, so no app row of its own: one more to install, named as the CLI.
    expect(container.querySelector("[data-agent-app=antigravity]")).toBeNull();
    expect(container.querySelector("[data-setting='pc.install']")?.textContent).toContain("9 more you can install");
    // The path row: empty, the installer's place as its placeholder; a path he types is saved on that computer.
    const field = screen.getByRole("textbox", { name: "Path to agy" }) as HTMLInputElement;
    expect([field.value, field.placeholder]).toEqual(["", "~/.local/bin/agy"]);
    fireEvent.change(field, { target: { value: " /opt/agy " } });
    fireEvent.blur(field);
    await flush();
    expect(requests.filter((r) => r.method === "antigravity.path.set")).toEqual([{ env: "env_box", method: "antigravity.path.set", params: { path: "/opt/agy" } }]);
    expect(container.querySelector("[data-setting='pc.agyPath']")?.textContent).toContain("agy not found at /opt/agy");
    fireEvent.click(screen.getByRole("button", { name: "Agent apps you can install" }));
    await flush();
    const row = document.querySelector("[data-install-sheet] [data-agent-app=antigravity]")!;
    expect(row.textContent).toContain("Antigravity");
    // This window may ask the box: Docket runs Google's installer there.
    expect(within(row as HTMLElement).getByRole("button", { name: "Install" })).toBeTruthy();
  });

  it("gives Antigravity its PowerShell install line on Windows, and its curl line elsewhere", async () => {
    const { harnessInstallCommand } = await import("../../../lib/harness/availability");
    expect(harnessInstallCommand("antigravity", "win32")).toBe("irm https://antigravity.google/cli/install.ps1 | iex");
    expect(harnessInstallCommand("antigravity", "darwin")).toBe("curl -fsSL https://antigravity.google/cli/install.sh | bash");
    expect(harnessInstallCommand("muse", "win32")).toBe("curl -fsSL https://dev.meta.ai/install.sh | sh");
    // Each agent app's line is its maker's, from the shared table the host runs (K2).
    expect(harnessInstallCommand("claude", "win32")).toBe("irm https://claude.ai/install.ps1 | iex");
    expect(harnessInstallCommand("codex", "linux")).toBe("npm install -g @openai/codex");
  });

  it("words a version without the app's own name", () => {
    expect(versionWords("2.1.263 (Claude Code)")).toBe("2.1.263");
    expect(versionWords("codex-cli 0.153.4")).toBe("0.153.4");
  });
});

describe("Who can sign in", () => {
  it("lists keys, browsers and links in one list, and Remove… asks first, naming the last that can manage it", async () => {
    answers = {
      "remote.keys.list": [
        key({ id: "k1", name: "MacBook Pro", caps: ["read", "operate", "approve", "admin"], lastUsedAt: Date.now() - 60_000 }),
        key({ id: "k2", name: "grok", audience: "mcp" }),
      ],
      "remote.sessions.list": [],
      "remote.pairings.list": [{ id: "p1", name: "Landon's iPhone", audience: "client", caps: ["read", "operate", "approve"], createdAt: 1, expiresAt: Date.now() + 9 * 60_000, consumedAt: null, consumedBy: null }],
      "remote.keys.revoke": { ok: true },
      "remote.pairings.revoke": { ok: true },
    };
    render(<SignIns host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    expect(screen.getByText("Who can sign in to the box")).toBeTruthy();
    expect(screen.getByText("App, manages the box, used 1m ago")).toBeTruthy();
    expect(screen.getByText("Bot, runs threads, never used")).toBeTruthy();
    expect(screen.getByText(/Sign-in link, runs threads and approves, ends in 9:0\d|Sign-in link, runs threads and approves, ends in 8:5\d/)).toBeTruthy();
    fireEvent.click(document.querySelector("[data-sign-in=k1] button")!);
    await flush();
    // A full key may have made others: Remove offers to end them too (D1b), and Remove alone ends the key.
    expect(confirms[0]).toEqual(expect.objectContaining({ title: "Remove MacBook Pro?", body: "It must sign in again to come back. It is the last device that can manage the box.", other: "Remove with keys it made" }));
    expect(requests.filter((r) => r.method.endsWith("revoke"))).toEqual([{ env: "env_box", method: "remote.keys.revoke", params: { id: "k1" } }]);
    fireEvent.click(screen.getByText("Cancel the link"));
    await flush();
    expect(requests.filter((r) => r.method === "remote.pairings.revoke")).toEqual([{ env: "env_box", method: "remote.pairings.revoke", params: { id: "p1" } }]);
    fireEvent.click(screen.getByText("Add…"));
    expect(opened).toEqual([{ way: "device", computer: "env_box" }]);
  });

  it("ends a full key and every key it made with the second answer, and offers it for no other row (D1b)", async () => {
    answers = {
      "remote.keys.list": [key({ id: "k1", name: "MacBook Pro", caps: ["read", "operate", "approve", "admin"] }), key({ id: "k2", name: "iPhone", caps: ["read", "operate", "approve"] })],
      "remote.sessions.list": [],
      "remote.pairings.list": [],
      "remote.keys.revoke": { ok: true },
      "remote.keys.revokeWithMade": { revoked: ["k1"], kept: [] },
    };
    choiceAnswer = "other";
    try {
      render(<SignIns host={hostOf("env_box", "The box")} rows="pc" />);
      await flush();
      fireEvent.click(document.querySelector("[data-sign-in=k1] button")!);
      await flush();
      expect(requests.filter((r) => r.method.startsWith("remote.keys.revoke"))).toEqual([{ env: "env_box", method: "remote.keys.revokeWithMade", params: { id: "k1" } }]);
      fireEvent.click(document.querySelector("[data-sign-in=k2] button")!);
      await flush();
      expect(confirms[1]).not.toHaveProperty("other");
    } finally {
      choiceAnswer = "action";
    }
  });

  it("marks this window's own key, and says this window loses the computer when it is removed", async () => {
    const { registry } = await import("../../../lib/connection");
    const { IDLE_STATUS } = await import("../../../lib/connection/types");
    const was = registry.statusOf;
    const mine = { ...IDLE_STATUS, transport: "open" as const, lastHello: { environmentId: "env_box", contract: 1, caps: ["admin" as const], key: { id: "k1", name: "MacBook Pro" } } };
    Object.assign(registry, { statusOf: (id: string) => (id === "env_box" ? mine : was.call(registry, id)) });
    answers = {
      "remote.keys.list": [key({ id: "k1", name: "MacBook Pro", caps: ["read", "operate", "approve", "admin"] }), key({ id: "k2", name: "iPhone", caps: ["read", "operate", "approve", "admin"] })],
      "remote.sessions.list": [],
      "remote.pairings.list": [],
      "remote.keys.revoke": { ok: true },
    };
    try {
      render(<SignIns host={hostOf("env_box", "The box")} rows="pc" />);
      await flush();
      expect(document.querySelector("[data-sign-in=k1]")?.hasAttribute("data-own")).toBe(true);
      // The title is the name alone; "This Mac" leads the line under it, in the kind word's place ("Computer").
      const mine = document.querySelector<HTMLElement>("[data-sign-in=k1]")!;
      expect(mine.querySelector("[data-slot=item-title]")!.textContent).toBe("MacBook Pro");
      const line = mine.querySelector("[data-slot=item-description]")!;
      expect(line.textContent).toMatch(/^This Mac, manages the box, /);
      expect(line.firstElementChild!.hasAttribute("data-own-marker")).toBe(true);
      expect(line.textContent).not.toContain("Computer");
      // Every other row keeps its kind word.
      expect(document.querySelector("[data-sign-in=k2] [data-slot=item-description]")!.textContent).toMatch(/^(Phone|Computer|App), /);
      expect(document.querySelector("[data-sign-in=k2]")?.hasAttribute("data-own")).toBe(false);
      fireEvent.click(document.querySelector("[data-sign-in=k1] button")!);
      await flush();
      expect(confirms.at(-1)).toEqual(expect.objectContaining({ title: "Remove MacBook Pro?", body: "This Mac loses the box until it signs in again." }));
    } finally {
      Object.assign(registry, { statusOf: was });
    }
  });

  it("keeps a device he chose to keep", async () => {
    confirmAnswer = false;
    answers = { "remote.keys.list": [key({ id: "k1", name: "iPhone" })], "remote.sessions.list": [], "remote.pairings.list": [] };
    render(<SignIns host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    fireEvent.click(screen.getByText("Remove…"));
    await flush();
    expect(requests.some((r) => r.method.endsWith("revoke"))).toBe(false);
  });

  it("tells a key that may not manage the computer who can, and asks for no list", async () => {
    render(<SignIns host={hostOf("env_box", "The box", false)} rows="pc" />);
    await flush();
    expect(screen.getByText("Changed from a computer that manages the box.")).toBeTruthy();
    expect(screen.queryByText("Add…")).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe("Advanced", () => {
  it("asks first before turning off the listener a page reaches the computer by", async () => {
    answers = { "remote.status": status(), "remote.settings.set": (patch: Partial<RemoteStatus>) => status(patch) };
    render(<Advanced host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    fireEvent.click(screen.getByLabelText("Let other devices reach the box"));
    await flush();
    expect(confirms[0]).toEqual(expect.objectContaining({ title: "Stop other devices reaching the box?", body: "This page loses the computer until it can be reached again." }));
    expect(requests.filter((r) => r.method === "remote.settings.set")).toEqual([{ env: "env_box", method: "remote.settings.set", params: { enabled: false } }]);
  });

  it("moves no port he chose to keep", async () => {
    confirmAnswer = false;
    answers = { "remote.status": status() };
    render(<Advanced host={hostOf("env_box", "The box")} rows="pc" />);
    await flush();
    const field = screen.getByLabelText("Port") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "8000" } });
    fireEvent.blur(field);
    await flush();
    expect(confirms).toHaveLength(1);
    expect(field.value).toBe("7677");
    expect(requests.some((r) => r.method === "remote.settings.set")).toBe(false);
  });

  it("changes this Mac's own listener without asking: its page does not go through it", async () => {
    answers = { "remote.status": status({ environmentId: "env_mac" }), "remote.settings.set": (patch: Partial<RemoteStatus>) => status(patch) };
    render(<Advanced host={hostOf("local", "MacBook Pro")} rows="sharing" />);
    await flush();
    fireEvent.click(screen.getByLabelText("Let other devices reach this Mac"));
    await flush();
    expect(confirms).toEqual([]);
    expect(requests.filter((r) => r.method === "remote.settings.set")).toHaveLength(1);
  });
});

describe("this window's own sign-in", () => {
  it("is the key it signed in with, or for a browser the newest session on that key", async () => {
    const { signInsOf } = await import("./words");
    const session = (id: string, lastSeenAt: number) => ({ id, keyId: "kb", keyName: "PURDUE-LT", caps: ["read" as const], userAgent: "Chrome/131.0", createdAt: 1, lastSeenAt, expiresAt: 9e12 });
    const rows = signInsOf({ keys: [key({ id: "k1", name: "MacBook Pro" })], sessions: [session("s1", 10), session("s2", 20)], pairings: [] }, "the box", 100, "kb");
    expect(rows.filter((r) => r.kind !== "link" && r.own).map((r) => r.id)).toEqual(["s2"]);
    expect(signInsOf({ keys: [key({ id: "k1", name: "MacBook Pro" })], sessions: [], pairings: [] }, "the box", 100, "k1")[0]).toEqual(expect.objectContaining({ own: true }));
  });
});
