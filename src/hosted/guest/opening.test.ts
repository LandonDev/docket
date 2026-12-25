import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAGES_FROM, TRUE_SIZE_FROM } from "./opening";

describe("the view a styled document opens in on the guest's page", () => {
  it("holds the app's own two widths", () => {
    const pane = readFileSync(join(__dirname, "../../renderer/src/work/docs/DocumentCanvas.tsx"), "utf8");
    expect(pane).toContain(`export const PAGES_FROM = ${PAGES_FROM};`);
    expect(pane).toContain(`export const TRUE_SIZE_FROM = ${TRUE_SIZE_FROM};`);
  });
});
