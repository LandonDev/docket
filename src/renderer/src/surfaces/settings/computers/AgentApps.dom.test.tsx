// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { AgentAppUpdate } from "@server/shared/agentApps";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import type { DoctorRow } from "../../../lib/tcserver/catalog";

/**
 * Agent apps while threads run (plan-CX-KHTVYn5-u K1b, K2): a version with a newer one out reads "old → new"; Update is
 * offered where Docket can run the installer and this window may ask that computer, from any of his windows; the
 * command is behind Copy everywhere else; threads still on an older version are counted under it.
 */

vi.mock("../../../lib/settings/addComputer", () => ({ openAddComputer: () => {} }));

const { AgentApps, olderThreadsWords } = await import("./AgentApps");

let doctor: Record<string, DoctorRow> = {};

function hostOf(env: string, may = true): Host {
  const request = <T,>(method: string): Promise<T> =>
    method === "doctor.get" ? Promise.resolve(doctor as T) : Promise.reject(new Error(`no ${method}`));
  const link = { environmentId: env, connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  return { environmentId: env, link, connected: true, name: { name: env, own: env === "local" }, may: () => may, request };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

const plan = (over: Partial<AgentAppUpdate> = {}): AgentAppUpdate => ({
  installer: "native",
  newest: "2.1.320",
  behind: true,
  canUpdate: true,
  command: "claude update",
  ...over,
});

const row = (harness: string): HTMLElement => document.querySelector(`[data-agent-app=${harness}]`) as HTMLElement;

afterEach(() => {
  cleanup();
  doctor = {};
});

describe("Agent apps while threads run", () => {
  it("reads the installed version and the newest one out, and offers Update in the computer's own window", async () => {
    doctor = { claude: { found: true, version: "2.1.311 (Claude Code)", update: plan() } };
    render(<AgentApps host={hostOf("local")} rows="here" />);
    await flush();
    expect(screen.getByText("2.1.311 → 2.1.320")).toBeTruthy();
    expect(row("claude").querySelector("button")?.textContent).toBe("Update");
    expect(row("claude").querySelector("[aria-label='Copy the command that updates Claude Code']")).toBeNull();
  });

  it("offers Update in another computer's window that may ask it, and Copy in one that may not", async () => {
    doctor = { claude: { found: true, version: "2.1.311", update: plan() } };
    render(<AgentApps host={hostOf("env_box")} rows="pc" />);
    await flush();
    expect(row("claude").querySelector("button")?.textContent).toBe("Update");
    cleanup();
    render(<AgentApps host={hostOf("env_pc", false)} rows="pc" />);
    await flush();
    expect(screen.queryByText("Update")).toBeNull();
    expect(row("claude").querySelector("[aria-label='Copy the command that updates Claude Code']")).not.toBeNull();
  });

  it("puts the command behind Copy, and says why, where Docket will not run the installer", async () => {
    doctor = {
      codex: {
        found: true,
        version: "codex-cli 0.162.1",
        update: plan({ installer: "unknown", newest: "0.163.0", canUpdate: false, command: "npm install -g @openai/codex@0.163.0", why: "Installed by a tool Docket does not know" }),
      },
    };
    render(<AgentApps host={hostOf("local")} rows="here" />);
    await flush();
    expect(screen.getByText("0.162.1 → 0.163.0")).toBeTruthy();
    expect(screen.getByText("Installed by a tool Docket does not know")).toBeTruthy();
    expect(screen.queryByText("Update")).toBeNull();
    expect(row("codex").querySelector("[aria-label='Copy the command that updates Codex']")).not.toBeNull();
  });

  it("offers nothing for an app already on the newest version", async () => {
    doctor = { claude: { found: true, version: "2.1.320", update: plan({ behind: false }) } };
    render(<AgentApps host={hostOf("local")} rows="here" />);
    await flush();
    expect(screen.getByText("2.1.320")).toBeTruthy();
    expect(row("claude").querySelector("button")).toBeNull();
  });

  it("still offers Update when the newest version could not be read", async () => {
    doctor = { claude: { found: true, version: "2.1.320", update: plan({ behind: false, newest: undefined }) } };
    render(<AgentApps host={hostOf("local")} rows="here" />);
    await flush();
    expect(screen.getByText("2.1.320")).toBeTruthy();
    expect(row("claude").querySelector("button")?.textContent).toBe("Update");
  });

  it("counts the threads still on an older version under the app's version", async () => {
    doctor = { claude: { found: true, version: "2.1.320", update: plan({ behind: false }), olderThreads: [{ version: "2.1.280", count: 2 }] } };
    render(<AgentApps host={hostOf("local")} rows="here" />);
    await flush();
    expect(row("claude").textContent).toContain("2 threads still on 2.1.280");
  });

  it("words one thread, and each further version after the first", () => {
    expect(olderThreadsWords([{ version: "2.1.280", count: 1 }])).toBe("1 thread still on 2.1.280");
    expect(
      olderThreadsWords([
        { version: "2.1.300", count: 2 },
        { version: "2.1.280", count: 1 },
      ]),
    ).toBe("2 threads still on 2.1.300, 1 on 2.1.280");
  });
});
