import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { SERVERS_PARTS } from "./parts";

describe("the Servers page's bodies", () => {
  it("each load alone and draw from the state with no host", async () => {
    const state = new FakeServers({ state: sampleServers() }).state();
    for (const [id, chunk] of Object.entries(SERVERS_PARTS)) {
      const { Body } = await chunk.load();
      const { unmount } = render(<Body env="env_box" state={state} call={() => new Promise<never>(() => {})} serverId={null} onServer={vi.fn()} />);
      expect(chunk.name).toMatch(/^servers-/);
      expect(id).toBeTruthy();
      unmount();
    }
  });
});
