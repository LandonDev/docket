import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";

const requests: { method: string; params: unknown }[] = [];
let answer: unknown = null;
const toasts: { title: string; description?: string }[] = [];
const sessionBatch = vi.fn(async () => ({ attempted: [], succeeded: [], failed: [] }));

vi.mock("../../../lib/connection", () => ({
  registry: { link: () => ({ request: async (method: string, params: unknown) => (requests.push({ method, params }), answer) }) },
}));
vi.mock("../../../lib/tcserver/commands", () => ({ sessionBatch }));
vi.mock("../../../components/ui/toaster", () => ({
  loadToast: async () => ({ message: (title: string, o?: { description?: string }) => void toasts.push({ title, description: o?.description }) }),
}));

const { adoptThreads, archiveBatch } = await import("./useMasterModel");

const row = (id: string, environmentId: string, title: string, status: SessionMeta["status"] = "idle") =>
  ({ key: id, meta: { id, environmentId, status, archived: false } as SessionMeta, plan: null, title }) as never;

describe("archiveBatch: one call to the master's host, which archives every host's threads (R1-S1)", () => {
  beforeEach(() => {
    requests.length = 0;
    toasts.length = 0;
    sessionBatch.mockClear();
  });

  it("never archives a second time from the window: a Mac row of a box master the box answered for as env_mac:x1 is not sent again", async () => {
    // This window calls its own machine "local"; the box names the Mac's thread by the Mac's own id.
    answer = { attempted: ["a", "env_mac:x1", "env_mac:x2"], succeeded: ["a", "env_mac:x1"], failed: [], away: ["env_mac:x1"], left: ["env_mac:x2"] };
    const rows = [row("a", "box", "Home one"), row("x1", "local", "Mac one"), row("x2", "local", "Mac two", "running")];
    await archiveBatch({ id: "m", environmentId: "box" }, rows, "done", false, (slot) => (slot === "local" ? "env_mac" : slot));
    expect(requests.map((r) => r.method)).toEqual(["batch.archive"]);
    expect(sessionBatch).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(toasts).toHaveLength(2));
    expect(toasts).toEqual([
      { title: "Out of the batch", description: "Mac one: its host is out of reach; Docket tries to archive it there when the host answers, if at rest" },
      { title: "Still in the batch", description: "Mac two: it is at work again, so not archived" },
    ]);
  });

  it("a thread the host could not archive is named with why", async () => {
    answer = { attempted: ["env_mac:x1"], succeeded: [], failed: [{ sessionId: "env_mac:x1", error: "its host runs an older Docket" }] };
    await expect(archiveBatch({ id: "m", environmentId: "box" }, [row("x1", "local", "Mac one")], "done", false, (slot) => (slot === "local" ? "env_mac" : slot))).rejects.toThrow(/^Mac one: /);
  });
});

describe("adoptThreads names a thread of this Mac as a box master's host knows it (R1-S6)", () => {
  it("sends env_mac:<id>, never this window's local:<id>", async () => {
    requests.length = 0;
    answer = { refused: [] };
    await adoptThreads({ id: "m", environmentId: "box" }, [{ id: "proof", environmentId: "local", title: "Proof" }], (slot) => (slot === "local" ? "env_mac" : slot));
    expect(requests).toEqual([{ method: "batch.adopt", params: { masterId: "m", sessionIds: ["env_mac:proof"] } }]);
  });
});
