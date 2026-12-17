// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "../../../components/ui/button";
import * as inbox from "../../../hooks/useInboxUnseen";
import * as masters from "../../../lib/masters";
import { readFileSync } from "node:fs";
import { usePageMarks } from "./pageMarks";

vi.mock("../../../lib/native", async original => ({
  ...await original<typeof import("../../../lib/native")>(), isWebMode: () => false,
}));

function Trigger({ fit }: { fit: string }) {
  const marks = usePageMarks();
  return (
    <div className="one-top" data-fit={fit}>
      <Button size="sm" variant="ghost" className="one-pages"><span>Pages</span>{marks.top}</Button>
    </div>
  );
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(["status-mark", "unread-mark"])("keeps the %s inline except in icon-only fits", slot => {
  vi.spyOn(inbox, "useInboxUnseen").mockReturnValue(true);
  vi.spyOn(masters, "useMastersMark").mockReturnValue(slot === "status-mark" ? "waiting" : null);
  // jsdom does not evaluate viewport queries. Exercise the actual desktop rule.
  const styles = readFileSync("src/renderer/src/oneDocket/features/pages/pages.css", "utf8");
  const desktop = styles.split("@media (min-width: 761px) {")[1]!.split("\n}")[0];
  const view = (fit: string) => <><style>{desktop}</style><Trigger fit={fit} /></>;
  const { container, rerender } = render(view("full"));
  const mark = container.querySelector<HTMLElement>('[data-slot="' + slot + '"]')!;
  expect(mark.previousElementSibling?.textContent).toBe("Pages");
  expect(mark.classList.contains("absolute")).toBe(false);
  for (const fit of ["pages", "dense", "compact", "minimal", "favorites", "history", "full"]) {
    rerender(view(fit));
    const icon = ["pages", "dense", "compact", "minimal"].includes(fit);
    expect(getComputedStyle(mark).position === "absolute").toBe(icon);
  }
});
