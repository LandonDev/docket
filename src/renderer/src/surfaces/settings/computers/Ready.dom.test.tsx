// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Readiness } from "@server/shared/readiness";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import { Ready, readyMark } from "./Ready";

/**
 * Ready for work (shared/readiness.ts): a row a check with its mark and one line; a fix offered only where this key
 * may send it, which reads the rows again once done; the keeper's row, held by its own switch, never drawn twice; and
 * no section for a key that may not read it or a computer from before the read.
 */

const READINESS: Readiness = {
  platform: "darwin",
  at: 0,
  rows: [
    { check: "keeper", title: "Kept running", state: "ready", line: "Opens at login and comes back after a crash", elsewhere: true },
    { check: "sleep", title: "Sleep", state: "ready", line: "Never sleeps" },
    { check: "fileVault", title: "FileVault", state: "none", word: "On", line: "A restart waits for its password" },
    { check: "ghAuth", title: "GitHub sign-in", state: "needs", line: "Run gh auth login there: it shows a code to type in any browser" },
    { check: "checkouts", title: "Checkouts", state: "needs", line: "2 linked projects with none here", fix: { method: "project.cloneAll", params: { projects: [] }, label: "Clone all" } },
  ],
};

function hostOf({ may = () => true, answer = async () => READINESS }: { may?: (method: string) => boolean; answer?: (method: string, params?: unknown) => Promise<unknown> } = {}) {
  const calls: { method: string; params: unknown }[] = [];
  const request = <T,>(method: string, params?: unknown): Promise<T> => {
    calls.push({ method, params });
    return answer(method, params) as Promise<T>;
  };
  const link = { environmentId: "env_mini", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  const host: Host = { environmentId: "env_mini", link, connected: true, name: { name: "Mac mini", own: false }, may, request };
  return { host, calls };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

afterEach(cleanup);

describe("Ready for work", () => {
  it("draws each row that is not ready with its mark and line, and leaves out the row another section holds", async () => {
    const { host } = hostOf();
    render(<Ready host={host} rows="pc" />);
    await flush();
    expect(screen.getByText("Ready for work")).toBeTruthy();
    expect([...document.querySelectorAll("[data-ready]")].map((el) => el.getAttribute("data-ready"))).toEqual(["fileVault", "ghAuth", "checkouts"]);
    const row = document.querySelector("[data-ready=fileVault]") as HTMLElement;
    expect(row.textContent).toContain("On");
    expect(row.textContent).toContain("A restart waits for its password");
    expect((document.querySelector("[data-ready=ghAuth]") as HTMLElement).textContent).toContain("Needs you");
    expect(document.querySelector("[data-ready=ghAuth] button")).toBeNull();
  });

  it("keeps what is ready behind one row whose sheet lists it", async () => {
    const { host } = hostOf();
    render(<Ready host={host} rows="pc" />);
    await flush();
    const row = document.querySelector('[data-setting="pc.readyAll"]') as HTMLElement;
    expect(row.textContent).toContain("1 check ready");
    fireEvent.click(screen.getByRole("button", { name: "Checks that are ready" }));
    await flush();
    const sheet = document.querySelector("[data-ready-sheet]") as HTMLElement;
    expect([...sheet.querySelectorAll("[data-ready]")].map((el) => el.getAttribute("data-ready"))).toEqual(["sleep"]);
    expect(sheet.textContent).toContain("Never sleeps");
  });

  it("repairs git without opening a code card and reports a setup failure", async () => {
    const rows = [{ check: "ghAuth", title: "GitHub sign-in", state: "needs", line: "Signed in, but git cannot use it yet", fix: { method: "host.gh.login", params: {}, label: "Set up git", setupGit: true } }];
    const { host, calls } = hostOf({ answer: async (method) => method === "host.readiness" ? { ...READINESS, rows } : { state: "done", gitSetupFailed: true } });
    render(<Ready host={host} rows="pc" />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Set up git" }));
    await flush();
    expect(calls.map(c => c.method)).toEqual(["host.readiness", "host.gh.login", "host.readiness"]);
    expect(document.querySelector("[data-gh-sign-in]")).toBeNull();
    expect(document.body.textContent).toContain("Git setup failed");
  });

  it("holds Clone all until the batch ends, shows each failure and reads again", async () => {
    let finish!: (answer: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const { host, calls } = hostOf({ answer: async method => method === "host.readiness" ? READINESS : pending });
    render(<Ready host={host} rows="pc" />);
    await flush();
    const button = screen.getByRole("button", { name: "Clone all" });
    fireEvent.click(button);
    await flush();
    expect(button.hasAttribute("disabled")).toBe(true);
    finish({ results: [{ note: "Alpha needs GitHub sign-in" }, { note: "Beta needs space" }, { cwd: "/gamma", note: "cloned Gamma" }] });
    await flush();
    expect(document.body.textContent).toContain("Alpha needs GitHub sign-in");
    expect(document.body.textContent).toContain("Beta needs space");
    expect(document.body.textContent).not.toContain("cloned Gamma");
    expect(calls.map(c => c.method)).toEqual(["host.readiness", "project.cloneAll", "host.readiness"]);
  });

  it("runs a fix this key may send, then reads again", async () => {
    const { host, calls } = hostOf({ answer: async (method) => (method === "host.readiness" ? READINESS : { results: [] }) });
    render(<Ready host={host} rows="pc" />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Clone all" }));
    await flush();
    expect(calls.map((c) => c.method)).toEqual(["host.readiness", "project.cloneAll", "host.readiness"]);
    expect(calls[1]!.params).toEqual({ projects: [] });
  });

  it("offers no fix a key may not send, and says a refusal under its row", async () => {
    const refused = hostOf({ may: (method) => method !== "project.cloneAll" });
    render(<Ready host={refused.host} rows="pc" />);
    await flush();
    expect(screen.queryByRole("button", { name: "Clone all" })).toBeNull();
    cleanup();
    const failing = hostOf({ answer: async (method) => (method === "host.readiness" ? READINESS : Promise.reject(new Error("forbidden: project.cloneAll needs operate"))) });
    render(<Ready host={failing.host} rows="pc" />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Clone all" }));
    await flush();
    expect((document.querySelector("[data-ready=checkouts]") as HTMLElement).textContent).toMatch(/operate/);
  });

  it("has no section for a key that may not read it, or a computer from before the read", async () => {
    const { host, calls } = hostOf({ may: () => false });
    const { container } = render(<Ready host={host} rows="pc" />);
    await flush();
    expect(calls).toEqual([]);
    expect(container.textContent).toBe("");
    cleanup();
    const old = hostOf({ answer: async () => Promise.reject(new Error("unknown method host.readiness")) });
    const second = render(<Ready host={old.host} rows="pc" />);
    await flush();
    expect(second.container.textContent).toBe("");
  });

  it("draws a managed computer's administrator first and its fixes as words, and the box's VM rows as its own, with no change to the page", async () => {
    const managed: Readiness = {
      platform: "win32",
      at: 0,
      rows: [
        { check: "managed", title: "Managed by Purdue", state: "none", word: "Managed", line: "Its administrators set its policies, so each fix is made there" },
        { check: "checkouts", title: "Checkouts", state: "needs", line: "2 linked projects with none here: clone them from Settings on that computer" },
      ],
    };
    const pc = hostOf({ answer: async () => managed });
    render(<Ready host={pc.host} rows="pc" />);
    await flush();
    expect([...document.querySelectorAll("[data-ready]")].map((el) => el.getAttribute("data-ready"))).toEqual(["managed", "checkouts"]);
    expect((document.querySelector("[data-ready=managed]") as HTMLElement).textContent).toContain("Managed by Purdue");
    expect(screen.queryByRole("button", { name: "Clone all" })).toBeNull();
    cleanup();
    const box: Readiness = {
      platform: "box",
      at: 0,
      rows: [
        { check: "service", title: "Service", state: "ready", line: "temp-code.service comes back after a crash" },
        { check: "vm", title: "Windows VM", state: "ready", line: "Asleep: a Work thread wakes it" },
        { check: "vmPoints", title: "Windows VM's restore points", state: "none", word: "None", line: "Save one while it sleeps: Settings → Work" },
      ],
    };
    render(<Ready host={hostOf({ answer: async () => box }).host} rows="pc" />);
    await flush();
    expect((document.querySelector("[data-ready=vmPoints]") as HTMLElement).textContent).toContain("Save one while it sleeps");
    expect((document.querySelector('[data-setting="pc.readyAll"]') as HTMLElement).textContent).toContain("2 checks ready");
  });

  it("marks a fact with its own word and an unread check as not checked", () => {
    expect(readyMark({ state: "none", word: "Not installed" })).toEqual({ state: "idle", word: "Not installed" });
    expect(readyMark({ state: "unknown" })).toEqual({ state: "failed", word: "Not checked" });
    expect(readyMark({ state: "needs" })).toEqual({ state: "waiting", word: "Needs you" });
  });
});
