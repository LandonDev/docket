// @vitest-environment jsdom
/**
 * A sent file chip opens its file beside the chat it was sent in, as Open beside chat… does (SentChips.tsx `openerOf`,
 * work/beside); a thread with no job's pane to take it opens it in a Files tab of its workspace.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => [] as unknown[]);
const beside = vi.hoisted(() => ({ at: null as null | { environmentId: string; sessionId: string; workspaceId: string } }));
vi.mock("../files/openFrom", () => ({ openInFiles: async (workspace: unknown, file: unknown) => void opened.push({ files: { workspace, file } }) }));
vi.mock("../beside/open", () => ({
  besideAtOf: () => beside.at,
  openBeside: async (at: unknown, target: unknown, name: string) => void opened.push({ beside: { at, target, name } }),
}));

const { openerOf } = await import("./SentChips");
const { chipLine } = await import("./chips");
const { sentChipsOf } = await import("./sentChipsOf");

describe("a sent file chip", () => {
  const source = { at: "file" as const, host: "env_box", path: "/w/Plan (v2).docx" };
  const [chip] = sentChipsOf(chipLine({ kind: "file", label: "Plan (v2).docx", ref: source })).chips;
  const at = { environmentId: "box", sessionId: "t1", workspaceId: "w1" };
  beforeEach(() => {
    opened.length = 0;
    beside.at = null;
  });

  it("opens the file it names beside the chat it was sent in", async () => {
    beside.at = at;
    await openerOf(chip!, at)!();
    expect(opened).toEqual([{ beside: { at, target: { ref: source, name: "Plan (v2).docx" }, name: "Plan (v2).docx" } }]);
  });

  it("opens a Microsoft form's chip beside the chat by its own source", async () => {
    beside.at = at;
    const form = { at: "msform" as const, host: "env_box", workspaceId: "w1", formId: "f".repeat(24), tenant: "dummy" };
    const [formChip] = sentChipsOf(chipLine({ kind: "msform", label: "Signup", ref: form })).chips;
    await openerOf(formChip!, at)!();
    expect(opened).toEqual([{ beside: { at, target: { ref: form, name: "Signup" }, name: "Signup" } }]);
  });

  it("opens it in a Files tab of the thread's workspace where no pane of a job can take it", async () => {
    await openerOf(chip!, at)!();
    expect(opened).toEqual([{ files: { workspace: { id: "w1", environmentId: "box" }, file: { ref: source, name: "Plan (v2).docx" } } }]);
  });

  it("is a label where the thread has no workspace or the reference is no source", () => {
    expect(openerOf(chip!, { ...at, workspaceId: null })).toBeNull();
    expect(openerOf({ noun: "file", label: "x", ref: '{"at":"nowhere"}' }, at)).toBeNull();
    expect(openerOf({ noun: "file", label: "x", ref: "/w/x" }, at)).toBeNull();
  });
});
