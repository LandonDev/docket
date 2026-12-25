// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DISCLOSURE_CHEVRON } from "../../components/ui/disclosure";
import { ActionLine } from "./ActionLine";

/* TRANSCRIPT.md: hover lifts a line's verb and chevron to foreground at
   once; only the chevron's turn animates, and that turn is the one
   disclosure (`DISCLOSURE_CHEVRON`, `rotate-90`). */

afterEach(cleanup);

/** The class of the one svg under `root` that carries the disclosure recipe. */
const chevronOf = (root: HTMLElement) => {
  const svg = [...root.querySelectorAll("svg")].find((s) => (s.getAttribute("class") ?? "").includes(DISCLOSURE_CHEVRON));
  if (!svg) throw new Error("no disclosure chevron");
  return svg.getAttribute("class")!;
};
const noOwnTiming = (cls: string) => expect(cls).not.toMatch(/duration-\(--dur-(?:fast|hover)\)|transition-\[|transition-colors|rotate-180/);

describe("a transcript line lifts at once", () => {
  it("ActionLine: the verb carries no colour transition; the chevron is the one disclosure", () => {
    const Line = () => {
      const [open, setOpen] = useState(false);
      return <ActionLine glyph={<span />} verb="Ran" object="bun test" label="Ran bun test" open={open} onToggle={() => setOpen(!open)} />;
    };
    const { container } = render(<Line />);
    const verb = screen.getByText("Ran");
    expect(verb.closest("[class*='group-hover/action:text-foreground']")).not.toBeNull();
    let el: HTMLElement | null = verb;
    for (; el && el !== container; el = el.parentElement) expect(el.className).not.toMatch(/transition-\[color\]|transition-colors/);
    const chevron = chevronOf(container);
    noOwnTiming(chevron);
    // Keyboard focus lifts the verb and the chevron, as hover does.
    expect(verb.closest("[class*='group-has-focus-visible/action:text-foreground']")).not.toBeNull();
    for (const c of ["group-hover/action:text-foreground", "group-has-focus-visible/action:text-foreground"]) expect(chevron).toContain(c);
    expect(chevron).not.toContain("rotate-90");
    fireEvent.click(screen.getByRole("button", { name: "Ran bun test" }));
    expect(chevronOf(container)).toContain("rotate-90");
  });

});
