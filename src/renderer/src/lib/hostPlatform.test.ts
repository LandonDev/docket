import { describe, expect, it } from "vitest";
import { namedHost, type HostKind } from "./hostPlatform";

/** A row says its host's name only where its glyph cannot tell it from another host's (`namedHost`). */
describe("namedHost", () => {
  const hosts = [
    { id: "mac", name: "MacBook Pro" },
    { id: "mini", name: "Mac mini" },
    { id: "box", name: "The box" },
  ];
  const kinds: Record<string, HostKind> = { mac: "mac", mini: "mac", box: "server", pc: "pc" };
  const kindOf = (id: string): HostKind => kinds[id] ?? "server";

  it("names a host when another host is of its kind", () => {
    expect(namedHost("mini", hosts, kindOf)).toBe("Mac mini");
    expect(namedHost("mac", hosts, kindOf)).toBe("MacBook Pro");
  });

  it("says nothing for a host alone of its kind, with one host, or with no host", () => {
    expect(namedHost("box", hosts, kindOf)).toBe("");
    expect(namedHost("mini", [hosts[1]], kindOf)).toBe("");
    expect(namedHost("mini", [hosts[1], hosts[2]], kindOf)).toBe("");
    expect(namedHost(undefined, hosts, kindOf)).toBe("");
  });

  it("says nothing for a host no longer known", () => {
    expect(namedHost("gone", [hosts[0], hosts[1], { id: "box2", name: "Box two" }], kindOf)).toBe("");
  });
});
