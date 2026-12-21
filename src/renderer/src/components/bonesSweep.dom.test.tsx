// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BONES } from "../lib/ease";
import { Arrive, Bone, Bones, Region } from "./bones";

/*
 * A sweep ends with its bone (docs/agents/loading-bones.md "Speed"). A sweep never ends on its own, and one left on a
 * bar taken out of the page keeps the window drawing a frame on every vsync, unseen. jsdom draws no bars, so these
 * lay a layer's bars by hand where Skullet lays them (its shadow root, each with an endless sweep), take them away
 * the ways the app does, and ask the fake `animate` what is still running. The fake `getAnimations` answers as
 * Chromium does: nothing for an element out of the page, though its animations run on.
 */

/** Every endless animation not yet cancelled. A finite one never finishes, as in a window that draws no frame: the caps end every wait. */
const running = new Set<{ effect: { target: Element } }>();
/** Every observer not yet disconnected, with what it watches. */
const watching = new Map<MutationObserver, Node[]>();

class FakeEffect {
  constructor(
    readonly target: Element,
    private readonly frames: Keyframe[],
    private readonly timing: KeyframeEffectOptions,
  ) {}
  getKeyframes = () => this.frames;
  getTiming = () => this.timing;
  getComputedTiming = () => ({ iterations: this.timing.iterations ?? 1 });
}

function fakeAnimate(this: Element, frames: Keyframe[] | null, options?: number | KeyframeAnimationOptions) {
  const timing = typeof options === "number" ? { duration: options } : (options ?? {});
  const endless = timing.iterations === Infinity;
  const animation = {
    effect: new FakeEffect(this, frames ?? [], timing),
    playState: "running",
    playbackRate: 1,
    startTime: null as number | null,
    finished: new Promise<void>(() => {}),
    cancel: () => {
      running.delete(animation);
      animation.playState = "idle";
    },
    finish: () => {},
    updatePlaybackRate: () => {},
  };
  if (endless) running.add(animation);
  return animation as unknown as Animation;
}

const Real = MutationObserver;
class TrackedObserver extends Real {
  observe(target: Node, options?: MutationObserverInit) {
    watching.set(this, [...(watching.get(this) ?? []), target]);
    super.observe(target, options);
  }
  disconnect() {
    watching.delete(this);
    super.disconnect();
  }
}

const proto = Element.prototype as unknown as Record<string, unknown>;
const kept = { animate: proto.animate, getAnimations: proto.getAnimations, rect: proto.getBoundingClientRect };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.advanceTimersByTime(100_000 * ++run);
  running.clear();
  watching.clear();
  proto.animate = fakeAnimate;
  proto.getAnimations = function (this: Element) {
    return this.isConnected ? [...running].filter((animation) => animation.effect.target === this) : [];
  };
  globalThis.MutationObserver = TrackedObserver;
  (globalThis as { KeyframeEffect?: unknown }).KeyframeEffect ??= FakeEffect;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.assign(proto, { animate: kept.animate, getAnimations: kept.getAnimations, getBoundingClientRect: kept.rect });
  globalThis.MutationObserver = Real;
});

let run = 0;
const region = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-region]")!;
const Row = ({ name }: { name: string }) => <p>{name}</p>;

/** Lays `count` bars in each layer of the drawing, as Skullet's measure does: in the layer's shadow root, each sweeping for good. */
function layBars(container: Element, count: number): HTMLElement[] {
  return [...container.querySelectorAll("[skullet-layer]")].flatMap((layer) => {
    const root = layer.shadowRoot ?? layer.attachShadow({ mode: "open" });
    return Array.from({ length: count }, () => {
      const bar = document.createElement("div");
      bar.setAttribute("skullet-rect", "");
      root.append(bar);
      bar.animate([{ backgroundPosition: "0 0" }, { backgroundPosition: "100px 0" }], { duration: 1600, iterations: Infinity });
      return bar;
    });
  });
}

/** A sweep running on something no longer in the page: a frame every vsync that no one sees. */
const strays = () => [...running].filter((animation) => !animation.effect.target.isConnected);
/** An observer of ours still holding something taken out of the page. */
const holders = () =>
  [...watching.values()].flat().filter((node) => !(node instanceof ShadowRoot ? node.host : node).isConnected);

/** Lets the microtasks, the observers' records and the leaving fades' caps run. */
const drain = () => act(async () => void (await vi.advanceTimersByTimeAsync(BONES.leaveCapMs + 1)));

describe("a sweep ends with its bone", () => {
  it("a region's reveal: the bones that leave under the content stop sweeping once they are gone", async () => {
    const view = (loading: boolean) => (
      <Region loading={loading} hold={0} bones={<Row name="Sample" />}>
        <Row name="Real" />
      </Region>
    );
    const { container, rerender } = render(view(true));
    const bars = layBars(container, 3);
    expect(strays()).toEqual([]);
    rerender(view(false));
    await drain();
    expect(container.querySelector("[skullet-loading]")).toBeNull();
    expect([...running].some((animation) => bars.includes(animation.effect.target as HTMLElement))).toBe(false);
    expect(strays()).toEqual([]);
    expect(holders()).toEqual([]);
  });

  it("a remeasure: each bar Skullet's layer drops stops, and the bars it keeps sweep on", async () => {
    const { container, unmount } = render(<Bones hold={0}>{<Row name="Sample" />}</Bones>);
    const [first, second, third] = layBars(container, 3);
    await act(async () => void (await Promise.resolve()));
    // A later draw drops the bars past the count it needs from the end of its layer.
    third.remove();
    second.remove();
    await act(async () => void (await Promise.resolve()));
    expect(strays()).toEqual([]);
    expect(first.getAnimations()).toHaveLength(1);
    expect([second, third].some((bar) => bar.isConnected)).toBe(false);
    // React's reorder takes a node out and puts it back in the same turn: that is no leaving.
    const layer = first.parentNode!;
    layer.append(first);
    await act(async () => void (await Promise.resolve()));
    expect(first.getAnimations()).toHaveLength(1);
    unmount();
    await drain();
    expect(strays()).toEqual([]);
    expect(holders()).toEqual([]);
  });

  it("a reveal's cover over an image on its way stops once Skullet takes it out", async () => {
    const { container } = render(
      <Region loading={false} bones={null}>
        <Row name="Real" />
      </Region>,
    );
    const cover = document.createElement("div");
    cover.setAttribute("skullet-rect", "");
    region(container).append(cover);
    cover.animate([{ backgroundPosition: "0 0" }, { backgroundPosition: "100px 0" }], { duration: 1600, iterations: Infinity });
    await act(async () => void (await Promise.resolve()));
    // Once the image is in, its cover fades and Skullet removes it, its sweep still running.
    cover.remove();
    await act(async () => void (await Promise.resolve()));
    expect(strays()).toEqual([]);
  });

  describe("a lazy surface's fallback, unmounted whole", () => {
    beforeEach(() => {
      // Laid out, so the bridge has a box to lay its copy in.
      proto.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
      // And its text, which the engine reads as the bones leave (`sweepBones`).
      Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    });
    afterEach(() => {
      delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    });

    it("the copy that fades over what took its place stops sweeping with it, and so do the bones it stands for", async () => {
      const fallback = render(<Bones hold={0}>{<Row name="Sample" />}</Bones>);
      const bars = layBars(fallback.container, 4);
      fallback.unmount();
      await act(async () => void (await Promise.resolve()));
      const copy = document.querySelector<HTMLElement>('[data-bones="copy"]');
      expect(copy).not.toBeNull();
      // The copy's bars keep the sweep in step as the fade begins; the bones they stand for are out of the page.
      expect(copy!.querySelectorAll("[skullet-rect]")).toHaveLength(4);
      expect([...running].filter((animation) => copy!.contains(animation.effect.target))).toHaveLength(4);
      expect([...running].some((animation) => bars.includes(animation.effect.target as HTMLElement))).toBe(false);
      await drain();
      expect(copy!.isConnected).toBe(false);
      expect(strays()).toEqual([]);
      expect(holders()).toEqual([]);
    });

    it("the bones put back over content that arrived stop sweeping once that content is in", async () => {
      const fallback = render(<Bones hold={0}>{<Row name="Sample" />}</Bones>);
      layBars(fallback.container, 2);
      // The surface's own content mounts where the bones stood, in the commit that takes them away.
      fallback.rerender(
        <Arrive>
          <Row name="Real" />
        </Arrive>,
      );
      await act(async () => void (await Promise.resolve()));
      await drain();
      expect(document.querySelector("[skullet-loading]")).toBeNull();
      expect(strays()).toEqual([]);
      expect(holders()).toEqual([]);
    });
  });

  it("a lone bone stops sweeping as it unmounts", async () => {
    const { container, unmount } = render(<Bone width={120} height={64} />);
    const bone = container.querySelector<HTMLElement>("[data-bone]")!;
    expect(bone.getAnimations()).toHaveLength(1);
    unmount();
    await drain();
    expect(strays()).toEqual([]);
  });

  it("bones taken out with the page around them stop sweeping", async () => {
    const page = (open: boolean) => (
      <main>
        {open && (
          <section>
            <Bones hold={0}>{<Row name="Sample" />}</Bones>
          </section>
        )}
      </main>
    );
    const { container, rerender } = render(page(true));
    const bars = layBars(container, 5);
    await act(async () => void (await Promise.resolve()));
    rerender(page(false));
    await drain();
    expect(bars.some((bar) => bar.isConnected)).toBe(false);
    expect(strays()).toEqual([]);
  });

  it("a loaded region with no bones or covers skips getAnimations() on mount and unmount", () => {
    const spy = vi.spyOn(Element.prototype, "getAnimations");
    const { unmount } = render(
      <Region loading={false} bones={null}>
        <Row name="Already loaded" />
      </Region>,
    );
    unmount();
    expect(spy).not.toHaveBeenCalled();
  });
});
