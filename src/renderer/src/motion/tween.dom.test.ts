// @vitest-environment jsdom
import { animate } from "motion/react";
import { describe, expect, it } from "vitest";
import { SPRING_GLIDE } from "../lib/ease";
import { tween } from "./tween";

function run(from: number, to: number, options: Parameters<typeof tween>[2]): Promise<{ values: number[]; ms: number }> {
  const values: number[] = [];
  const start = performance.now();
  return new Promise((done) => {
    tween(from, to, { ...options, onUpdate: (v) => values.push(v), onComplete: () => done({ values, ms: performance.now() - start }) });
  });
}

describe("tween", () => {
  it("reads a duration in seconds, as animate does", async () => {
    const { values, ms } = await run(0, 100, { duration: 0.12, ease: "linear" });
    expect(values.at(-1)).toBe(100);
    expect(ms).toBeGreaterThan(90);
    expect(ms).toBeLessThan(1000);
  });

  it("springs as animate does, to the target exactly, carrying a release's velocity", async () => {
    const { values } = await run(0, 100, { ...SPRING_GLIDE, velocity: 8000 });
    const theirs = await new Promise<number[]>((done) => {
      const seen: number[] = [];
      animate(0, 100, { ...SPRING_GLIDE, velocity: 8000, onUpdate: (v) => seen.push(v), onComplete: () => done(seen) });
    });
    expect(theirs.at(-1)).toBe(100);
    expect(values.at(-1)).toBe(100);
    // SPRING_GLIDE is overdamped: the release's speed brings it most of the way in its first frames, and it never
    // passes the target, as with animate.
    expect(Math.max(...values)).toBe(100);
    expect(Math.max(...theirs)).toBe(100);
    expect(Math.abs(values.length - theirs.length)).toBeLessThanOrEqual(Math.ceil(theirs.length / 3));
  });

  it("stops where it is", async () => {
    const values: number[] = [];
    const glide = tween(0, 100, { duration: 0.3, onUpdate: (v) => values.push(v) });
    await new Promise((r) => setTimeout(r, 60));
    glide.stop();
    const seen = values.length;
    await new Promise((r) => setTimeout(r, 120));
    expect(values.length).toBe(seen);
    expect(values.at(-1) ?? 0).toBeLessThan(100);
  });
});
