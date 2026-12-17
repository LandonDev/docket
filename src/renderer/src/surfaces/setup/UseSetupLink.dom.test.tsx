// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SetupPeek, SetupState } from "@server/shared/contract-devices";
import { fakeDevicesLink } from "../../lib/devicesClient.testkit";
import { UseSetupLinkDialog } from "./UseSetupLink";

/** This computer, as the dialog's presses reach it (hostRpc's `useHost`): its own server, every press allowed. */
const here = vi.hoisted(() => {
  const calls: { method: string; params: unknown }[] = [];
  const request = async (method: string, params?: unknown): Promise<unknown> => {
    calls.push({ method, params });
    if (method === "host.readiness")
      return { platform: "darwin", at: 0, rows: [{ check: "checkouts", title: "Checkouts", state: "needs", line: "31 linked projects with none here", fix: { method: "project.cloneAll", params: { projects: [{ projectLinkId: "pl_1" }] }, label: "Clone all" } }] };
    return { results: [] };
  };
  const link = { environmentId: "local", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request };
  return { calls, host: { environmentId: "local", link, connected: true, name: { name: "Mac mini", own: true }, may: () => true, request } };
});
vi.mock("../settings/parts/hostRpc", async (original) => ({ ...(await original<object>()), useHost: () => here.host }));

const pickFolders = vi.hoisted(() => vi.fn(async () => ["C:\\Users\\landon\\Purdue"]));
vi.mock("../../lib/fs", () => ({ pickFolders }));

const LINK = "https://box.example.com/setup#v1.ABCDE-FGHIJ.secret";
const items = { accounts: true, lifeos: false, reader: false, folders: true };
const peek: SetupPeek = { giver: "Landon's MacBook", origin: "https://box.example.com", items, expiresAt: Date.now() + 600_000 };
// The host lists only the steps the link gives.
const started: SetupState = {
  giver: peek.giver,
  origin: peek.origin,
  steps: [
    { step: "link", state: "done" },
    { step: "allow", state: "working" },
    { step: "accounts", state: "waiting" },
    { step: "folders", state: "waiting" },
  ],
  words: null,
  done: false,
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const step = (name: string) => document.querySelector<HTMLElement>(`[data-setup-step='${name}']`)!;

describe("UseSetupLinkDialog", () => {
  it("goes from the paste through who gives what to the steps, a failed step's Retry, and Ready", async () => {
    let state = started;
    const link = fakeDevicesLink((method) => {
      if (method === "devices.setup.peek") return peek;
      if (method === "devices.setup.state") return state;
      return { ok: true };
    });
    try {
      render(<UseSetupLinkDialog first onClose={() => {}} />);
      expect(screen.getByRole("button", { name: "Skip" })).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Paste the setup link"), { target: { value: ` ${LINK} ` } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));

      // Nothing moves before the press: only the peek went.
      const gives = await screen.findByText((_, el) => el?.hasAttribute("data-setup-gives") ?? false);
      expect(gives.textContent).toBe("From Landon's MacBook at box.example.com: link to the box, your accounts, folders in Files");
      expect(link.methods()).toEqual(["devices.setup.peek"]);
      expect(link.calls[0].params).toEqual({ link: LINK });

      fireEvent.click(screen.getByRole("button", { name: "Set up this Mac" }));
      await waitFor(() => expect(step("allow")).toBeTruthy());
      expect(link.calls.find((c) => c.method === "devices.setup.start")?.params).toEqual({ link: LINK });
      expect(step("lifeos")).toBeNull();
      // One close (council 5 F10.2): the header's ×, no footer Close under the steps.
      expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
      expect(document.querySelector("[data-slot=dialog-footer]")).toBeNull();
      // The words arrive with the claim, on the Allow step's push.
      await act(async () => link.push({ push: "device-setup", step: "allow", state: "waiting", words: ["maple", "river", "seven"] }));
      expect(step("allow").textContent).toContain("maple · river · seven");
      expect(step("accounts").dataset.state).toBe("waiting");
      // Nothing to show the folders in until the giver allows this computer.
      expect(within(step("folders")).queryByRole("button", { name: "Add folders…" })).toBeNull();
      // No look is seeded: themes and models arrive as synced settings (lib/appearanceSync.ts).
      expect(localStorage.getItem("docket.colorScheme")).toBeNull();

      await act(async () => {
        link.push({ push: "device-setup", step: "allow", state: "done" });
        link.push({ push: "device-setup", step: "accounts", state: "failed", reason: "The box did not answer" });
      });
      expect(step("allow").textContent).not.toContain("maple");
      expect(step("accounts").textContent).toContain("The box did not answer");
      state = {
        ...state,
        words: ["maple", "river", "seven"],
        steps: [
          { step: "link", state: "done" },
          { step: "allow", state: "done" },
          { step: "accounts", state: "working" },
          { step: "folders", state: "waiting" },
        ],
      };
      fireEvent.click(within(step("accounts")).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(link.calls.some((c) => c.method === "devices.setup.retry" && (c.params as { step: string }).step === "accounts")).toBe(true));
      await waitFor(() => expect(step("accounts").dataset.state).toBe("working"));

      // Folders waits on his pick: the native picker, then the paths to the host.
      fireEvent.click(within(step("folders")).getByRole("button", { name: "Add folders…" }));
      await waitFor(() => expect(link.calls.find((c) => c.method === "devices.setup.folders")?.params).toEqual({ paths: ["C:\\Users\\landon\\Purdue"] }));

      await act(async () => {
        link.push({ push: "device-setup", step: "accounts", state: "done" });
        link.push({ push: "device-setup", step: "folders", state: "done" });
      });
      expect(await screen.findByText("Ready")).toBeTruthy();
      expect(screen.getByText("This Mac has everything Landon's MacBook gave it.")).toBeTruthy();
    } finally {
      link.restore();
    }
  });

  // Council 5 S F10.1: a failed read after a good Start was caught as a refused Start and left him on the link.
  it("moves to the steps once Start succeeds, and a failed read of them says so over the steps with Retry", async () => {
    let reads = 0;
    const link = fakeDevicesLink((method) => {
      if (method === "devices.setup.peek") return peek;
      if (method === "devices.setup.state") return ++reads === 1 ? new Error("The box did not answer") : started;
      return { ok: true };
    });
    try {
      render(<UseSetupLinkDialog first onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText("Paste the setup link"), { target: { value: LINK } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(await screen.findByRole("button", { name: "Set up this Mac" }));
      const line = await screen.findByRole("alert");
      expect(line.textContent).toContain("Couldn't read the steps");
      // The link is claimed and Allow awaited: the steps say so, and no refusal stands on a Start that went.
      expect(screen.queryByText("Use a setup link")).toBeNull();
      expect(screen.queryByRole("button", { name: "Set up this Mac" })).toBeNull();
      expect(step("link").dataset.state).toBe("done");
      expect(step("allow").dataset.state).toBe("working");
      fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(step("accounts").dataset.state).toBe("waiting");
      expect(reads).toBe(2);
    } finally {
      link.restore();
    }
  });

  it("says why a link was refused under the field", async () => {
    const link = fakeDevicesLink(() => new Error("This link was used at 3:04 PM"));
    try {
      render(<UseSetupLinkDialog onClose={() => {}} />);
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Paste the setup link"), { target: { value: LINK } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText("This link was used at 3:04 PM")).toBeTruthy();
    } finally {
      link.restore();
    }
  });

  it("draws the one checklist past the link, reads it again on its push, and Leave keeps it shut", async () => {
    let state: SetupState = {
      ...started,
      steps: [
        { step: "link", state: "done" },
        { step: "allow", state: "done" },
        { step: "accounts", state: "done" },
      ],
      rows: [
        { step: "link", state: "done" },
        { step: "allow", state: "done" },
        { step: "kind", state: "done", line: "Yours alone" },
        { step: "accounts", state: "done" },
        { step: "sync:memory", state: "working" },
        { step: "grants", state: "needs", line: "Open System Settings › Privacy & Security" },
        { step: "ready", state: "needs", line: "1 check needs you" },
      ],
      done: false,
    };
    const link = fakeDevicesLink((method) => (method === "devices.setup.state" ? state : { ok: true }));
    const closed = vi.fn();
    try {
      render(<UseSetupLinkDialog onClose={closed} phase={{ at: "steps", state }} />);
      expect(step("kind").textContent).toContain("Yours alone");
      expect(step("sync:memory").textContent).toContain("Agents' memory");
      expect(step("grants").dataset.state).toBe("needs");
      expect(step("grants").textContent).toContain("Privacy & Security");
      // Done link steps alone are not Ready: the checklist ends on Ready for work.
      expect(screen.queryByText("Ready")).toBeNull();
      state = { ...state, rows: state.rows!.map((r) => (r.step === "sync:memory" ? { ...r, state: "done" } : r)) };
      await act(async () => link.push({ push: "device-setup-run", envId: "env_pc" }));
      await waitFor(() => expect(step("sync:memory").dataset.state).toBe("done"));
      fireEvent.click(within(document.querySelector<HTMLElement>("[data-setup-leave]")!).getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(link.calls.find((c) => c.method === "devices.setup.run")?.params).toEqual({ op: "leave", left: true }));
      await waitFor(() => expect(closed).toHaveBeenCalled());
    } finally {
      link.restore();
    }
  });

  it("gives a row Ready for work can fix its press on this computer, and reads the checklist again after it", async () => {
    const state: SetupState = {
      ...started,
      steps: [
        { step: "link", state: "done" },
        { step: "allow", state: "done" },
      ],
      rows: [
        { step: "link", state: "done" },
        { step: "allow", state: "done" },
        { step: "checkouts", state: "needs", line: "31 linked projects with none here", fixes: ["checkouts"] },
        { step: "ready", state: "waiting" },
      ],
      done: false,
    };
    const link = fakeDevicesLink((method) => (method === "devices.setup.state" ? state : { ok: true }));
    here.calls.length = 0;
    try {
      render(<UseSetupLinkDialog onClose={() => {}} phase={{ at: "steps", state }} />);
      fireEvent.click(await within(step("checkouts")).findByRole("button", { name: "Clone all" }));
      await waitFor(() => expect(link.methods()).toContain("devices.setup.state"));
      expect(here.calls.map((c) => c.method)).toEqual(["host.readiness", "project.cloneAll", "host.readiness"]);
      expect(here.calls[1]!.params).toEqual({ projects: [{ projectLinkId: "pl_1" }] });
    } finally {
      link.restore();
    }
  });

  it("opened with a link, goes straight on to who gives what from where; a refusal stands as the field's error", async () => {
    const link = fakeDevicesLink((method) => (method === "devices.setup.peek" ? peek : { ok: true }));
    try {
      render(<UseSetupLinkDialog first onClose={() => {}} phase={{ at: "paste", link: LINK }} />);
      const gives = await screen.findByText((_, el) => el?.hasAttribute("data-setup-gives") ?? false);
      expect(gives.textContent).toContain("at box.example.com");
      expect(link.calls).toEqual([expect.objectContaining({ method: "devices.setup.peek", params: { link: LINK } })]);
      cleanup();

      render(<UseSetupLinkDialog first onClose={() => {}} phase={{ at: "paste", link: LINK, error: "This computer is linked already." }} />);
      expect(await screen.findByText("This computer is linked already.")).toBeTruthy();
      expect((screen.getByLabelText("Paste the setup link") as HTMLInputElement).value).toBe(LINK);
      expect(link.calls).toHaveLength(1);
    } finally {
      link.restore();
    }
  });
});
