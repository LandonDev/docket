// @vitest-environment jsdom
/** Work's one face, on the shared Avatar: every size's pixels, its initials at 11px medium, one letter under 24px, a given picture drawn as it is once it loads. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Face, type FaceSize } from "./face";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const face = (size: FaceSize, name = "Dana Lee", src?: string) => {
  const { container } = render(<Face name={name} size={size} src={src} />);
  return container.querySelector<HTMLElement>("[data-slot=avatar]")!;
};

describe("a face", () => {
  it("holds Work's initials, one letter under 24px and two from 24px, an address read by its parts", () => {
    expect(face("bar").textContent).toBe("D");
    cleanup();
    expect(face("line").textContent).toBe("D");
    cleanup();
    expect(face("row").textContent).toBe("DL");
    cleanup();
    expect(face("row", "dana.lee@purdue.edu").textContent).toBe("DL");
  });

  it("draws a picture the page may show as it is, with no read of its bytes, once it has loaded", () => {
    // jsdom loads no image: a picture the browser has at once (decoded, `complete`) stands in for one.
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        naturalWidth = 1;
        src = "";
      },
    );
    const el = face("bar", "Dana Lee", "https://lh3.googleusercontent.com/a/dana");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("https://lh3.googleusercontent.com/a/dana");
  });

});
