import { describe, expect, it } from "vitest";
import type { EnvironmentStatus } from "./connection/types";
import { everywhereEnvironment } from "./everywhere";

const said = (kinds: Record<string, { kind: string }>): EnvironmentStatus => ({ lastHello: { kinds } }) as unknown as EnvironmentStatus;

describe("everywhereEnvironment", () => {
  it("is this window's own computer unless the box's host list marks it managed", () => {
    const given = new Map([
      ["local", said({})],
      ["env_box", said({ local: { kind: "given" } })],
    ]);
    expect(everywhereEnvironment("local", given)).toBe("local");
    expect(everywhereEnvironment("local", new Map())).toBe("local");
  });
  it("is the box on a managed computer: nothing of his is copied there", () => {
    const managed = new Map([
      ["local", said({ local: { kind: "managed" } })],
      ["env_box", said({ local: { kind: "managed" } })],
    ]);
    expect(everywhereEnvironment("local", managed)).toBe("env_box");
  });
});
