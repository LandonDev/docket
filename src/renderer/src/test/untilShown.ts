import { waitFor } from "@testing-library/react";

/** The element a selector names, once it is there. `waitFor(() => document.querySelector(x))` waits for nothing: null is an answer to it. */
export const untilShown = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document): Promise<E> =>
  waitFor(() => {
    const found = root.querySelector<E>(selector);
    if (!found) throw new Error(`nothing on the page matches ${selector}`);
    return found;
  });

/** Waits until no bones stand on the page. A read that takes a moment draws them, and going out they lie over the content with its words and marks a second time. */
export const bonesGone = (): Promise<void> =>
  waitFor(() => {
    if (document.querySelector("[data-region][data-bones]")) throw new Error("bones still stand on the page");
  });
