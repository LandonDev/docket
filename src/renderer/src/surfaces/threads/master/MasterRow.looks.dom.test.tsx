// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";

vi.mock("../../../lib/looks", () => ({
  useLookImage: (_env: string, path: string | undefined) => ({ src: path ? `data:${path}` : null, state: path ? "ready" : "failed", fail: () => {} }),
}));

import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A prototype's row on its master's board (docs/agents/prototype-threads.md):
 * showing looks it sits under Needs you, its line says how many, and the
 * newest round rides under it as small pictures that take no press.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
const looks: NonNullable<BoardDigest["looks"]> = {
  count: 5,
  round: 1,
  showing: true,
  thumbs: [
    { id: "a", title: "Head", thumb: "/att/a.thumb.png" },
    { id: "b", title: "Feed", thumb: "/att/b.thumb.png" },
    { id: "c", title: "Two modes", thumb: "/att/c.thumb.png" },
    { id: "d", title: "Rail only" },
  ],
};
const row = (digest: BoardDigest, group: "needs" | "working" | "landed" = "needs", dense = false) =>
  render(
    <MasterRowView
      {...base}
      meta={{ ...base.meta, id: "p", title: "Menu looks", threadType: "prototype", status: "idle", busySince: null }}
      agents={null}
      digest={digest}
      group={group}
      dense={dense}
    />,
  ).container;

afterEach(cleanup);

describe("a prototype's row on the master board", () => {
  it("showing looks: the line asks for a pick and says the look the strip leaves out, and the newest round's pictures sit under it", () => {
    const container = row({ looks });
    expect(container.querySelector("[data-row-status]")!.textContent).toBe("Pick a look, 1 more in the thread");
    const strip = container.querySelector("[data-look-strip]")!;
    expect(strip.children).toHaveLength(4);
    expect([...strip.querySelectorAll("img")].map((img) => [img.getAttribute("alt"), img.getAttribute("src")])).toEqual([
      ["Head", "data:/att/a.thumb.png"],
      ["Feed", "data:/att/b.thumb.png"],
      ["Two modes", "data:/att/c.thumb.png"],
    ]);
    // The pictures take no press of their own: the row's press opens the thread, where he picks.
    expect(strip.querySelector("button, a, [role=button]")).toBeNull();
  });

  it("draws no pictures while it still builds the round, once he has picked, or on another thread's row", () => {
    expect(row({ looks: { ...looks, showing: false } }, "working").querySelector("[data-look-strip]")).toBeNull();
    const picked = row({ looks: { ...looks, showing: false, picked: "Feed" } }, "landed", true);
    expect(picked.querySelector("[data-look-strip]")).toBeNull();
    expect(picked.querySelector("[data-row-status]")!.textContent).toBe("Picked Feed");
    expect(row({}, "working").querySelector("[data-look-strip]")).toBeNull();
  });
});
