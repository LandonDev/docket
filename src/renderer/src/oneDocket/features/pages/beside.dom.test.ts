// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { pageSpace, prefersBeside, rememberBeside, sharePage } from "./beside";

afterEach(() => { document.body.replaceChildren(); });

it("shares only the named parked leaf and restores its previous state", () => {
  document.body.innerHTML = `<div class="one-window"><main class="app-shell">
    <div class="tab-parked" data-parked="true"><div data-pane-id="other"></div></div>
    <div class="tab-parked" data-parked="true"><div data-pane-id="mine"></div></div>
  </main></div>`;
  const space = pageSpace("mine")!;
  const restore = sharePage(space);
  expect(space.pane.hasAttribute("data-parked")).toBe(false);
  expect(space.body.dataset.pageSpace).toBe("split");
  expect(pageSpace("other")!.pane.dataset.parked).toBe("true");
  restore();
  expect(space.pane.dataset.parked).toBe("true");
  expect(space.body.dataset.pageSpace).toBeUndefined();
  const release = sharePage(space);
  space.pane.classList.remove("tab-parked");
  release();
  expect(space.pane.dataset.parked).toBeUndefined();
});

it("leaves a split, duplicate panes and a missing pane parked", () => {
  document.body.innerHTML = `<div class="one-window"><main class="app-shell">
    <div class="tab-parked"><div data-pane-id="one"></div><div data-pane-id="two"></div></div>
    <div class="tab-parked"><div data-pane-id="one"></div></div>
  </main></div>`;
  for (const id of ["one", "two", "three"]) expect(pageSpace(id)).toBeUndefined();
});

it("keeps the page-only choice per project, independent of tab and repo", () => {
  expect(prefersBeside("job:school")).toBe(true);
  rememberBeside("job:school", false);
  expect(prefersBeside("job:school")).toBe(false);
  expect(prefersBeside("job:office")).toBe(true);
  rememberBeside("job:school", true);
  expect(prefersBeside("job:school")).toBe(true);
});

it("uses one title for the named project thread paired with a diff only", async () => {
  const { newTab, newFileTab, openEditorTabBeside } = await import("../../../lib/layout");
  const { markReview } = await import("./beside");
  const tab = newTab("mine");
  document.body.innerHTML = `<div class="one-window"><div data-project-heading="mine"></div>
    <div data-pane-id="mine"><div data-pane-header></div></div></div>`;
  expect(markReview(openEditorTabBeside(tab, newFileTab("/file", "/")))).toBeUndefined();
  const review = openEditorTabBeside(tab, newFileTab("/file", "/", true));
  const release = markReview(review);
  expect(document.querySelector("[data-project-review] [data-pane-header]")).toBeTruthy();
  release?.();
  expect(document.querySelector("[data-project-review]")).toBeNull();
  document.querySelector("[data-project-heading]")!.setAttribute("data-project-heading", "other");
  expect(markReview(review)).toBeUndefined();
});
