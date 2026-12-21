// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { glideToFoot, glideToRow, gliding, PARK, stopGlide } from "./footGlide";

const h = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../../lib/motion", () => ({ reducedMotion: () => h.reduced }));

/** A scroller with a layout jsdom does not give: 400px of pane over a page the test grows. */
function pane(scrollHeight: number) {
  const el = document.createElement("div");
  let top = 0;
  let height = scrollHeight;
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 400 });
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => height });
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => void (top = Math.min(v, height - 400)) });
  return { el, grow: (by: number) => void (height += by), foot: () => height - 400 };
}

let frames: ((now: number) => void)[] = [];
let clock = 0;
const frame = (ms = 16) => {
  clock += ms;
  const due = frames;
  frames = [];
  for (const f of due) f(clock);
};
beforeEach(() => {
  h.reduced = false;
  frames = [];
  clock = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.stubGlobal("requestAnimationFrame", (f: (now: number) => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void (frames[id - 1] = () => {}));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("eases to the foot over frames, never past it, and follows a foot that moves", () => {
  const { el, grow, foot } = pane(1000);
  glideToFoot(el);
  expect(el.scrollTop).toBe(0);
  frame();
  frame();
  const early = el.scrollTop;
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(foot());
  // Her words grow the page mid-glide: the same glide carries on to the new foot.
  grow(200);
  glideToFoot(el);
  for (let i = 0; i < 80; i++) frame();
  expect(el.scrollTop).toBe(foot());
  expect(gliding(el)).toBe(false);
});

it("his hand ends it where it is", () => {
  const { el, foot } = pane(1000);
  glideToFoot(el);
  frame();
  frame();
  const at = el.scrollTop;
  stopGlide(el);
  for (let i = 0; i < 20; i++) frame();
  expect(el.scrollTop).toBe(at);
  expect(at).toBeLessThan(foot());
  expect(gliding(el)).toBe(false);
});

it("under reduced motion the page is at its foot in the same pass", () => {
  h.reduced = true;
  const { el, foot } = pane(1000);
  glideToFoot(el);
  expect(el.scrollTop).toBe(foot());
  expect(frames).toHaveLength(0);
});

it("brings a row's head to the pane's top from below it, and takes a new place mid-glide", () => {
  const { el, foot } = pane(2000);
  el.scrollTop = foot();
  // The row sits 700px down the page: its head goes 12px under the pane's top edge.
  const row = document.createElement("li");
  el.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  row.getBoundingClientRect = () => ({ top: 100 + 700 - el.scrollTop }) as DOMRect;
  glideToFoot(el);
  glideToRow(el, row);
  for (let i = 0; i < 120; i++) frame();
  expect(el.scrollTop).toBe(688);
  expect(gliding(el)).toBe(false);
});

it("runs the length the transcript's glides run, and from more than 2.5 panes away starts that far short", () => {
  const { el, foot } = pane(10_000);
  glideToFoot(el, PARK);
  // 9,600px to go in a 400px pane: it starts 1,000px short, so the rows it passes are the last ones.
  expect(el.scrollTop).toBe(foot() - 1000);
  for (let ms = 0; ms < 280; ms += 16) frame();
  expect(gliding(el)).toBe(true);
  frame(40);
  expect(el.scrollTop).toBe(foot());
  expect(gliding(el)).toBe(false);
});
