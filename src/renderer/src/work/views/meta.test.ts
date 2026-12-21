import { describe, expect, it } from "vitest";
import { WORK_VIEW_META, workViewRowMeta } from "./meta";
import { WORK_VIEWS, workViewRows } from "./registry";

describe("WORK_VIEW_META matches WORK_VIEWS row for row", () => {
  it("keeps identical ids, labels, icons, orders, and parent views", () => {
    expect(Object.keys(WORK_VIEW_META).sort()).toEqual(Object.keys(WORK_VIEWS).sort());
    for (const view of Object.values(WORK_VIEWS)) {
      const meta = WORK_VIEW_META[view.id];
      expect(meta).toEqual({
        id: view.id,
        label: view.label,
        icon: view.icon,
        order: view.order,
        ...(view.inside ? { inside: view.inside } : {}),
      });
    }
    expect(workViewRowMeta().map((v) => v.id)).toEqual(workViewRows().map((v) => v.id));
  });
});
