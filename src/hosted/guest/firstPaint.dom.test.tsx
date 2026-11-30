/**
 * The guest page's first paint (docs/agents/loading-bones.md "The guest's page"): index.html holds the page's bones as
 * the app draws them (bones.tsx `GuestPageBones`), each drawing followed by Skullet's script (public/bones.js), so the
 * bones stand before any of the app's code has come and nothing moves when the app's own take their place. This test
 * is what writes them: `UPDATE_FIRST_PAINT=1` rewrites both files from the components, and without it a file that
 * differs from them fails.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bonesPreviewScript, bonesReady } from "@renderer/components/bones";
import { GuestPageBones, marksOf } from "./bones";
import { handOver } from "./firstPaint";

const HTML = resolve(__dirname, "index.html");
const BOOT = resolve(__dirname, "../public/bones.js");
const OPEN = "<!-- The page's first paint, from bones.tsx (firstPaint.dom.test.tsx writes it). -->";
const CLOSE = "<!-- /first paint -->";

/** The first paint as the page draws it: the app's bones, shown, each drawing followed by the script that measures it. */
async function firstPaint(): Promise<string> {
  await bonesReady();
  const { container } = render(
    <div data-guest-first="" aria-hidden="true">
      <GuestPageBones />
    </div>,
  );
  const page = container.firstElementChild!;
  // Shown from the first paint: the HTML's own hold is its stylesheet's (guest.css `--bones-hold`).
  for (const region of page.querySelectorAll('[data-bones="held"]')) region.setAttribute("data-bones", "shown");
  for (const drawing of page.querySelectorAll("[skullet-loading]")) drawing.insertAdjacentHTML("afterend", '<script src="/bones.js"></script>');
  return page.outerHTML;
}

afterEach(cleanup);

describe("the guest page's first paint", () => {
  it("is the app's own bones, each drawing measured by Skullet's script", async () => {
    const drawn = await firstPaint();
    const html = readFileSync(HTML, "utf8");
    const at = html.indexOf(OPEN);
    const end = html.indexOf(CLOSE);
    expect(at, "index.html marks where its first paint goes").toBeGreaterThan(-1);
    const kept = html.slice(at + OPEN.length, end).trim();
    const boot = bonesPreviewScript();
    expect(boot).toContain("skullet");
    if (process.env.UPDATE_FIRST_PAINT) {
      writeFileSync(HTML, `${html.slice(0, at + OPEN.length)}\n    ${drawn}\n    ${html.slice(end)}`);
      writeFileSync(BOOT, `${boot}\n`);
      return;
    }
    expect(kept, "index.html's first paint is not the bones' drawing: run this test with UPDATE_FIRST_PAINT=1").toBe(drawn);
    expect(readFileSync(BOOT, "utf8").trim(), "public/bones.js is not the engine's script: run this test with UPDATE_FIRST_PAINT=1").toBe(boot.trim());
    // Six drawings: the line, the document's text and its format row, the sheet's format row, formula bar, grid and tabs.
    expect(drawn.match(/<script src="\/bones.js"><\/script>/g)).toHaveLength(7);
  });

  it("follows the page's root, after the app's own", () => {
    const html = readFileSync(HTML, "utf8");
    expect(html.indexOf('<div id="root"></div>')).toBeLessThan(html.indexOf(OPEN));
    // Skullet's script needs nothing of the app's: it is a plain script of the page's own origin, which its CSP allows.
    expect(html).toContain("script-src 'self'");
  });
});

describe("the marks", () => {
  it("say the body, the format row, Download and the margin from what is known of the link", () => {
    expect(marksOf({})).toEqual({ "data-guest-kind": null, "data-guest-role": null, "data-guest-download": null, "data-guest-margin": null, "data-guest-chrome": null, "data-guest-opened": null });
    expect(marksOf({ opened: true })["data-guest-opened"]).toBe("");
    expect(marksOf({ kind: "sheet", role: "edit", download: true })).toMatchObject({ "data-guest-kind": "sheet", "data-guest-role": "edit", "data-guest-download": "" });
    expect(marksOf({ kind: "doc", role: "view" })["data-guest-margin"]).toBe("none");
    expect(marksOf({ kind: "doc", role: "edit", noComments: true })["data-guest-margin"]).toBe("none");
    expect(marksOf({ bare: true })["data-guest-chrome"]).toBe("none");
  });

  it("are the ones public/scheme.js writes from the browser's memory of the link", () => {
    const script = readFileSync(resolve(__dirname, "../public/scheme.js"), "utf8");
    const run = (path: string, hash: string, kept: unknown): Record<string, string> => {
      const set: Record<string, string> = {};
      const root = { classList: { add: () => {} }, setAttribute: (name: string, value: string) => (set[name] = value) };
      new Function("window", "document", script)(
        { matchMedia: () => ({ matches: true }), location: { pathname: path, hash }, localStorage: { getItem: (key: string) => (key === "tc-guest:L1" ? JSON.stringify(kept) : null) } },
        { documentElement: root },
      );
      return set;
    };
    const expected = (m: Parameters<typeof marksOf>[0]) => Object.fromEntries(Object.entries(marksOf(m)).filter((e): e is [string, string] => e[1] !== null));
    for (const kept of [{ until: 1, kind: "sheet", role: "edit", download: true }, { until: 1, kind: "doc", role: "view" }, { until: 1, kind: "doc", role: "comment" }, { until: 1, kind: "project", role: "view" }])
      expect(run("/g/L1", "#k=secret", kept)).toEqual(expected(kept as Parameters<typeof marksOf>[0]));
    expect(run("/g/L1", "#k=secret", null)).toEqual({});
    expect(run("/g/L2", "#k=secret", { kind: "sheet" })).toEqual({});
    expect(run("/w/open", "#t=ticket&chrome=none", null)).toEqual(expected({ bare: true }));
    expect(run("/w/open", "#t=ticket", null)).toEqual({});
  });
});

describe("the hand-over", () => {
  it("goes at once while still in its hold, else once the app's bones stand", async () => {
    const frames: Array<() => void> = [];
    const frame = (step: () => void) => void frames.push(step);
    const flush = async () => {
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
        frames.splice(0).forEach((step) => step());
      }
    };
    const held = document.createElement("div");
    held.style.opacity = "0";
    document.body.append(held);
    handOver(held, frame);
    await flush();
    expect(held.isConnected).toBe(false);

    const shown = document.createElement("div");
    document.body.append(shown);
    shown.animate = vi.fn(() => ({ finished: Promise.resolve() })) as unknown as typeof shown.animate;
    handOver(shown, frame);
    await bonesReady();
    await flush();
    await vi.waitFor(() => expect(shown.isConnected).toBe(false));
    expect(shown.animate).toHaveBeenCalledOnce();
  });
});
