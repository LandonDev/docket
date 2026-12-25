import { waitFor } from "@testing-library/react";

/** The element a selector names, once it is there. `waitFor(() => document.querySelector(x))` waits for nothing: null is an answer to it. */
export const untilShown = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document): Promise<E> =>
  waitFor(
    () => {
      const found = root.querySelector<E>(selector);
      if (!found) throw new Error(`nothing on the page matches ${selector}`);
      return found;
    },
    { timeout: 5_000 },
  );
