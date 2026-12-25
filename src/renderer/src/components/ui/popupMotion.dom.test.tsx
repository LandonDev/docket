// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

afterEach(cleanup);

const classesOf = (selector: string) => document.querySelector(selector)!.className.split(/\s+/);

/** A popup enters through CSS @starting-style (which a popup mounted open gets
 *  too, where Base UI sets no starting status) and leaves on data-ending-style;
 *  no enter or exit keyframes, so a close mid-open turns back from where it is. */
function expectTransitions(classes: string[]) {
  expect(classes.some((c) => /^transition-/.test(c))).toBe(true);
  expect(classes).toContain("starting:opacity-0");
  expect(classes).toContain("data-ending-style:opacity-0");
  expect(classes.some((c) => /animate-(in|out)|fade-in|fade-out|zoom-|slide-in|slide-out/.test(c))).toBe(false);
}

describe("popups move on transitions", () => {
  it("a dialog rises 4px from its centred place, and the full viewer from its own", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    let classes = classesOf("[data-slot=dialog-content]");
    expectTransitions(classes);
    // The starting translate keeps the -50% centring, or the dialog would jump half its height.
    expect(classes).toEqual(expect.arrayContaining(["-translate-y-1/2", "starting:translate-y-[calc(-50%+4px)]", "starting:scale-95", "data-ending-style:scale-[0.98]"]));
    const overlay = classesOf("[data-slot=dialog-overlay]");
    expectTransitions(overlay);
    expect(overlay).toContain("bg-scrim");
    cleanup();
    render(
      <Dialog open>
        <DialogContent size="full">
          <DialogTitle>Image</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    classes = classesOf("[data-slot=dialog-content]");
    expect(classes).toContain("starting:translate-y-1");
    expect(classes).not.toContain("starting:translate-y-[calc(-50%+4px)]");
  });

});

describe("the reduced-motion block", () => {
  it("narrows every popup's transitions to a --dur-fast opacity fade, with no keyframe variables", () => {
    const css = readFileSync(resolve(__dirname, "../../index.css"), "utf8");
    const start = css.indexOf("/* Reduced motion: an overlay keeps a --dur-fast fade");
    const block = css.slice(start, css.indexOf("\n}\n", start));
    expect(start).toBeGreaterThan(0);
    expect(block).not.toMatch(/--tw-(enter|exit)/);
    expect(block).not.toMatch(/animation-duration/);
    expect(block).toMatch(/transition-property: opacity;/);
    expect(block).toMatch(/transition-duration: var\(--dur-fast\);/);
    for (const slot of ["dialog-content", "sheet-content", "popover-content", "dropdown-menu-content", "context-menu-content", "select-content"]) expect(block).toContain(`[data-slot="${slot}"]`);
  });

  it("keeps the scrim a token in both themes", () => {
    const css = readFileSync(resolve(__dirname, "../../index.css"), "utf8");
    expect(css.match(/--scrim: rgb\(0 0 0 \/ [\d.]+\);/g)).toHaveLength(2);
    expect(css).toContain("--color-scrim: var(--scrim);");
  });
});
