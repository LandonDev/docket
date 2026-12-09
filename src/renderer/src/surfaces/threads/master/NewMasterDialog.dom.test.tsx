// @vitest-environment jsdom
/**
 * New master from this…: the host's suggestion fills the form, he changes
 * what he likes, and Continue hands the window the pick for a master draft.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  metas: new Map<string, unknown>(),
  request: vi.fn(),
  opened: [] as unknown[],
}));

vi.mock("../../../lib/threads/agents", () => ({ useMetaById: (id: string) => h.metas.get(id) ?? null }));
vi.mock("../../../lib/connection", () => ({ registry: { link: () => ({ request: (...args: unknown[]) => h.request(...args) }) } }));

import { successorDraftPort } from "../../../lib/successorDraft";
import { NewMasterDialog } from "./NewMasterDialog";

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const PLAN = { title: "Update 40 Master", folder: "Update 40", carry: { rules: true, steps: true, notes: true }, open: false };

beforeEach(() => {
  h.metas.clear();
  h.metas.set("m39", { id: "m39", environmentId: "box", projectId: "p39", title: "Update 39 Master", isMaster: true, parentId: null });
  h.request.mockReset();
  h.opened = [];
  successorDraftPort.set((d) => void h.opened.push(d));
});
afterEach(() => {
  cleanup();
  successorDraftPort.set(null);
  document.body.innerHTML = "";
});

describe("NewMasterDialog", () => {
  it("opens on the next title and folder with every carry ticked, and Continue opens the draft with the pick", async () => {
    h.request.mockResolvedValue(PLAN);
    const onClose = vi.fn();
    render(<NewMasterDialog masterId="m39" onClose={onClose} />);
    await flush();
    expect(h.request).toHaveBeenCalledWith("session.successorPlan", { sessionId: "m39" });
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Update 40 Master");
    expect((screen.getByLabelText("Folder") as HTMLInputElement).value).toBe("Update 40");
    // The fate is the form's first line, read whole: a cut subtitle would hide "archived" after a long title (R3-O2).
    const fate = screen.getByText("Update 39 Master is archived when this one starts.");
    expect(fate.closest("header")).toBeNull();
    expect(fate.closest("[data-new-master]")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "update-40-hotfix" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Notes" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await flush();
    expect(h.opened).toEqual([{ environmentId: "box", projectId: "p39", title: "Update 40 Master", pick: { fromId: "m39", folder: "update-40-hotfix", notes: false } }]);
  });

  it("a Work master in Work Chats, with no project, continues into a Work Chats draft in its workspace and folder (R1-S9)", async () => {
    h.metas.set("w1", { id: "w1", environmentId: "box", projectId: null, workspaceId: null, scope: "work", cwd: "/srv/work/purdue", title: "Fall league Master", isMaster: true, parentId: null });
    h.request.mockResolvedValue({ ...PLAN, title: "Fall league Master 2", folder: null });
    render(<NewMasterDialog masterId="w1" onClose={vi.fn()} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await flush();
    expect(h.opened).toEqual([
      { environmentId: "box", projectId: null, workspaceId: null, cwd: "/srv/work/purdue", scope: "work", title: "Fall league Master 2", pick: { fromId: "w1" } },
    ]);
  });

  it("a checkout master has no folder field, says it keeps running, and lists only what it has", async () => {
    h.request.mockResolvedValue({ title: "Core 2", folder: null, carry: { rules: false, steps: true, notes: false }, open: true });
    render(<NewMasterDialog masterId="m39" onClose={() => {}} />);
    await flush();
    expect(screen.queryByLabelText("Folder")).toBeNull();
    expect(screen.getByText("Update 39 Master keeps running.").closest("header")).toBeNull();
    expect(screen.getAllByRole("checkbox").map((c) => c.getAttribute("aria-labelledby") && document.getElementById(c.getAttribute("aria-labelledby")!)?.textContent)).toEqual(["Batch steps"]);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await flush();
    // What it did not show goes as not carried, so notes written after the read do not ride in unseen.
    expect(h.opened).toEqual([{ environmentId: "box", projectId: "p39", title: "Core 2", pick: { fromId: "m39", rules: false, notes: false } }]);
  });

  it("a host that cannot answer says why and offers no Continue", async () => {
    h.request.mockRejectedValue(new Error("unknown method: session.successorPlan"));
    render(<NewMasterDialog masterId="m39" onClose={() => {}} />);
    await flush();
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector(".text-destructive")?.textContent).toBeTruthy();
  });
});
