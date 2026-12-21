import { describe, expect, it } from "vitest";
import { refKey, threadKey } from "./routes";
import { threadKey as activityThreadKey } from "../features/activity/activity";

describe("fast refKey / threadKey parity with JSON.stringify", () => {
  const cases = [
    ["env_AXPf_aVGh7kfe4eydhNdVQ", "674cced4-8fbd-42a8-b18c-4b29cfa6b9be"],
    ["local", "s1"],
    ['host"quote', "id\\slash"],
    ["line\nbreak", "tab\tid"],
    ["emoji-🚀", "unicode-日本語"],
  ] as const;

  it("matches JSON.stringify byte-for-byte for every host/id pair", () => {
    for (const [host, id] of cases) {
      expect(refKey({ host, workspaceId: id })).toBe(JSON.stringify([host, id]));
      expect(threadKey({ host, sessionId: id })).toBe(JSON.stringify([host, id]));
      expect(activityThreadKey({ host, sessionId: id })).toBe(JSON.stringify(["thread", host, id]));
    }
  });
});
