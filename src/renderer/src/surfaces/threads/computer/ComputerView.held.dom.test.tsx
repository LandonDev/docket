// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Capability } from "@shared/capabilities";
import { DEGRADED_GRACE_MS } from "../../../lib/connection/degraded";
import { registry } from "../../../lib/connection/registry";
import { ComputerView, type ComputerViewProps } from "./ComputerView";

/**
 * D5 for the Computer section's Stop (docs/DESIGN.md "Loading and empty states"): a key that may not stop a computer is
 * not offered Stop; a host whose link drops keeps Stop live through the link's grace, then holds it in place with the
 * link's words, so no one who may stop a computer that is acting ever finds the press gone.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const noop = (): void => {};
const view = (over: Partial<ComputerViewProps> = {}) => (
  <ComputerView
    sessions={[{ id: "s1", label: "Untitled in TextEdit", host: "box" }]}
    pinned={false}
    viewport={null}
    running={[]}
    groups={[]}
    openId={null}
    read={{ open: false, text: null }}
    status="ready"
    more={false}
    onSelect={noop}
    onFollow={noop}
    onStop={noop}
    onToggleRead={noop}
    onRetry={noop}
    onOlder={noop}
    {...over}
  />
);
const keyed = (caps: Capability[]) => ({ transport: "open", lastHello: { environmentId: "box", contract: 3, caps, key: { id: "k", name: "A paired laptop" } } }) as never;

describe("the Computer section's Stop", () => {
  it("gives the section's Stop to no key that may only read", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(keyed(["read"]));
    render(view());
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    cleanup();
    vi.spyOn(registry, "statusOf").mockReturnValue(keyed(["read", "operate"]));
    render(view());
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps the section's Stop through the link's grace, then holds it in place with the link's words", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "box", name: "box", routes: [], credentialRef: null }] as never);
      vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "reconnecting", lastHello: null } as never);
      render(view());
      expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(false);
      await act(async () => {
        vi.advanceTimersByTime(DEGRADED_GRACE_MS + 100);
      });
      const stop = screen.getByRole("button", { name: "Stop" });
      expect(stop.hasAttribute("disabled")).toBe(true);
      expect(stop.closest("[data-held]")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
