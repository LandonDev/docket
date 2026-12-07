import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MastersState } from "@shared/mastersRules";

const feed = vi.hoisted(() => ({ send: null as ((state: MastersState) => void) | null, watches: 0 }));
vi.mock("./native", () => ({
  masters: {
    watch: (cb: (state: MastersState) => void) => {
      feed.send = cb;
      feed.watches += 1;
    },
    ack: () => undefined,
  },
}));

import { AGE_TICK_MS, useMasters, useMastersMark } from "./masters";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

const state = (over: Partial<MastersState["masters"][number]["brief"]> = {}): MastersState => ({
  hosts: [{ id: "box", name: "The box", up: true }],
  masters: [{ hostId: "box", brief: { id: "m1", title: "Docket Philosophy", status: "running", line: "Landing", lineAt: NOW, needs: [], failedStep: null, threads: [], failure: null, updatedAt: NOW, ...over } }],
  ready: true,
});

// One module for the file: the subscription is the window's, begun by the first reader and kept.
describe("the window's masters", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("is not ready, with nothing held, until the main process answers", () => {
    let seen: MastersState | null = null;
    const Probe = () => {
      seen = useMasters().state;
      return null;
    };
    render(<Probe />).unmount();
    expect(seen).toEqual({ hosts: [], masters: [], ready: false });
  });

  it("is one subscription for the window's life: readers come and go, and a reader that comes back finds the rows as last heard", () => {
    const Mark = () => <span>{useMastersMark() ?? "none"}</span>;
    const a = render(<Mark />);
    const b = render(<Mark />);
    expect(feed.watches).toBe(1);
    act(() => feed.send?.(state()));
    a.unmount();
    b.unmount();
    // with the last reader gone the watch is still held: a host out of reach keeps its masters
    let seen: MastersState | null = null;
    const Probe = () => {
      seen = useMasters().state;
      return null;
    };
    render(<Probe />).unmount();
    expect(feed.watches).toBe(1);
    expect(seen!.masters.map((m) => m.brief.title)).toEqual(["Docket Philosophy"]);
  });

  it("marks the rail while a master needs him, and lets go when the item expires with no word from a host", () => {
    let mark: string | null = "";
    const Probe = () => {
      mark = useMastersMark();
      return null;
    };
    const view = render(<Probe />);
    act(() => feed.send?.(state()));
    expect(mark).toBeNull();
    act(() => feed.send?.(state({ needs: [{ id: "n", title: "Enter the code", at: NOW, expiresAt: NOW + 5000 }] })));
    expect(mark).toBe("waiting");
    act(() => void vi.advanceTimersByTime(5100));
    expect(mark).toBeNull();
    view.unmount();
  });

  it("a reader that opens after a quiet spell reads the time as it is, not the last push's: an item that expired since is gone", () => {
    const Probe = ({ out }: { out: { mark: string | null; now: number } }) => {
      out.mark = useMastersMark();
      out.now = useMasters().now;
      return null;
    };
    const first = { mark: "" as string | null, now: 0 };
    const view = render(<Probe out={first} />);
    act(() => feed.send?.(state({ needs: [{ id: "n", title: "Enter the code", at: NOW, expiresAt: NOW + 5000 }] })));
    expect(first.mark).toBe("waiting");
    view.unmount();
    // ten minutes pass with no push and no reader
    vi.setSystemTime(NOW + 10 * MIN);
    const late = { mark: "" as string | null, now: 0 };
    render(<Probe out={late} />).unmount();
    expect(late.now).toBe(NOW + 10 * MIN);
    expect(late.mark).toBeNull();
    vi.setSystemTime(NOW);
  });

  it("waits once for an expiry, then goes back to the minute", () => {
    let now = 0;
    const Probe = () => {
      now = useMasters().now;
      return null;
    };
    const view = render(<Probe />);
    act(() => feed.send?.(state({ needs: [{ id: "n", title: "Enter the code", at: NOW, expiresAt: NOW + 5000 }] })));
    act(() => void vi.advanceTimersByTime(5100));
    const afterExpiry = now;
    expect(afterExpiry).toBeGreaterThanOrEqual(NOW + 5000);
    // nothing more is due: no tick until the minute
    act(() => void vi.advanceTimersByTime(30_000));
    expect(now).toBe(afterExpiry);
    act(() => void vi.advanceTimersByTime(AGE_TICK_MS));
    expect(now).toBeGreaterThan(afterExpiry);
    view.unmount();
  });

  it("reads a row's age again each minute", () => {
    let now = 0;
    const Probe = () => {
      now = useMasters().now;
      return null;
    };
    const view = render(<Probe />);
    act(() => feed.send?.(state()));
    expect(now).toBe(NOW);
    act(() => void vi.advanceTimersByTime(AGE_TICK_MS));
    expect(now).toBe(NOW + MIN);
    view.unmount();
  });
});
