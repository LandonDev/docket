// @vitest-environment jsdom
/** An agent's held change to a shared Word document or deck: each change as the words before and after. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { View } from "./EditActView";

afterEach(cleanup);
const show = (payload: unknown) => render(<View item={{ kind: "office.edit", payload } as never} env="mac" />);
const changes = (el: HTMLElement) => [...el.querySelectorAll("[data-change]")] as HTMLElement[];

describe("the office change's view", () => {
  it("draws a replace as the app, then the words struck and the words after, and no key, host or hash", () => {
    const p = { host: "env_mac", app: "word", key: "/Users/l/OneDrive-Purdue/Brief.docx", name: "Brief.docx", edit: { find: "We ship in March", replace: "We ship in May" }, places: 1, base: "abc" };
    const { container } = show(p);
    expect([...container.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["In"]);
    expect(container.querySelector("dd")!.textContent).toBe("Word");
    const [one] = changes(container);
    expect(one!.querySelector("del")!.textContent).toBe("Replace: We ship in March");
    expect(one!.querySelector("ins")!.textContent).toBe("With: We ship in May");
    expect(container.textContent).not.toMatch(/OneDrive|env_mac|abc/);
    expect(container.querySelector('[data-slot="act-payload"]')).toBeTruthy();
  });

  it("draws an insert as where it goes and its words, words with nothing to see by their escapes", () => {
    const { container } = show({ app: "word", name: "Brief.docx", edit: { insert: "​", at: "end" } });
    const [one] = changes(container);
    expect(one!.querySelector("p")!.textContent).toBe("At the end");
    expect(one!.querySelector("del")).toBeNull();
    expect(one!.querySelector("ins")!.textContent).toBe('Add: "\\u200b"');
  });

  it("takes the generic view when there is no change to draw", () => {
    const { container } = show("not a payload");
    expect(container.textContent).toBe("Its details could not be read.");
  });
});
