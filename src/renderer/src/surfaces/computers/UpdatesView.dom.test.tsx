// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DoctorReport } from "@shared/contract";
import type { FleetWants, PlanComputer } from "@shared/fleetWant";
import { warmMenus } from "../../chrome/menuRows";
import { registry, type Link } from "../../lib/connection";
import { menuChunk } from "../chunks";
import { UpdateAllDialog } from "./UpdateAllDialog";
import { UpdatesTable, type UpdatesRowInput } from "./UpdatesView";

/**
 * The Computers place's Updates view (UpdatesView.tsx; docs/DESIGN.md "Computers", "Updates"): a row a computer, a
 * cell a version with the newer one after an arrow, "Not installed", a manual install's command with Copy, the spinner
 * while a want is open, a held version on the other rows with Try again; and the dialog's plan, its choice of when and
 * its press, which sends no version.
 */

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});

const sent: { method: string; params: unknown }[] = [];
beforeEach(() => {
  const link = {
    environmentId: "local",
    connected: true,
    request: (method: string, params: unknown) => {
      sent.push({ method, params });
      return Promise.resolve({ wants: {}, holds: [] } satisfies FleetWants);
    },
  } as unknown as Link;
  Object.assign(registry, { primary: () => link });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sent.length = 0;
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

const rowOf = (id: string, name: string, over: Partial<UpdatesRowInput["state"]> = {}): UpdatesRowInput => ({
  id,
  envId: id,
  name,
  kind: "own",
  behind: null,
  master: null,
  state: { id, name, own: false, link: { is: "online" }, docket: { at: 0, version: "1.0.512", sha: "", whenIdle: true }, ...over },
});

const doctor = (version: string, update?: Partial<NonNullable<DoctorReport["update"]>>): DoctorReport => ({ found: true, version, ...(update ? { update: { installer: "npm", behind: false, canUpdate: true, ...update } } : {}) });

const row = (id: string) => document.querySelector<HTMLElement>(`[data-updates-row="${id}"]`)!;
const cell = (id: string, item: string) => row(id).querySelector<HTMLElement>(`[data-updates-cell="${item}"]`)!;
/** What a cell says, without the column name it shows only while the row stacks. */
const said = (el: HTMLElement) => [...el.childNodes].filter((n) => !(n instanceof HTMLElement && n.getAttribute("aria-hidden"))).map((n) => n.textContent).join("");

describe("UpdatesTable", () => {
  it("draws each version, the newer after an arrow, and Not installed", () => {
    render(
      <UpdatesTable
        rows={[rowOf("mini", "Mac mini", { docket: { at: 0, version: "1.0.512", sha: "", whenIdle: true, update: { phase: "waiting", version: "1.0.515" } } }), rowOf("pc", "Gaming PC")]}
        columns={["claude", "codex"]}
        apps={{ mini: { claude: doctor("2.1.300"), codex: doctor("0.40.1", { behind: true, newest: "0.41.0" }) }, pc: { claude: doctor("2.1.300"), codex: { found: false } } }}
        wants={{ wants: {}, holds: [] }}
        onUpdate={() => {}}
        onCancel={async () => {}}
      />,
    );
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Computer", "Docket", "Claude Code", "Codex", "Update"]);
    expect(said(cell("mini", "docket"))).toBe("1.0.512 → 1.0.515");
    expect(said(cell("mini", "codex"))).toBe("0.40.1 → 0.41.0");
    expect(said(cell("mini", "claude"))).toBe("2.1.300");
    expect(said(cell("pc", "codex"))).toBe("Not installed");
  });

  it("puts a manual install's command behind a press, with Copy", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    render(
      <UpdatesTable
        rows={[rowOf("mini", "Mac mini")]}
        columns={["codex"]}
        apps={{ mini: { codex: doctor("0.40.1", { behind: true, newest: "0.41.0", canUpdate: false, command: "brew upgrade codex", why: "Installed by Homebrew there" }) } }}
        wants={{ wants: {}, holds: [] }}
        onUpdate={() => {}}
        onCancel={async () => {}}
      />,
    );
    fireEvent.click(within(cell("mini", "codex")).getByRole("button"));
    await settle();
    expect(screen.getByText("brew upgrade codex")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy command" }));
    await settle();
    expect(copied).toEqual(["brew upgrade codex"]);
  });

  it("spins while a want is open, says where it stands, and offers Cancel", async () => {
    const cancelled: string[] = [];
    render(
      <UpdatesTable
        rows={[rowOf("mini", "Mac mini"), rowOf("pc", "Gaming PC", { link: { is: "offline", since: null } })]}
        columns={["codex"]}
        apps={{ mini: { codex: doctor("0.40.1", { behind: true, newest: "0.41.0" }) } }}
        wants={{
          wants: {
            mini: { id: "w1", asker: { caller: "giver", env: null }, at: 0, docket: { when: "idle" }, apps: ["codex"] },
            pc: { id: "w2", asker: { caller: "giver", env: null }, at: 0, docket: { when: "now" } },
          },
          holds: [],
        }}
        onUpdate={() => {}}
        onCancel={async (id) => void cancelled.push(id)}
      />,
    );
    expect(cell("mini", "docket").dataset.state).toBe("updating");
    expect(within(cell("mini", "docket")).getByLabelText("Docket: Installs when it is idle")).toBeTruthy();
    expect(within(cell("mini", "codex")).getByLabelText("Codex: Updating Codex")).toBeTruthy();
    expect(within(cell("pc", "docket")).getByLabelText("Docket: Updates when it is back")).toBeTruthy();
    fireEvent.click(within(row("pc")).getByRole("button", { name: "Cancel" }));
    await settle();
    expect(cancelled).toEqual(["pc"]);
  });

  it("says a held version on the other rows, with Try again", () => {
    const pressed: [string, boolean][] = [];
    render(
      <UpdatesTable
        rows={[rowOf("mini", "Mac mini"), rowOf("pc", "Gaming PC")]}
        columns={[]}
        apps={{}}
        wants={{ wants: {}, holds: [{ item: "docket", version: "1.0.515", failedOn: "mini", at: 0 }] }}
        onUpdate={(id, retry) => pressed.push([id, retry])}
        onCancel={async () => {}}
        updatable={() => true}
      />,
    );
    expect(row("pc").textContent).toContain("Held: 1.0.515 failed on Mac mini");
    expect(row("mini").textContent).not.toContain("Held");
    fireEvent.click(within(row("pc")).getByRole("button", { name: "Try again" }));
    fireEvent.click(within(row("mini")).getByRole("button", { name: "Update…" }));
    expect(pressed).toEqual([
      ["pc", true],
      ["mini", false],
    ]);
  });
});

const computer = (environmentId: string, name: string, over: Partial<PlanComputer> = {}): PlanComputer => ({
  environmentId,
  name,
  kind: "own",
  online: true,
  here: false,
  docket: { version: "1.0.512", newer: "1.0.515", canUpdate: true },
  apps: [{ id: "codex", name: "Codex", version: "0.40.1", newest: "0.41.0", behind: true, canUpdate: true }],
  running: 0,
  ...over,
});

describe("UpdateAllDialog", () => {
  it("says what changes, what is skipped and why, what pauses, and sends wants with no version", async () => {
    const done: FleetWants[] = [];
    const closed: number[] = [];
    render(
      <UpdateAllDialog
        computers={[
          computer("here", "MacBook Pro", { here: true, running: 1 }),
          computer("mini", "Mac mini", { running: 3 }),
          computer("pc", "Gaming PC", { online: false, apps: null, docket: { version: "1.0.500", canUpdate: true } }),
          computer("purdue", "PURDUE-LT", { kind: "managed" }),
        ]}
        caller="giver"
        holds={[]}
        onClose={() => closed.push(1)}
        onDone={(w) => done.push(w)}
      />,
    );
    await settle();
    const lines = [...document.querySelectorAll<HTMLElement>("[data-update-row]")].map((r) => r.textContent);
    expect(lines).toEqual([
      "Mac miniDocket 1.0.512 → 1.0.515, Codex 0.40.1 → 0.41.0",
      "Gaming PCDocket 1.0.500, when it is back",
      "PURDUE-LTDocket 1.0.512 → 1.0.515Codex: Agent apps stay as its admins keep them",
      "MacBook ProDocket 1.0.512 → 1.0.515, Codex 0.40.1 → 0.41.0",
    ]);
    expect(screen.getByText("3 running threads pause on Mac mini and 1 on MacBook Pro, then resume.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await settle();
    await settle();
    expect(sent).toHaveLength(1);
    const { targets } = sent[0].params as { targets: Record<string, unknown>[] };
    expect(targets.map((t) => t.environmentId)).toEqual(["mini", "pc", "purdue", "here"]);
    expect(targets[0]).toEqual({ environmentId: "mini", docket: { when: "now" }, apps: ["codex"] });
    expect(targets[2]).toEqual({ environmentId: "purdue", docket: { when: "now" } });
    expect(JSON.stringify(targets)).not.toMatch(/1\.0\.515|0\.41\.0/);
    expect(done).toHaveLength(1);
  });

  it("names one computer for a row's Update…, and says a refusal", async () => {
    const link = { environmentId: "local", connected: true, request: () => Promise.reject(new Error("forbidden: the box's updates are pressed from the giver or the phone")) } as unknown as Link;
    Object.assign(registry, { primary: () => link });
    render(<UpdateAllDialog computers={[computer("mini", "Mac mini"), computer("pc", "Gaming PC")]} caller="own" holds={[]} only="mini" onClose={() => {}} onDone={() => {}} />);
    await settle();
    expect(screen.getByRole("dialog", { name: "Update Mac mini" })).toBeTruthy();
    expect(document.querySelectorAll("[data-update-row]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await settle();
    await settle();
    expect(screen.getByText(/pressed from the giver or the phone/)).toBeTruthy();
  });
});
