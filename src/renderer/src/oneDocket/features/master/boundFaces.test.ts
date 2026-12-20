/**
 * The faces OneApp binds beside a master's work log (OneApp.tsx): the sister's with her tab mark and her fold-control
 * dot, Resources' with neither, both lazy.
 */
import { describe, expect, it } from "vitest";
import { resourcesFace } from "../resources/face";
import { sisterFace } from "../sister";

describe("the faces One Docket binds", () => {
  it("the sister marks her tab and the folded pane's control; Resources marks nothing", () => {
    expect(sisterFace.Mark).toBeTypeOf("function");
    expect(sisterFace.Unseen).toBeTypeOf("function");
    expect(resourcesFace.Mark).toBeUndefined();
    expect(resourcesFace.Unseen).toBeUndefined();
    for (const face of [sisterFace, resourcesFace]) expect((face.Body as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.lazy"));
  });
});
