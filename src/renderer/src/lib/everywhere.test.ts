import { describe, expect, it } from "vitest";
import type { EnvironmentStatus } from "./connection/types";
import { everywhereEnvironment } from "./everywhere";

const said = (kinds: Record<string, { kind: string }>, environmentId?: string): EnvironmentStatus =>
  ({ lastHello: { kinds, ...(environmentId ? { environmentId } : {}) } }) as unknown as EnvironmentStatus;

describe("everywhereEnvironment", () => {
  it("is this window's own computer unless the box's host list marks it managed", () => {
    const given = new Map([
      ["local", said({}, "env_pc")],
      ["env_box", said({ env_pc: { kind: "given" } }, "env_box")],
    ]);
    expect(everywhereEnvironment("local", given)).toBe("local");
    expect(everywhereEnvironment("local", new Map())).toBe("local");
  });
  it("is the box on a managed computer: nothing of his is copied there", () => {
    // The window's slot is "local"; the box names the computer by its real id.
    const managed = new Map([
      ["local", said({}, "env_pc")],
      ["env_box", said({ env_pc: { kind: "managed" } }, "env_box")],
    ]);
    expect(everywhereEnvironment("local", managed)).toBe("env_box");
    // Another computer marked managed is not this one.
    const other = new Map([
      ["local", said({}, "env_pc")],
      ["env_box", said({ env_other: { kind: "managed" } }, "env_box")],
    ]);
    expect(everywhereEnvironment("local", other)).toBe("local");
  });
});
