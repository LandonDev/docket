// @vitest-environment jsdom
/**
 * 1.0.524's "Couldn't load": the Work switch remembered a far computer, and the Outbox store, read when its chunk
 * landed, asked the registry for that computer's link before its lane had joined. The throw failed the chunk and
 * every chunk that imports it. A remembered computer is no host to ask until this window holds its link.
 */
import { afterEach, expect, it } from "vitest";

afterEach(() => localStorage.clear());

it("loads the Outbox and digest stores while a remembered computer has no link yet", async () => {
  localStorage.setItem("work.on.v1", JSON.stringify(["env_far"]));
  const { registry } = await import("../../lib/connection");
  const { workSwitch } = await import("../../lib/workSwitch");
  const off = workSwitch.connect(registry);
  try {
    await expect(import("./store")).resolves.toBeDefined();
    await expect(import("./requests")).resolves.toBeDefined();
    await expect(import("../digest/store")).resolves.toBeDefined();
    // The rail keeps the Work heading it had; nothing is asked of the computer until its link is here.
    expect(workSwitch.anyOn()).toBe(true);
    expect([...workSwitch.hosts()]).toEqual([]);
  } finally {
    off();
  }
});
