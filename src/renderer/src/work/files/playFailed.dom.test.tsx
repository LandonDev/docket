// @vitest-environment jsdom
/**
 * A sound or a video that did not play (Preview.tsx `MediaPlay`): its reason in his words, naming the computer it
 * comes from where this window knows it (docs/DESIGN.md "One name a thing"), never "the host".
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/connection/registry", async (original) => {
  const real = await original<typeof import("../../lib/connection/registry")>();
  const environment = (id: string) => (id === "env_box" ? { id, name: "The box", platform: "linux" } : undefined);
  return { ...real, registry: Object.assign(Object.create(real.registry) as typeof real.registry, { environment }) };
});

const { playFailedWords } = await import("./Preview");
const from = (link: string, vm = false) => ({ workspaceId: "w1", copy: { link, wire: "files" as const, place: vm ? { vm: "standing" } : {} } }) as never;

describe("a media file that did not play", () => {
  /** Round 2 R1-O7: it fell back to "The host did not answer." */
  it("names the computer it comes from, and its silence, never the host", () => {
    expect(playFailedWords(new Error("Not connected"), from("env_box"))).toBe("The box is not connected. Try again once it is back.");
    expect(playFailedWords(new Error(""), from("env_box"))).toBe("The box did not answer. Try again once it is connected.");
    expect(playFailedWords(new Error(""), from("env_gone"))).toBe("That computer did not answer.");
    expect(playFailedWords(new Error(""), from("env_box", true))).toBe("The Windows VM did not answer. Try again once it is connected.");
  });
});
