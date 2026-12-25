import { describe, expect, it, vi } from "vitest";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { FakeLink, owner } from "../test/fakeServerStream.testkit";
import type { Environment } from "./connection/types";
import { createServers, homeOf, wordsOf } from "./servers";

const env = (id: string, via?: string): Environment => ({ id, name: id, routes: [], credentialRef: null, ...(via ? { via } : {}) });

describe("homeOf", () => {
  const caps: Record<string, string[]> = { box: ["admin"], given: ["admin", "device"] };
  const of = (...list: Environment[]): string => homeOf(list, (id) => caps[id] ?? [], "local");
  it("is the computer saved with its owner's key, else the one there is, else this one", () => {
    expect(of(env("local"), env("given"), env("box"))).toBe("box");
    expect(of(env("local"), env("other"))).toBe("other");
    expect(of(env("local"), env("mac", "box"))).toBe("local");
    expect(homeOf([env("web")], () => [], "web")).toBe("web");
  });
});

const flush = (): Promise<void> => new Promise((r) => setTimeout(r));
const rig = () => {
  const fake = new FakeServers({ state: sampleServers() });
  const link = new FakeLink(() => fake);
  const kept = createServers({ home: () => "box", link: () => link as never, subscribe: () => () => {} });
  return { fake, link, kept };
};
const rename = (fake: FakeServers, name: string) => fake.call({ method: "servers.save", params: { id: "server_a", patch: { name } }, by: owner });

describe("his servers in the window", () => {
  it("asks once and then follows the pushes", async () => {
    const { fake, link, kept } = rig();
    kept.start();
    kept.start();
    await flush();
    expect(kept.store.getState()).toMatchObject({ env: "box", linked: true, refused: null });
    await rename(fake, "edge-1");
    expect(kept.now()!.servers[0]!.name).toBe("edge-1");
    expect(link.asked).toEqual(["servers.state"]);
    kept.stop();
    await rename(fake, "edge-2");
    expect(kept.now()!.servers[0]!.name).toBe("edge-1");
  });

  it("asks again after a push it missed, and as the link comes back, showing what it had meanwhile", async () => {
    const { fake, link, kept } = rig();
    let push: (p: unknown) => void = () => {};
    link.onPush = (fn) => ((push = fn), () => {});
    kept.start();
    await flush();
    await rename(fake, "edge-1");
    push({ push: "servers", rev: kept.now()!.rev + 5, change: {} });
    await flush();
    expect(kept.now()!.servers[0]!.name).toBe("edge-1");
    link.lose();
    expect(kept.store.getState()).toMatchObject({ linked: false });
    expect(kept.now()!.servers).toHaveLength(4);
    await rename(fake, "edge-2");
    link.open();
    await flush();
    expect(kept.store.getState().linked).toBe(true);
    expect(kept.now()!.servers[0]!.name).toBe("edge-2");
  });

  it("says why it was refused, until asked again", async () => {
    const { link, kept } = rig();
    vi.spyOn(link, "request").mockRejectedValueOnce(new Error("servers/not-set-up: Servers is not set up on this computer."));
    kept.start();
    await flush();
    expect(kept.store.getState()).toMatchObject({ state: null, refused: "Servers is not set up on this computer." });
    kept.again();
    await flush();
    expect(kept.now()!.servers).toHaveLength(4);
  });

  it("gives any failure as a sentence", () => {
    expect(wordsOf(new Error("not connected"))).toBe("The computer that keeps your servers is out of reach.");
    expect(wordsOf(new Error("request timed out"))).toBe("Request timed out.");
  });
});
