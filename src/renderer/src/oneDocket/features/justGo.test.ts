import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/tcserver/store", () => ({ sessionStore: { metaOf: () => null, isDraft: () => false } }));
vi.mock("../../lib/connection", () => ({ registry: { link: () => null } }));
vi.mock("../../components/ui/toaster", () => ({ loadToast: () => Promise.resolve({ error: () => undefined }) }));
vi.mock("../../surfaces/threadChat", async () => ({ SessionActionsContext: (await import("react")).createContext(null) }));

import type { SessionActions } from "../../surfaces/threadChat";
import { noteWrittenDraft } from "../../lib/composerDrafts";
import { isJustGo, withGo } from "./justGo";

describe("isJustGo", () => {
  it("takes his message that opens with the words just go", () => {
    for (const text of ["just go", "Just go.", "  JUST GO!", "just go, builds on Opus", "just  go"]) expect(isJustGo(text), text).toBe(true);
  });

  it("takes nothing else: the words later on, inside another word, or a no", () => {
    for (const text of ["don't just go", "just going to check", "just good", "go", "please just go", "justgo", "", "Just go ahead and walk me through it", "just go over round 2 first"]) expect(isJustGo(text), text).toBe(false);
  });

  it("takes no quoted line: a Tell draft that begins with just go, and one that quotes it", () => {
    expect(isJustGo("just go\n> Round 2 is ready; the builds can start.\nStart them.")).toBe(false);
    expect(isJustGo("Tell the master\n> just go\nStart the builds.")).toBe(false);
  });
});

describe("withGo", () => {
  const metas: Record<string, { isMaster?: boolean; environmentId: string }> = { m: { isMaster: true, environmentId: "box" }, t: { environmentId: "box" } };
  const rig = () => {
    const onSubmit = vi.fn(() => undefined);
    const send = vi.fn(() => Promise.resolve());
    const actions = withGo({ onSubmit } as unknown as SessionActions, send, (id) => (metas[id] as never) ?? null);
    return { onSubmit, send, actions };
  };

  it("sends a master's just go with the go, on its own host, and nothing by the plain road", () => {
    const { onSubmit, send, actions } = rig();
    actions.onSubmit("m", "Just go.", []);
    expect(send).toHaveBeenCalledWith("m", "box", "Just go.", []);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("never sends a go for his Send of a draft a tool wrote, even one that opens with just go; the next typed one may", () => {
    const { onSubmit, send, actions } = rig();
    noteWrittenDraft("m");
    actions.onSubmit("m", "just go", []);
    expect(send).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    actions.onSubmit("m", "just go", []);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps every other message on its own road: another thread, other words, Also send to, a new pass, a pause, a compaction", () => {
    const { onSubmit, send, actions } = rig();
    actions.onSubmit("t", "just go", []);
    actions.onSubmit("m", "go on then", []);
    actions.onSubmit("m", "just go", [], { alsoTo: ["m2"] });
    actions.onSubmit("m", "just go", [], { newPass: true });
    actions.onSubmit("m", "just go", [], { intent: "pause" });
    actions.onSubmit("m", "just go", [], { intent: "compact" });
    expect(send).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(6);
  });
});
