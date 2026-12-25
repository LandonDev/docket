// @vitest-environment jsdom
/**
 * The rules dialog of one master: its standing rules read from its own row
 * (and the master above it), saved beside its tune; its steps handed over
 * by the board or asked of the host once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SessionMeta } from "../../../lib/tcserver/types";

const h = vi.hoisted(() => ({
  metas: new Map<string, unknown>(),
  archived: new Map<string, unknown>(),
  asked: [] as string[],
  /** Holds each ask for an archived thread until it settles. */
  gate: Promise.resolve() as Promise<void>,
  may: new Set<string>(["session.setThreadRules", "batch.setRules"]),
  features: ["rules.standing"] as string[],
  setThreadRules: vi.fn(async () => {}),
  setBatchRules: vi.fn(async () => {}),
  request: vi.fn(),
}));

vi.mock("../../../lib/threads/agents", () => ({ useMetaById: (id: string) => h.metas.get(id) ?? null }));
vi.mock("../../../lib/tcserver/store", () => ({ sessionStore: {
  metaOf: (id: string) => h.metas.get(id) ?? null,
  onMetaChange: () => () => {},
  ensureMeta: async (id: string) => {
    h.asked.push(id);
    await h.gate;
    if (h.archived.has(id)) h.metas.set(id, h.archived.get(id));
    return h.metas.get(id) ?? null;
  },
} }));
vi.mock("../../../lib/linkMay", () => ({ useLinkMay: (_env: string, method: string) => h.may.has(method) }));
vi.mock("../../../lib/connection/status", () => ({ useEnvironmentStatus: () => ({ lastHello: { features: h.features } }) }));
vi.mock("../../../lib/tcserver/commands", () => ({ setThreadRules: (...args: unknown[]) => h.setThreadRules(...(args as [])) }));
vi.mock("../../../lib/connection", () => ({ registry: { link: () => ({ request: (...args: unknown[]) => h.request(...args) }) } }));
vi.mock("./useMasterModel", () => ({ setBatchRules: (...args: unknown[]) => h.setBatchRules(...(args as [])) }));
vi.mock("../../../chrome/ModelPicker", () => ({ ModelPicker: ({ model }: { model: string }) => <span data-picker={model} /> }));

import { MasterRulesDialog } from "./MasterRulesDialog";

const meta = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, environmentId: "local", parentId: null, title: id, provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true, isMaster: true, ...over }) as SessionMeta;
const LAND = { land: "as-they-finish", then: "notify", steps: [{ id: "land", name: "Land", kind: "land" }] } as never;
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const save = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await flush();
};

beforeEach(() => {
  h.metas.clear();
  h.archived.clear();
  h.asked = [];
  h.gate = Promise.resolve();
  h.may = new Set(["session.setThreadRules", "batch.setRules"]);
  h.features = ["rules.standing"];
  h.setThreadRules.mockClear();
  h.setBatchRules.mockClear();
  h.request.mockReset();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("MasterRulesDialog", () => {
  it("opens on the rules the master's threads obey and saves them beside its tune", async () => {
    h.metas.set("m", meta("m", { threadRules: { instructions: "Be terse.", standing: { tests: "suite" } } }));
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Whole suite", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("m", { instructions: "Be terse.", standing: { tests: "suite", ask: "interview" } });
  });

  it("a master put back to the defaults sends an empty standing, which clears it on the host", async () => {
    h.metas.set("m", meta("m", { threadRules: { standing: { tests: "suite" } } }));
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Touched" }));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("m", { standing: {} });
  });

  it("a sub-master opens on its master's rules and keeps only its own change", async () => {
    h.metas.set("top", meta("top", { threadRules: { standing: { tests: "suite", lines: ["Use Kobra."] } } }));
    h.metas.set("sub", meta("sub", { masterId: "top" }));
    render(<MasterRulesDialog masterId="sub" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Whole suite", pressed: true })).toBeTruthy();
    expect((screen.getByLabelText("Standing lines") as HTMLTextAreaElement).value).toBe("Use Kobra.");
    fireEvent.click(screen.getByRole("button", { name: "1" }));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("sub", { standing: { review: { opus: 9, sol: 8, rounds: 1 } } });
  });

  it("a sub-master whose masters are archived opens on their rules, asked for one after the other", async () => {
    h.archived.set("root", meta("root", { archived: true, threadRules: { standing: { tests: "suite" } } }));
    h.archived.set("top", meta("top", { archived: true, masterId: "root", threadRules: { standing: { lines: ["Use Kobra."] } } }));
    h.metas.set("sub", meta("sub", { masterId: "top" }));
    render(<MasterRulesDialog masterId="sub" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    await flush();
    expect(screen.getByRole("button", { name: "Whole suite", pressed: true })).toBeTruthy();
    expect((screen.getByLabelText("Standing lines") as HTMLTextAreaElement).value).toBe("Use Kobra.");
    expect(h.asked).toEqual(["top", "root"]);
  });

  it("opens at once while a master above is read: bones where its rules go, no Save, then the rules", async () => {
    let answer = () => {};
    h.gate = new Promise((resolve) => (answer = resolve));
    h.archived.set("top", meta("top", { archived: true, threadRules: { standing: { lines: ["Use Kobra."], tests: "suite" } } }));
    h.metas.set("sub", meta("sub", { masterId: "top" }));
    render(<MasterRulesDialog masterId="sub" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    await flush();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelector('[data-rules-part="threads"] [aria-busy="true"]')).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    answer();
    await flush();
    expect(document.querySelector('[data-rules-part="threads"] [aria-busy="true"]')).toBeNull();
    expect((screen.getByLabelText("Standing lines") as HTMLTextAreaElement).value).toBe("Use Kobra.");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Standing lines"), { target: { value: "Use Kobra.\nNo glows." } });
    await save();
    // Only the field he changed, laid on what the masters above say.
    expect(h.setThreadRules).toHaveBeenCalledWith("sub", { standing: { lines: ["Use Kobra.", "No glows."] } });
  });

  it("a master above that no host has holds nothing up", async () => {
    h.metas.set("sub", meta("sub", { masterId: "deleted" }));
    render(<MasterRulesDialog masterId="sub" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    await flush();
    expect(screen.getByText("Model for each role")).toBeTruthy();
    expect(h.asked).toEqual(["deleted"]);
  });

  it("from the thread menu it asks the host for the steps once and saves them itself", async () => {
    h.metas.set("m", meta("m"));
    let answer: (state: unknown) => void = () => {};
    h.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<MasterRulesDialog masterId="m" onClose={() => {}} />);
    expect(h.request).toHaveBeenCalledWith("batch.get", { masterId: "m" });
    // Open at once on the standing rules, the steps a region still waiting.
    expect(screen.getByText("Model for each role")).toBeTruthy();
    expect(document.querySelector('[data-rules-part="done"] [data-region]')!.getAttribute("aria-busy")).toBe("true");
    await act(async () => answer({ rules: LAND }));
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive the threads" }));
    await save();
    expect(h.setBatchRules).toHaveBeenCalledWith("local", "m", { then: "archive-children" });
    expect(h.request).toHaveBeenCalledTimes(1);
  });

  it("a host that does not answer for the steps leaves the standing rules alone in the dialog", async () => {
    h.metas.set("m", meta("m"));
    h.request.mockRejectedValue(new Error("no such method"));
    render(<MasterRulesDialog masterId="m" onClose={() => {}} />);
    await flush();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("Model for each role")).toBeTruthy();
  });

  it("a key that may set the steps alone gets the steps alone, and one that may set neither part of a master with no row gets none", () => {
    h.metas.set("m", meta("m"));
    h.may = new Set(["batch.setRules"]);
    const { unmount } = render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "When the threads are done" })).toBeTruthy();
    unmount();
    render(<MasterRulesDialog masterId="gone" onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a host from before the standing rules would keep nothing of them: it gets the steps alone", () => {
    h.metas.set("m", meta("m"));
    h.features = [];
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "When the threads are done" })).toBeTruthy();
    expect(screen.queryByText("Model for each role")).toBeNull();
  });

  it("the save lays his change on the master's rules as they stand at the save, not as they stood at the open", async () => {
    h.metas.set("m", meta("m"));
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    // The master sets a recipe row with batch_rules while the dialog is open.
    h.metas.set("m", meta("m", { threadRules: { standing: { recipe: { implementer: { model: "claude-opus-5-5" } } } } }));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("m", { standing: { recipe: { implementer: { model: "claude-opus-5-5" } }, ask: "interview" } });
  });

  it("with neither part to show (an older host that does not answer for its steps) no dialog opens", async () => {
    h.metas.set("m", meta("m"));
    h.features = [];
    h.request.mockRejectedValue(new Error("no such method"));
    const closed = vi.fn();
    render(<MasterRulesDialog masterId="m" onClose={closed} />);
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(closed).toHaveBeenCalled();
  });

  it("the run plan's row says what the host answers for this master, and his pick is written on it", async () => {
    h.features = ["rules.standing", "rules.askPlan"];
    h.metas.set("m", meta("m"));
    let answer: (state: unknown) => void = () => {};
    h.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    expect(h.request).toHaveBeenCalledWith("runPlan.get", { masterId: "m" });
    // Neither is claimed while it is read.
    const at = (name: string) => screen.getByRole("button", { name });
    for (const name of ["Starts by itself", "Asks you first"]) expect(at(name).getAttribute("aria-pressed")).toBe("false");
    // A helper started it: no rule is set, and its plan waits for him all the same.
    await act(async () => answer({ plan: null, view: null, changes: [], begins: "ask" }));
    expect(at("Asks you first").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(at("Starts by itself"));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("m", { standing: { askPlan: false } });
  });

  it("the run plan's row unread leaves a save of the rest alone", async () => {
    h.features = ["rules.standing", "rules.askPlan"];
    h.metas.set("m", meta("m"));
    h.request.mockReturnValue(new Promise(() => {}));
    render(<MasterRulesDialog masterId="m" rules={LAND} onSaveRules={async () => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    expect(h.setThreadRules).toHaveBeenCalledWith("m", { standing: { ask: "interview" } });
  });

});
