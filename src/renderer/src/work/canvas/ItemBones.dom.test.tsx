import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ItemBones } from "./ItemBones";

afterEach(cleanup);

const drawn = (root: Element) => [...root.querySelectorAll("[skullet-loading] p")];

describe("a document item's bones", () => {
  it("draw a title known at once as it is, outside the bones, and no sample title beside it", () => {
    const { container, getByRole } = render(<ItemBones title={<h1>Run of show</h1>} />);
    const title = getByRole("heading", { name: "Run of show" });
    expect(title.closest("[skullet-loading]")).toBeNull();
    expect(drawn(container).some((p) => p.className.includes("text-lg"))).toBe(false);
  });

});
