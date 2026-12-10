import { afterEach, describe, expect, it } from "vitest";
import { PIECE_BYTES } from "@shared/copyThere";
import type { EnvironmentStatus, Hello } from "./connection/types";
import { COPY_FEATURE, copyFileTo, resetCopies, thereTargets, type ThereDeps } from "./copyThere";

const giverKey: Hello = { environmentId: "x", contract: 1, caps: ["admin", "approve", "operate", "read"], key: { id: "k", name: "MacBook Pro" }, features: [COPY_FEATURE] };
const ownKey: Hello = { ...giverKey, caps: ["device", "own", "read"] as never };
const open = (hello: Hello | null): EnvironmentStatus => ({ transport: hello ? "open" : "connecting", lastHello: hello }) as EnvironmentStatus;

function deps(over: Partial<ThereDeps> & { hellos?: Record<string, Hello | null>; kinds?: Record<string, string> } = {}): ThereDeps {
  const hellos = over.hellos ?? { env_box: giverKey, env_mini: giverKey, env_purdue: giverKey, env_old: { ...giverKey, features: [] } };
  return {
    environments: [
      { id: "local", name: "MacBook Pro" },
      { id: "env_box", name: "The box", platform: "linux" },
      { id: "env_mini", name: "Mac mini", platform: "darwin", via: "env_box" },
      { id: "env_purdue", name: "Purdue PC", platform: "win32", via: "env_box" },
      { id: "env_old", name: "Studio", platform: "darwin", via: "env_box" },
    ],
    primary: "local",
    statusOf: (id) => open(hellos[id] ?? null),
    kindOf: (id) => (over.kinds ?? { env_mini: "own", env_purdue: "managed", env_old: "own" })[id] as never,
    held: () => null,
    ...over,
  };
}

afterEach(resetCopies);

describe("where Open on… and Copy to… go (N6)", () => {
  it("offers his own computers through the box, never this one, a managed one or a Docket that predates the verb", () => {
    expect(thereTargets("copy.piece", deps())).toEqual([
      { environmentId: "env_box", name: "The box", ok: true },
      { environmentId: "env_mini", name: "Mac mini", ok: true },
    ]);
  });

  it("leaves the box out of Open: it has no window", () => {
    expect(thereTargets("ui.open", deps()).map((t) => t.environmentId)).toEqual(["env_mini"]);
  });

  it("from one of his own computers, a given computer is no target", () => {
    const d = deps({ hellos: { env_mini: ownKey, env_purdue: ownKey }, kinds: { env_mini: "own", env_purdue: "given" } });
    expect(thereTargets("copy.piece", { ...d, environments: d.environments.filter((e) => e.id !== "env_box" && e.id !== "env_old") })).toEqual([
      { environmentId: "env_mini", name: "Mac mini", ok: true },
    ]);
  });

  it("shows a computer that cannot take work disabled with its state, never leaves it out", () => {
    const targets = thereTargets("ui.open", deps({ held: (id) => (id === "env_mini" ? "Mac mini is asleep" : null) }));
    expect(targets).toEqual([{ environmentId: "env_mini", name: "Mac mini", ok: false, reason: "Mac mini is asleep" }]);
  });
});

describe("a copy, piece by piece", () => {
  const file = Buffer.alloc(PIECE_BYTES + 10, 7);
  const here = (path: string) => ({
    request: async <T,>(method: string, p?: unknown): Promise<T> => {
      expect(method).toBe("copy.read");
      const { offset, length } = p as { offset: number; length: number };
      expect(path).toBe("/Users/landon/deck.pdf");
      return { data: file.subarray(offset, offset + length).toString("base64"), size: file.length } as T;
    },
  });

  it("reads here and sends there in order, each piece before the next read, until it lands", async () => {
    const sent: { offset: number; size: number; name: string; copy: string }[] = [];
    const there = {
      request: async <T,>(method: string, p?: unknown): Promise<T> => {
        expect(method).toBe("copy.piece");
        const piece = p as { offset: number; size: number; name: string; copy: string; data: string };
        sent.push({ offset: piece.offset, size: piece.size, name: piece.name, copy: piece.copy });
        const end = piece.offset + Buffer.from(piece.data, "base64").length;
        return (end === piece.size ? { done: true, path: "/Users/landon/Docket/Received/deck.pdf" } : { done: false }) as T;
      },
    };
    const answer = await copyFileTo("/Users/landon/deck.pdf", { environmentId: "env_mini", name: "Mac mini" }, { here: here("/Users/landon/deck.pdf"), there });
    expect(answer).toEqual({ done: true, path: "/Users/landon/Docket/Received/deck.pdf" });
    expect(sent.map((s) => s.offset)).toEqual([0, PIECE_BYTES]);
    expect(new Set(sent.map((s) => s.copy)).size).toBe(1);
    expect(sent[0]).toMatchObject({ name: "deck.pdf", size: file.length });
  });

  it("stops at the first refusal and keeps it for the toast", async () => {
    const there = { request: async <T,>(): Promise<T> => Promise.reject(new Error("forbidden: copy.piece from one of his own computers waits for his press on the giver")) };
    await expect(copyFileTo("/Users/landon/deck.pdf", { environmentId: "env_mini", name: "Mac mini" }, { here: here("/Users/landon/deck.pdf"), there })).rejects.toThrow("waits for his press");
  });
});
