// @vitest-environment jsdom
/**
 * An HTML file in the Files place (docs/agents/work-files.md "An HTML file is its live page"): Quick Look runs its page,
 * a list, a tile and a column never do, and what lets a view read it is asked of the computer the file lies on.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "@shared/work/files";

const h = vi.hoisted(() => ({ asked: [] as { link: string; params: Record<string, unknown> }[], down: new Set<string>(), sector: "cosmic" }));
vi.mock("../../surfaces/LivePage", () => ({ livePagesHere: () => true, LivePage: ({ name, place }: { name: string; place: string }) => <div data-testid="live">{`${name} ${place}`}</div> }));
vi.mock("./farLink", async (original) => ({
  ...(await original<typeof import("./farLink")>()),
  filesLink: (link: string) => ({
    request: async (_method: string, params: Record<string, unknown>) => {
      h.asked.push({ link, params });
      if (h.down.has(link)) throw new Error("not connected");
      return { token: "t", path: "a.html", web: true };
    },
  }),
}));
vi.mock("../../lib/tcserver/workspaces", async (original) => ({ ...(await original<typeof import("../../lib/tcserver/workspaces")>()), workspaceStore: { workspace: () => ({ sector: h.sector }) } }));

import { grantFilePage } from "./livePage";
import { FilePreviewPane } from "./Preview";
import { previewSeams } from "./previews";

const at = { at: "file" as const, host: "env_box", path: "/w/site/index.html" };
const entry = { key: "k", ref: at, folder: null, name: "index.html", kind: "text", changed: 1, size: 10 } as FileEntry;
const from = { workspaceId: "w1", copy: { link: "env_box", wire: "files" as const, place: {} } };

beforeEach(() => {
  h.asked.length = 0;
  h.down.clear();
  h.sector = "cosmic";
  previewSeams.head = async () => ({ data: btoa("<p>source</p>"), end: true });
});
afterEach(() => {
  cleanup();
  delete previewSeams.head;
});

describe("where an HTML file runs", () => {
  it("Quick Look runs its page", () => {
    render(<FilePreviewPane live from={from} entry={entry} />);
    expect(screen.getByTestId("live").textContent).toBe("index.html look");
  });
  it("a gallery, a column and a file beside a list show its first lines", async () => {
    render(<FilePreviewPane from={from} entry={entry} />);
    expect(await screen.findByText("<p>source</p>")).toBeTruthy();
    expect(screen.queryByTestId("live")).toBeNull();
  });
  it("one kept in the cloud or in the Windows VM does not run", () => {
    render(<FilePreviewPane live from={from} entry={{ ...entry, local: false }} />);
    render(<FilePreviewPane live from={{ ...from, copy: { ...from.copy, place: { vm: true } } }} entry={entry} />);
    expect(screen.queryByTestId("live")).toBeNull();
  });
});

describe("what lets a view read it", () => {
  const copy = { source: { at: "file" as const, host: "env_box", path: "/data/copies/index.html" }, itemId: "i1" };
  const lies = { link: "env_pc", ref: { at: "file" as const, host: "env_pc", path: "C:\\site\\index.html" } };
  it("a copy's page is read where the file lies", async () => {
    expect(await grantFilePage("env_box", "w1", copy, lies)).toMatchObject({ host: "env_pc", web: true });
    expect(h.asked).toEqual([{ link: "env_pc", params: { workspaceId: "w1", ref: lies.ref } }]);
  });
  it("else, with that computer away, it is the copy alone", async () => {
    h.down.add("env_pc");
    expect(await grantFilePage("env_box", "w1", copy, lies)).toMatchObject({ host: "env_box" });
    expect(h.asked.at(-1)!.params).toEqual({ workspaceId: "w1", ref: copy.source, itemId: "i1" });
  });
  it("a job with its own rules has no web, whatever the computer that holds the file knows of it", async () => {
    h.sector = "purdue";
    expect(await grantFilePage("env_box", "w1", copy, lies)).toMatchObject({ web: false });
  });
});
